import os
import subprocess
import sys
from pathlib import Path

import pytest


@pytest.mark.skipif(os.name != 'nt', reason='Windows Job Objects required')
def test_job_limits_and_terminates_only_child():
    helper = Path(__file__).resolve().parents[1] / 'atlas_kernel_windows_job_v1.py'
    child = subprocess.Popen([sys.executable, '-c',
        'import sys; print("READY", flush=True); sys.stdin.readline(); '
        '\ntry: x=bytearray(512*1024*1024)\nexcept MemoryError: print("LIMITED", flush=True)\n'],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    job = None
    try:
        assert child.stdout.readline().strip() == 'READY'
        job = subprocess.Popen([sys.executable, str(helper), str(child.pid), str(256 * 1024 * 1024)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        assert job.stdout.readline().strip() == 'READY'
        child.stdin.write('\n')
        child.stdin.flush()
        assert child.communicate(timeout=10)[0].strip() == 'LIMITED'
    finally:
        if job is not None:
            job.stdin.close()
            job.wait(timeout=10)
        if child.poll() is None:
            child.kill()
            child.wait(timeout=10)
