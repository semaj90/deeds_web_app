"""Read-only: n-ary hyperedge export JSON -> PyTorch incidence tensors (CPU). Proposal only."""
import json, sys, torch

def build(edges):
    nodes, roles, rows = {}, {}, []
    for e, edge in enumerate(sorted(edges, key=lambda x: x["id"])):
        for m in edge["members"]:
            n = nodes.setdefault((m["type"], m["id"]), len(nodes))
            r = roles.setdefault(m["role"], len(roles))
            rows.append((n, e, r))
    idx = torch.tensor(rows, dtype=torch.int64).T  # [3, nnz]: node, edge, role
    h = torch.sparse_coo_tensor(idx[:2], torch.ones(len(rows)), (len(nodes), len(edges))).coalesce()
    return h, idx, list(nodes), list(roles)

if __name__ == "__main__":
    doc = json.load(open(sys.argv[1], encoding="utf-8"))
    h, idx, nodes, roles = build(doc["edges"])
    edge_size = torch.sparse.sum(h, dim=0).to_dense()
    node_degree = torch.sparse.sum(h, dim=1).to_dense()
    assert h._nnz() == idx.shape[1], "duplicate (node, edge) membership was merged"
    if len(sys.argv) > 2:
        torch.save({"incidence": h, "node_edge_role": idx, "nodes": nodes, "roles": roles}, sys.argv[2])
    print(json.dumps({"nodes": len(nodes), "edges": h.shape[1], "nnz": h._nnz(), "roles": roles,
                      "edgeSizes": sorted({int(v) for v in edge_size}),
                      "maxNodeDegree": int(node_degree.max()), "sharedByAll": int((node_degree == h.shape[1]).sum())}))
