"""Record and re-check what the :8094 and :8095 containers can do, so a rebuild cannot silently drop it.

  python scripts/atlas/sidecar_pin_check_v1.py lock    <8094|8095>   # write constraints.lock from the running container
  python scripts/atlas/sidecar_pin_check_v1.py capture <8094|8095>   # write pin-baseline.json (refuses to overwrite)
  python scripts/atlas/sidecar_pin_check_v1.py check   <8094|8095|8098>   # compare now with the lock and baseline; exit 1 on drift
  python scripts/atlas/sidecar_pin_check_v1.py release-plan 8098  # read-only app/dependency/runtime hashes; no CUDA probe

Run from the repo root. Reads containers only (docker exec / inspect and GET /health, POST /embed).
It does not build, start, stop or change any container.
"""
from __future__ import annotations

import ast
import hashlib
import json
import subprocess
import sys
import zipfile
import urllib.request
from pathlib import Path

ROOT = Path.cwd()
PYTHON_DIR = ROOT / "python"
SERVICES = {
    "8094": {"container": "atlas-gemma2-onnx-embed", "dir": "docker/atlas-gemma2-onnx-embed"},
    "8095": {"container": "miniforge-nlp-sidecar", "dir": "docker/miniforge-nlp-sidecar"},
    "8098": {"container": "atlas-gpu-8098", "dir": "docker/atlas-gpu-8098"},
}
# Installed outside the constrained pip command (base pip, and the spaCy model wheel pinned by URL).
UNLOCKED = {"pip", "en_core_web_sm", "en-core-web-sm"}
EG2_BAKED_HELPERS = [
    "scripts/atlas/gemma2-onnx-embed-server-v1.py",
    "scripts/atlas/eg2_serving_contract_v1.py",
    "python/atlas_graph_runtime/duckdb_bytea_rpc_packet_v1.py",
]
GPU_8098_BAKED_HELPERS = [
    "services/atlas-gpu-8098/app.py",
    "services/atlas-gpu-8098/shared_residency.py",
    "services/atlas-gpu-8098/sparse_causal_cosine_v1.py",
    "python/knn_contract.py",
    "python/atlas_rapids_graph_runtime.py",
    "python/atlas_semantic512_runtime.py",
]

# One fresh process per helper: in a shared process, modules left over from a failed import let later ones pass.
IMPORT_PROBE = r"""
import json, subprocess, sys
out = {}
for name in json.loads(sys.argv[1]):
    code = "import sys; sys.path.insert(0, '/app/python'); import " + name
    try:
        done = subprocess.run([sys.executable, '-B', '-c', code], capture_output=True, text=True, timeout=120)
        lines = done.stderr.strip().splitlines()
        out[name] = {'ok': done.returncode == 0, 'error': (lines[-1][:160] if lines else 'exit ' + str(done.returncode))}
    except subprocess.TimeoutExpired:
        out[name] = {'ok': False, 'error': 'IMPORT_TIMEOUT'}
print('@@' + json.dumps(out))
"""

# Behaviour probes for the helpers that a package list cannot vouch for.
BEHAVIOUR_PROBE_8095 = r"""
import json, sys
sys.path.insert(0, '/app/python')
import miniforge_nlp_sidecar as s
rows = [s.Relationship(subject=a, predicate='calls', object=b, confidence=0.9, source='probe')
        for a, b in (('a', 'b'), ('b', 'c'), ('c', 'a'), ('a', 'c'))]
metrics = s._compute_entity_graph_metrics(rows)
from ast_grep_py import SgRoot
found = SgRoot('function f() { return 1 }', 'typescript').root().find_all(kind='function_declaration')
import tree_sitter_language_pack as pack
tree = pack.get_parser('python').parse(b'def f():\n    return 1\n')
import langextract
print('@@' + json.dumps({
    'entity_pagerank_backend': metrics.get('backend'),
    'entity_pagerank': {k: round(v, 9) for k, v in sorted(metrics.get('scores', {}).items())},
    'ast_grep_matches': len(found),
    'tree_sitter_root': tree.root_node.type,
    'langextract_resolves_to': langextract.__file__,
}))
"""


BEHAVIOUR_PROBE_8098 = r"""
import json, cupy, cudf, cuvs, cugraph
print('@@' + json.dumps({
    'cupy': cupy.__version__,
    'cudf': cudf.__version__,
    'cuvs': cuvs.__version__,
    'cugraph': cugraph.__version__,
    'cudaDeviceCount': int(cupy.cuda.runtime.getDeviceCount()),
}))
"""


def run(*args: str) -> str:
    result = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
    if result.returncode != 0:
        raise SystemExit(f"command failed ({result.returncode}): {' '.join(args[:4])}\n{result.stderr[-800:]}")
    return result.stdout


def exec_python(container: str, code: str, *args: str) -> dict:
    output = run("docker", "exec", "-e", "PYTHONDONTWRITEBYTECODE=1", container, "python", "-c", code, *args)
    line = next((l for l in reversed(output.splitlines()) if l.startswith("@@")), None)
    if line is None:
        raise SystemExit("probe produced no result")
    return json.loads(line[2:])


def packages(container: str) -> dict[str, str]:
    rows = run("docker", "exec", container, "pip", "list", "--format=freeze", "--disable-pip-version-check").splitlines()
    return dict(sorted((r.split("==", 1) for r in rows if "==" in r), key=lambda kv: kv[0].lower()))


def sidecar_helpers() -> list[Path]:
    """Local python/ files reachable from the :8095 entry point through import statements."""
    def resolve(name: str) -> list[Path]:
        parts = [p for p in name.split(".") if p]
        if parts[:1] == ["python"]:
            parts = parts[1:]
        found = []
        for i in range(1, len(parts) + 1):
            candidate = PYTHON_DIR.joinpath(*parts[:i])
            if candidate.with_suffix(".py").is_file():
                found.append(candidate.with_suffix(".py"))
            elif (candidate / "__init__.py").is_file():
                found.append(candidate / "__init__.py")
        return found

    seen: set[Path] = set()
    todo = [PYTHON_DIR / "miniforge_nlp_sidecar_oak.py"]
    while todo:
        path = todo.pop()
        if path in seen:
            continue
        seen.add(path)
        tree = ast.parse(path.read_text(encoding="utf-8-sig", errors="replace"))
        for node in ast.walk(tree):
            names: list[str] = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                module = node.module or ""
                if node.level:
                    package = list(path.relative_to(PYTHON_DIR).parts[:-1])
                    package = package[: len(package) - (node.level - 1)]
                    module = ".".join(package + ([module] if module else []))
                names = [module] + [f"{module}.{a.name}" for a in node.names]
            elif isinstance(node, ast.Dict) and path.name == "__init__.py":
                # atlas_compute now exposes optional accelerators through a lazy
                # export map. Follow those strings so the pin audit still probes
                # the same modules instead of silently dropping them from its count.
                package = module_name(path)
                names = [
                    package + value.value
                    for value in node.values
                    if isinstance(value, ast.Constant)
                    and isinstance(value.value, str)
                    and value.value.startswith(".")
                ]
            for name in names:
                todo.extend(resolve(name))
    return sorted(seen)


def module_name(path: Path) -> str:
    parts = list(path.relative_to(PYTHON_DIR).with_suffix("").parts)
    return ".".join(parts[:-1] if parts[-1] == "__init__" else parts)


def get_json(url: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data, {"content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


def snapshot(port: str) -> dict:
    container = SERVICES[port]["container"]
    if port == "8095":
        files = sidecar_helpers()
    elif port == "8098":
        files = [ROOT / p for p in GPU_8098_BAKED_HELPERS]
    else:
        files = [ROOT / p for p in EG2_BAKED_HELPERS]
    tracked = set(run("git", "ls-files", "--", "python", "scripts/atlas", "services/atlas-gpu-8098").splitlines())
    modified = {line[3:] for line in run("git", "status", "--porcelain", "--", "python", "scripts/atlas", "services/atlas-gpu-8098").splitlines()}
    helpers = {}
    for path in files:
        relative = path.relative_to(ROOT).as_posix()
        helpers[relative] = {
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "git": "UNTRACKED" if relative not in tracked else "MODIFIED" if relative in modified else "COMMITTED",
        }
    find_cmd = "find /app -maxdepth 3 -type f -name '*.py' -exec sha256sum {} +" if port == "8098" else "find /app -maxdepth 1 -type f -exec sha256sum {} +"
    state = {
        "schema": "atlas.sidecar-pin-baseline.v1",
        "port": port,
        "imageId": run("docker", "inspect", container, "--format", "{{.Image}}").strip(),
        "python": run("docker", "exec", container, "python", "-V").strip(),
        "packages": packages(container),
        "appFiles": sorted(run("docker", "exec", container, "sh", "-c", find_cmd).splitlines()),
        "helpers": helpers,
        "routes": sorted(get_json(f"http://127.0.0.1:{port}/openapi.json")["paths"]),
    }
    if port == "8095":
        probe = exec_python(container, IMPORT_PROBE, json.dumps([module_name(p) for p in files]))
        state["helperImports"] = {name: "OK" if r["ok"] else r["error"] for name, r in probe.items()}
        state["behaviour"] = exec_python(container, BEHAVIOUR_PROBE_8095)
    elif port == "8098":
        health = get_json("http://127.0.0.1:8098/health")
        rapids = exec_python(container, BEHAVIOUR_PROBE_8098)
        state["behaviour"] = {"health": health, **rapids}
    else:
        texts = ["task: search result | query: breach of contract damages", "title: none | text: The claim was denied."]
        vectors = get_json("http://127.0.0.1:8094/embed", {"texts": texts, "dims": [768]})["embeddings"]["768"]
        state["behaviour"] = {"texts": texts, "vectors": [[round(v, 6) for v in row] for row in vectors]}
    return state


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    return dot / ((sum(x * x for x in a) ** 0.5) * (sum(y * y for y in b) ** 0.5))


def differences(old: dict, new: dict) -> list[str]:
    out: list[str] = []
    for key in ("python",):
        if old[key] != new[key]:
            out.append(f"{key}: {old[key]} -> {new[key]}")
    for key in ("packages", "helperImports"):
        a, b = old.get(key, {}), new.get(key, {})
        out += [f"{key} {name}: {a.get(name, 'ABSENT')} -> {b.get(name, 'ABSENT')}" for name in sorted(a.keys() | b.keys()) if a.get(name) != b.get(name)]
    a, b = old["helpers"], new["helpers"]
    out += [f"helper {name}: " + ("removed" if name not in b else "added" if name not in a else "content changed")
            for name in sorted(a.keys() | b.keys()) if a.get(name, {}).get("sha256") != b.get(name, {}).get("sha256")]
    out += [f"route removed: {r}" for r in sorted(set(old["routes"]) - set(new["routes"]))]
    out += [f"route added: {r}" for r in sorted(set(new["routes"]) - set(old["routes"]))]
    if old["appFiles"] != new["appFiles"]:
        out.append("files in /app changed")
    if "vectors" in old["behaviour"]:
        for i, (x, y) in enumerate(zip(old["behaviour"]["vectors"], new["behaviour"]["vectors"])):
            if cosine(x, y) < 0.99999:
                out.append(f"vector {i}: cosine {cosine(x, y):.6f}")
    elif old["behaviour"] != new["behaviour"]:
        out.append(f"behaviour: {old['behaviour']} -> {new['behaviour']}")
    return out


def release_plan_8098() -> int:
    """Prepare a unique, read-only release receipt without importing GPU libraries."""
    import datetime
    import urllib.error

    folder = ROOT / SERVICES["8098"]["dir"]
    lock_path = folder / "constraints.lock"
    fixed_paths = [*GPU_8098_BAKED_HELPERS, "docker/atlas-gpu-8098/Dockerfile", "docker/atlas-gpu-8098/requirements.txt", "docker/atlas-gpu-8098/constraints.lock"]
    source_files = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in fixed_paths}
    container = SERVICES["8098"]["container"]
    installed = packages(container)
    locked = {}
    for line in lock_path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            name, version = line.split("==", 1)
            locked[name.lower()] = version
    installed_lower = {name.lower(): version for name, version in installed.items()}
    package_drift = [
        {"package": name, "locked": version, "installed": installed_lower.get(name)}
        for name, version in sorted(locked.items()) if installed_lower.get(name) != version
    ]
    extra_packages = sorted(name for name in installed_lower if name not in locked and name not in UNLOCKED)
    allowed_inventory_only = sorted(name for name in installed_lower if name not in locked and name in UNLOCKED)
    deployed_files = {}
    for name in GPU_8098_BAKED_HELPERS:
        container_path = "/app/" + name
        output = run("docker", "exec", container, "sha256sum", container_path).strip()
        deployed_files[name] = output.split()[0]
    try:
        attestation = get_json("http://127.0.0.1:8098/v1/runtime/source-attestation")
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
        attestation = None
    runtime_source_paths = {
        "app": "services/atlas-gpu-8098/app.py",
        "shared_residency": "services/atlas-gpu-8098/shared_residency.py",
        "sparse_causal_cosine_v1": "services/atlas-gpu-8098/sparse_causal_cosine_v1.py",
        "knn_contract": "python/knn_contract.py",
        "atlas_rapids_graph_runtime": "python/atlas_rapids_graph_runtime.py",
        "atlas_semantic512_runtime": "python/atlas_semantic512_runtime.py",
    }
    runtime_module_matches = (
        {name: attestation.get("modules", {}).get(name, {}).get("sha256") == source_files[path]
         for name, path in runtime_source_paths.items()}
        if attestation else None
    )
    routes = sorted(get_json("http://127.0.0.1:8098/openapi.json")["paths"])
    expected_routes = ["/v1/sparse-causal-cosine/rank", "/v1/graph/structural-pagerank"]
    source_bundle_sha = hashlib.sha256(json.dumps(source_files, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    report = {
        "schema": "atlas.gpu-8098-application-release-plan.v1",
        "status": "REVIEW_REQUIRED_NOT_DEPLOYED",
        "capturedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "gitHead": run("git", "rev-parse", "HEAD").strip(),
        "imageId": run("docker", "inspect", container, "--format", "{{.Image}}").strip(),
        "sourceFiles": source_files,
        "sourceBundleSha256": source_bundle_sha,
        "deployedDiskFiles": deployed_files,
        "deployedDiskMatchesSource": {name: deployed_files[name] == source_files[name] for name in GPU_8098_BAKED_HELPERS},
        "runtimeStartupAttestation": attestation,
        "runtimeStartupAttestationAvailable": attestation is not None,
        "runtimeModuleMatchesSource": runtime_module_matches,
        "runtimeModulesMatchSource": bool(runtime_module_matches) and all(runtime_module_matches.values()),
        "lockedPackageCount": len(locked),
        "installedPackageCount": len(installed_lower),
        "allowedInventoryOnlyPackages": allowed_inventory_only,
        "packageDrift": package_drift,
        "extraPackagesBeyondAllowed": extra_packages,
        "liveRoutes": routes,
        "requiredRoutesPresent": all(route in routes for route in expected_routes),
        "gpuProbePerformed": False,
        "containerRestarted": False,
        "canonicalWrites": 0,
        "deploymentBoundary": {
            "imageRebuildPerformed": False,
            "containerRestarted": False,
            "approvalRequiredBeforeDeployment": True,
            "rebuildCommand": "docker compose -f docker/docker-compose.gpu.yml build atlas-gpu-8098",
            "recreateCommand": "docker compose -f docker/docker-compose.gpu.yml up -d --no-deps --force-recreate atlas-gpu-8098",
            "postDeployCheck": "py -3.13 scripts/atlas/sidecar_pin_check_v1.py check 8098",
        },
    }
    if (
        not package_drift
        and not extra_packages
        and all(report["deployedDiskMatchesSource"].values())
        and report["runtimeModulesMatchSource"]
        and report["requiredRoutesPresent"]
    ):
        report["status"] = "CURRENT_RUNTIME_ATTESTED"
    report["receiptSha256"] = hashlib.sha256(json.dumps(report, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    output_dir = ROOT / ".tmp" / "atlas"
    output_dir.mkdir(parents=True, exist_ok=True)
    generation = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    output_path = output_dir / f"gpu-8098-release-plan-{generation}.json"
    with output_path.open("x", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2)
        handle.write("\n")
    bundle_path = output_dir / f"gpu-8098-application-bundle-{generation}.zip"
    with zipfile.ZipFile(bundle_path, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as bundle:
        for relative in fixed_paths:
            bundle.write(ROOT / relative, arcname=relative)
        bundle.writestr("application-release-plan.json", output_path.read_bytes())
    bundle_sha = hashlib.sha256(bundle_path.read_bytes()).hexdigest()
    with zipfile.ZipFile(bundle_path, "r") as bundle:
        for relative, expected in source_files.items():
            actual = hashlib.sha256(bundle.read(relative)).hexdigest()
            if actual != expected:
                raise RuntimeError(f"APPLICATION_BUNDLE_CHECKSUM_MISMATCH:{relative}")
        bundled_plan = json.loads(bundle.read("application-release-plan.json"))
        if bundled_plan.get("receiptSha256") != report["receiptSha256"]:
            raise RuntimeError("APPLICATION_BUNDLE_RELEASE_PLAN_MISMATCH")
    print(json.dumps({"status": report["status"], "receiptSha256": report["receiptSha256"], "path": str(output_path),
                      "bundlePath": str(bundle_path), "bundleSha256": bundle_sha,
                      "packageDrift": len(package_drift), "extraPackagesBeyondAllowed": extra_packages,
                      "allowedInventoryOnlyPackages": allowed_inventory_only,
                      "runtimeStartupAttestationAvailable": report["runtimeStartupAttestationAvailable"]}, indent=2))
    return 0


def main() -> int:
    if len(sys.argv) == 3 and sys.argv[1:] == ["release-plan", "8098"]:
        return release_plan_8098()
    if len(sys.argv) != 3 or sys.argv[1] not in ("lock", "capture", "check") or sys.argv[2] not in SERVICES:
        print(__doc__)
        return 2
    command, port = sys.argv[1], sys.argv[2]
    folder = ROOT / SERVICES[port]["dir"]
    lock_path, baseline_path = folder / "constraints.lock", folder / "pin-baseline.json"
    if command == "lock":
        if lock_path.exists():
            raise SystemExit(f"refusing to overwrite {lock_path}; archive it first")
        pinned = {k: v for k, v in packages(SERVICES[port]["container"]).items() if k.lower() not in UNLOCKED}
        header = f"# Exact versions read from the running :{port} container. Used as `pip install -c`.\n"
        lock_path.write_text(header + "".join(f"{k}=={v}\n" for k, v in pinned.items()), encoding="utf-8", newline="\n")
        print(f"locked {len(pinned)} packages -> {lock_path.relative_to(ROOT).as_posix()}")
        return 0
    state = snapshot(port)
    if command == "capture":
        if baseline_path.exists():
            raise SystemExit(f"refusing to overwrite {baseline_path}; archive it first")
        baseline_path.write_text(json.dumps(state, indent=1) + "\n", encoding="utf-8", newline="\n")
        states = [h["git"] for h in state["helpers"].values()]
        failed = {k: v for k, v in state.get("helperImports", {}).items() if v != "OK"}
        print(f"packages={len(state['packages'])} routes={len(state['routes'])} helpers={len(states)} "
              + " ".join(f"{s.lower()}={states.count(s)}" for s in ("COMMITTED", "MODIFIED", "UNTRACKED")))
        if "helperImports" in state:
            print(f"helper imports ok={len(state['helperImports']) - len(failed)} failed={len(failed)}")
            for name, error in failed.items():
                print(f"  {name}: {error}")
            print(json.dumps(state["behaviour"], indent=1))
        for name, info in state["helpers"].items():
            if info["git"] != "COMMITTED":
                print(f"  not committed [{info['git']}]: {name}")
        return 0
    baseline = json.loads(baseline_path.read_text(encoding="utf-8"))
    if port == "8095":
        imports = state.get("helperImports", {})
        importable = sum(result == "OK" for result in imports.values())
        print(f"helper imports: {importable}/{len(imports)} importable; {len(state['helpers'])} source files probed")
        failed_imports = {name: result for name, result in imports.items() if result != "OK"}
        if failed_imports:
            print("non-importable helpers: " + json.dumps(failed_imports, sort_keys=True))
    drift = differences(baseline, state)
    for line in lock_path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            name, version = line.split("==", 1)
            if state["packages"].get(name) != version:
                drift.append(f"lock {name}: wants {version}, running {state['packages'].get(name, 'ABSENT')}")
    print("\n".join(drift) if drift else "MATCHES the lock and baseline")
    return 1 if drift else 0


if __name__ == "__main__":
    sys.exit(main())
