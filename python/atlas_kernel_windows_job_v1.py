"""Hold a Windows job memory limit for one kernel worker until its supervisor exits."""
import ctypes as c
from ctypes import wintypes as w
import os
import sys


def main() -> int:
    if os.name != 'nt' or len(sys.argv) != 3:
        return 2
    pid, limit = map(int, sys.argv[1:])
    if pid <= 0 or limit <= 0 or limit > (1 << 63) - 1:
        return 2
    k = c.WinDLL('kernel32', use_last_error=True)
    size = c.c_size_t
    class Basic(c.Structure):
        _fields_ = [('process_time', c.c_int64), ('job_time', c.c_int64), ('flags', w.DWORD),
                    ('min_ws', size), ('max_ws', size), ('active', w.DWORD), ('affinity', size),
                    ('priority', w.DWORD), ('scheduling', w.DWORD)]
    class Counters(c.Structure):
        _fields_ = [(name, c.c_uint64) for name in ('read_ops', 'write_ops', 'other_ops', 'read_bytes', 'write_bytes', 'other_bytes')]
    class Extended(c.Structure):
        _fields_ = [('basic', Basic), ('io', Counters), ('process_memory', size), ('job_memory', size),
                    ('peak_process', size), ('peak_job', size)]
    k.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]
    k.CreateJobObjectW.restype = w.HANDLE
    k.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
    k.OpenProcess.restype = w.HANDLE
    k.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
    k.SetInformationJobObject.restype = w.BOOL
    k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    k.AssignProcessToJobObject.restype = w.BOOL
    k.CloseHandle.argtypes = [w.HANDLE]
    job = k.CreateJobObjectW(None, None)
    if not job:
        return 3
    process = None
    try:
        info = Extended()
        # JOB_OBJECT_LIMIT_JOB_MEMORY | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        info.basic.flags = 0x200 | 0x2000
        info.job_memory = limit
        if not k.SetInformationJobObject(job, 9, c.byref(info), c.sizeof(info)):
            return 4
        # PROCESS_SET_QUOTA | PROCESS_TERMINATE
        process = k.OpenProcess(0x100 | 0x1, False, pid)
        if not process or not k.AssignProcessToJobObject(job, process):
            return 5
        print('READY', flush=True)
        # EOF also closes the job, terminating its worker and descendants.
        sys.stdin.readline()
        return 0
    finally:
        if process:
            k.CloseHandle(process)
        k.CloseHandle(job)


if __name__ == '__main__':
    raise SystemExit(main())
