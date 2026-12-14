from __future__ import annotations

import unittest

from atlas_kernel_session import (
    AtlasKernelWorker,
    KernelArtifactHandle,
    KernelRequest,
    KernelResponse,
    canonical_json_checksum,
    probe_kernel_runtime,
    select_execution_mode,
)


class AtlasKernelSessionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.worker = AtlasKernelWorker(
            session_id="kernel:1",
            session_revision="kernel-r1",
            workspace_revision="workspace-r1",
            source_snapshot_revision="source-r1",
        )
        self.worker.register_artifact(
            KernelArtifactHandle(
                artifact_id="semantic:1",
                storage_ref="/snapshots/semantic.arrow",
                content_format="ARROW_IPC_FILE",
                access_mode="MMAP_READONLY",
                content_checksum_sha256="a" * 64,
                row_identity_checksum="b" * 64,
            )
        )

    def request(self, **overrides):
        values = dict(
            request_id="request:1",
            kind="RETRIEVE",
            session_id="kernel:1",
            session_revision="kernel-r1",
            workspace_revision="workspace-r1",
            source_snapshot_revision="source-r1",
            ace_graph_revision="graph-r1",
            workflow_id="workflow:1",
            workflow_revision=1,
            dag_node_id="node:1",
            producer_revision="producer-r1",
            input_artifact_ids=["semantic:1"],
        )
        values.update(overrides)
        return KernelRequest(**values)

    def test_namespace_persists_across_python_executions(self) -> None:
        self.worker.execute_python("counter = 40")
        value = self.worker.execute_python("counter += 2", namespace_key="counter")
        self.assertEqual(value, 42)

    def test_dispatch_rejects_workspace_revision_drift(self) -> None:
        response = self.worker.dispatch(self.request(workspace_revision="workspace-r2"))
        self.assertEqual(response.status, "REJECTED")
        self.assertEqual(response.error_code, "KERNEL_WORKSPACE_REVISION_MISMATCH")

    def test_dispatch_rejects_unknown_artifact(self) -> None:
        response = self.worker.dispatch(self.request(input_artifact_ids=["missing:artifact"]))
        self.assertEqual(response.status, "REJECTED")
        self.assertTrue(response.error_code.startswith("KERNEL_UNKNOWN_ARTIFACT"))

    def test_host_bridge_is_required_and_installed_once(self) -> None:
        request = self.request()
        missing = self.worker.request_host(request)
        self.assertEqual(missing.error_code, "KERNEL_HOST_BRIDGE_NOT_INSTALLED")

        def bridge(envelope):
            return {
                "schema": "atlas.kernel-host-response.v1",
                "requestId": envelope["requestId"],
                "sessionId": envelope["sessionId"],
                "status": "COMPLETED",
                "outputArtifactIds": [],
                "evidenceRefs": [],
                "receiptRefs": [],
                "childHandleId": None,
                "errorCode": None,
                "canonicalAuthority": False,
                "payload": {"candidate_count": 1},
            }

        self.worker.install_authenticated_host_request_bridge(bridge)
        with self.assertRaisesRegex(RuntimeError, "KERNEL_HOST_BRIDGE_ALREADY_INSTALLED"):
            self.worker.install_authenticated_host_request_bridge(bridge)
        response = self.worker.request_host(request)
        self.assertEqual(response.status, "COMPLETED")
        self.assertFalse(response.canonical_authority)
        self.assertEqual(response.payload["candidate_count"], 1)

    def test_host_bridge_rejects_stale_request_before_forwarding(self) -> None:
        forwarded = []
        self.worker.install_authenticated_host_request_bridge(lambda envelope: forwarded.append(envelope) or {})
        response = self.worker.request_host(self.request(session_revision="stale"))
        self.assertEqual(response.error_code, "KERNEL_SESSION_REVISION_MISMATCH")
        self.assertEqual(forwarded, [])

    def test_host_bridge_rejects_response_identity_or_authority_drift(self) -> None:
        def invalid_response(envelope):
            return {
                "schema": "atlas.kernel-host-response.v1",
                "requestId": envelope["requestId"],
                "sessionId": "other-session",
                "status": "COMPLETED",
                "outputArtifactIds": [],
                "evidenceRefs": [],
                "receiptRefs": [],
                "childHandleId": None,
                "errorCode": None,
                "canonicalAuthority": True,
                "payload": {},
            }

        self.worker.install_authenticated_host_request_bridge(invalid_response)
        response = self.worker.request_host(self.request())
        self.assertEqual(response.status, "REJECTED")
        self.assertTrue(response.error_code.startswith("KERNEL_HOST_BRIDGE_RESPONSE_INVALID"))

    def test_host_bridge_enforces_serialized_byte_budget(self) -> None:
        forwarded = []
        self.worker.install_authenticated_host_request_bridge(lambda envelope: forwarded.append(envelope) or {})
        response = self.worker.request_host(self.request(maximum_bytes=8))
        self.assertEqual(response.error_code, "KERNEL_HOST_REQUEST_BYTE_BUDGET_EXCEEDED")
        self.assertEqual(forwarded, [])

    def test_host_bridge_rejects_missing_binding_unsupported_kind_and_invalid_budgets(self) -> None:
        forwarded = []
        self.worker.install_authenticated_host_request_bridge(lambda envelope: forwarded.append(envelope) or {})
        self.assertEqual(self.worker.request_host(self.request(workflow_id=None)).error_code,
                         "KERNEL_HOST_REQUEST_BINDING_MISSING")
        self.assertEqual(self.worker.request_host(self.request(kind="UNREGISTERED_KIND")).error_code,
                         "KERNEL_HOST_REQUEST_KIND_UNSUPPORTED")
        self.assertEqual(self.worker.request_host(self.request(maximum_graph_hops=65)).error_code,
                         "KERNEL_HOST_REQUEST_BUDGET_INVALID")
        self.assertEqual(forwarded, [])

    def test_patch_proposal_requires_claim_verification(self) -> None:
        response = self.worker.dispatch(self.request(
            kind="PROPOSE_PATCH",
            mutation_intent="PROPOSE_ONLY",
            claim_verification_receipt_ids=[],
        ))
        self.assertEqual(response.status, "REJECTED")
        self.assertEqual(response.error_code, "KERNEL_PATCH_REQUIRES_VERIFIED_CLAIM")

    def test_registered_handler_cannot_return_canonical_authority(self) -> None:
        def handler(request):
            return KernelResponse(
                request_id=request.request_id,
                session_id=request.session_id,
                status="COMPLETED",
                canonical_authority=True,
                payload={"ids": ["candidate:a"]},
            )

        self.worker.register_handler("RETRIEVE", handler)
        response = self.worker.dispatch(self.request())
        self.assertEqual(response.status, "COMPLETED")
        self.assertFalse(response.canonical_authority)

    def test_runtime_probe_records_python_abi(self) -> None:
        runtime = probe_kernel_runtime()
        self.assertTrue(runtime["python_abi"])
        self.assertIn("free_threaded_build", runtime)
        self.assertIn("gil_enabled", runtime)
        self.assertEqual(select_execution_mode({"free_threaded_build": False, "gil_enabled": True}), "PROCESS")
        self.assertEqual(select_execution_mode({"free_threaded_build": True, "gil_enabled": False}, thread_safe_libraries=True), "THREAD")
        self.assertEqual(select_execution_mode({"free_threaded_build": True, "gil_enabled": False}, requires_gpu=True), "ISOLATED_GPU_WORKER")
        self.assertEqual(select_execution_mode({"free_threaded_build": False, "gil_enabled": True}, io_bound=True), "ASYNCIO")

    def test_logical_checksum_is_map_order_independent(self) -> None:
        left = canonical_json_checksum({"a": 1, "b": [2, 3]})
        right = canonical_json_checksum({"b": [2, 3], "a": 1})
        self.assertEqual(left, right)

    def test_to_host_request_v1_wire_shape_and_camelcase_bridge_response(self) -> None:
        req = self.request(
            kind="GRAPH_EVIDENCE",
            workflow_id="wf-1",
            workflow_revision=2,
            dag_node_id="node-graph",
            maximum_candidates=32,
            maximum_seconds=12.5,
        )
        wire = req.to_host_request_v1()
        self.assertEqual(wire["schema"], "atlas.kernel-host-request.v1")
        self.assertEqual(wire["workflowId"], "wf-1")
        self.assertEqual(wire["workflowRevision"], 2)
        self.assertEqual(wire["dagNodeId"], "node-graph")
        self.assertEqual(wire["kind"], "GRAPH_EVIDENCE")
        self.assertFalse(wire["canonicalWritesRequested"])
        self.assertEqual(wire["resourceBudget"]["deadlineMs"], 12500)
        self.assertEqual(set(wire), {
            "schema", "requestId", "sessionId", "workflowId", "workflowRevision", "dagNodeId", "kind",
            "workspaceRevision", "graphRevision", "canonicalIds", "evidenceRefs", "payload", "resourceBudget",
            "canonicalWritesRequested", "producerRevision",
        })

        self.worker.install_authenticated_host_request_bridge(
            lambda _env: {
                "schema": "atlas.kernel-host-response.v1",
                "requestId": req.request_id,
                "sessionId": req.session_id,
                "status": "COMPLETED",
                "outputArtifactIds": ["art-out-1"],
                "evidenceRefs": ["src-1"],
                "receiptRefs": ["rcpt-1"],
                "childHandleId": None,
                "errorCode": None,
                "canonicalAuthority": False,
                "payload": {"ok": True},
            }
        )
        resp = self.worker.request_host(req)
        self.assertEqual(resp.status, "COMPLETED")
        self.assertEqual(resp.output_artifact_ids, ["art-out-1"])
        self.assertFalse(resp.canonical_authority)


if __name__ == "__main__":
    unittest.main()
