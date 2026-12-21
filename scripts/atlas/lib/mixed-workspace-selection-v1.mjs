// Only a common workspace identity permits a cross-corpus context selection.
// This comparison does not establish workspace admission.
export function selectMatchingCodeWorkspaceV1(codeMap, taskWorkspaceRevision, authority, taskBinding, task) {
  if (authority?.status !== 'TRUSTED' || authority.workspaceRevision !== taskWorkspaceRevision) return null;
  if (taskBinding?.status !== 'CURRENT' || !task || task.workspaceRevision !== taskWorkspaceRevision ||
      taskBinding.taskBinding?.logicalTaskKey !== task.taskStableKey ||
      taskBinding.taskBinding?.taskRevision !== task.taskRevision ||
      taskBinding.taskBinding?.sourceFileSha256 !== task.sourceFileRevision ||
      taskBinding.taskBinding?.sourceRef !== task.sourcePath ||
      !/^sha256:[a-f0-9]{64}$/.test(task.sourceFileRevision ?? '') ||
      !/^sha256:[a-f0-9]{64}$/.test(taskBinding.taskBinding?.workboardSnapshotSha256 ?? '')) return null;
  if (!codeMap || typeof taskWorkspaceRevision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(taskWorkspaceRevision)
    || codeMap.workspaceRevision !== taskWorkspaceRevision) return null;
  return { universeKind: 'PACKET_CANDIDATE', ordinalMap: codeMap };
}
