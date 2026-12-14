# spawn-subtask

Nominates a bounded DAG subtask proposal (`SPAWN_SUBTASK`) for host DAG admission.

- Cannot spawn an unbounded agent or bypass host DAG admission (`requiresHostAdmission: true`).
- Always sets `canonicalWritesRequested: false`.
