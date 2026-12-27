"""Catalog local videos by programming language and domain, from titles only.

Reads video files; never moves, renames or edits them. No database, no network.
Rules: .okf/pipelines/video-catalog-v1.yaml. Output is PROPOSAL_ONLY.

Usage: py -3.13 -X utf8 scripts/atlas/video_catalog_v1.py --root <folder> --out <folder>
"""
import argparse
import hashlib
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

import av
import jsonschema
import yaml

REPO = Path(__file__).resolve().parents[2]
RULES_PATH = REPO / ".okf" / "pipelines" / "video-catalog-v1.yaml"
ENTRY_SCHEMA_PATH = REPO / ".okf" / "schemas" / "video-catalog-entry-v1.schema.json"
TAXONOMY_PATH = REPO / ".okf" / "domains" / "atlas-domain-taxonomy.yaml"
VIDEO_EXTENSIONS = {".webm", ".mkv", ".mp4", ".mov", ".avi", ".m4v"}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 22), b""):
            digest.update(block)
    return "sha256:" + digest.hexdigest()


def _compile(pattern: str) -> re.Pattern:
    if pattern.startswith("cs:"):
        return re.compile(pattern[3:])
    return re.compile(pattern, re.IGNORECASE)


def _matches(patterns: list, text: str) -> list:
    found = []
    for pattern in patterns:
        match = pattern.search(text)
        if match:
            found.append(match.group(0))
    return found


class Rules:
    def __init__(self, path: Path = RULES_PATH):
        raw = path.read_bytes()
        self.revision = "sha256:" + hashlib.sha256(raw).hexdigest()
        data = yaml.safe_load(raw.decode("utf-8"))
        self.languages = {k: [_compile(p) for p in v] for k, v in data["languages"].items()}
        self.multi = [_compile(p) for p in data["multi_language"]]
        self.frameworks = {
            k: (v["implies"], [_compile(p) for p in v["patterns"]]) for k, v in data["frameworks"].items()
        }
        self.domains = {k: [_compile(p) for p in v] for k, v in data["domains"].items()}
        self.stack = [_compile(p) for p in data["stack_terms"]]
        self.generated = [_compile(p) for p in data["generated_or_fixture_paths"]]
        self.ranking = data["ranking"]
        libraries = data["libraries"]
        self.priority_libraries = {k: [_compile(p) for p in v] for k, v in libraries["priority"].items()}
        self.library_overrides = libraries.get("overrides", {})
        self.domain_libraries = libraries["by_domain"]
        self.fallback_libraries = {k: [_compile(p) for p in v] for k, v in libraries["fallback"].items()}
        allowed = {g["group_id"] for g in yaml.safe_load(TAXONOMY_PATH.read_text("utf-8"))["groups"]}
        unknown = sorted(set(self.domains) - allowed)
        if unknown:
            raise SystemExit(f"rules use domain ids missing from the taxonomy: {unknown}")

    def classify(self, text: str) -> dict:
        text = unicodedata.normalize("NFKC", text)
        languages = {}
        for name, patterns in self.languages.items():
            found = _matches(patterns, text)
            if found:
                languages[name] = ("explicit", found[0])
        frameworks = []
        for name, (implied, patterns) in self.frameworks.items():
            found = _matches(patterns, text)
            if found:
                frameworks.append(name)
                languages.setdefault(implied, ("framework", found[0]))
        ordered = sorted(languages.items(), key=lambda item: item[1][0] != "explicit")
        language_rows = [
            {
                "id": name,
                "evidence": evidence,
                "matched": matched,
                "okfLanguageProfile": f".okf/languages/{name}.yaml"
                if (REPO / ".okf" / "languages" / f"{name}.yaml").is_file()
                else None,
            }
            for name, (evidence, matched) in ordered
        ]

        primary_language = None
        if _matches(self.multi, text):
            primary_language = "multi-language"
        elif language_rows:
            primary_language = language_rows[0]["id"]

        domains = []
        for group_id, patterns in self.domains.items():
            found = _matches(patterns, text)
            if found:
                domains.append({"groupId": group_id, "matched": found})
        # Most matches wins; a more specific child id beats its parent on a tie, and the
        # broad machine-learning bucket loses ties.
        domains.sort(key=lambda d: (-len(d["matched"]), d["groupId"] == "machine-learning", -d["groupId"].count("."), d["groupId"]))

        weights = self.ranking
        score = 0.0
        if language_rows:
            score += weights["language_explicit" if language_rows[0]["evidence"] == "explicit" else "language_framework"]
        score += min(sum(len(d["matched"]) for d in domains) * weights["per_domain_match"], weights["domain_cap"])
        score += min(len(_matches(self.stack, text)) * weights["per_stack_match"], weights["stack_cap"])

        return {
            "languages": language_rows,
            "primaryLanguage": primary_language,
            "frameworks": frameworks,
            "domains": domains,
            "primaryDomain": domains[0]["groupId"] if domains else None,
            "relevanceScore": round(min(score, 1.0), 2),
        }

    def library_for(self, title: str, relative_path: str) -> str:
        """Folder for a file: <library>, plus /<language> when the title names one."""
        text = unicodedata.normalize("NFKC", title)
        folded = text.casefold()
        for name, needles in self.library_overrides.items():
            if any(unicodedata.normalize("NFKC", needle).casefold() in folded for needle in needles):
                return name
        if self.is_generated(relative_path):
            return "generated-clips"
        for name, patterns in self.priority_libraries.items():
            if _matches(patterns, text):
                return name
        labels = self.classify(text)
        library = self.domain_libraries.get(labels["primaryDomain"])
        if library is None:
            library = next((n for n, p in self.fallback_libraries.items() if _matches(p, text)), None)
        language = labels["primaryLanguage"]
        if language:
            return f"{library or 'programming-general'}/{language}"
        return library or "unsorted"

    def is_generated(self, relative_path: str) -> bool:
        return bool(_matches(self.generated, relative_path))


def probe(path: Path) -> dict:
    """Read container headers: duration, audio presence, embedded subtitle tracks."""
    try:
        with av.open(str(path)) as container:
            duration = container.duration / av.time_base if container.duration else None
            return {
                "durationSeconds": round(duration, 1) if duration is not None else None,
                "hasAudio": len(container.streams.audio) > 0,
                "embeddedSubtitleStreams": len(container.streams.subtitles),
                "probeError": None,
            }
    except Exception as error:  # a damaged or partial download must not stop the run
        return {
            "durationSeconds": None,
            "hasAudio": None,
            "embeddedSubtitleStreams": None,
            "probeError": type(error).__name__,
        }


def build_entry(rules: Rules, root: Path, path: Path) -> dict:
    relative = path.relative_to(root).as_posix()
    title = unicodedata.normalize("NFKC", path.stem).strip() or path.name
    generated = rules.is_generated(relative)
    classification = rules.classify("" if generated else title)
    return {
        "schemaVersion": "atlas.video-catalog-entry.v1",
        "videoSha256": sha256_file(path),
        "byteLength": path.stat().st_size,
        "relativePath": relative,
        "title": title,
        "kind": "generated_or_fixture" if generated else "titled",
        **probe(path),
        **classification,
        "rulesRevision": rules.revision,
        "classificationStatus": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
    }


def render_markdown(entries: list) -> str:
    titled = [e for e in entries if e["kind"] == "titled"]
    groups = {}
    for entry in titled:
        groups.setdefault(entry["primaryLanguage"] or "no language in title", []).append(entry)
    order = sorted(groups, key=lambda g: (g == "no language in title", -len(groups[g]), g))
    lines = [
        "# Videos by programming language (title-only proposal)",
        "",
        "Score is an unjudged heuristic for ordering. Nothing was moved or renamed.",
        "",
        "| Group | Videos |",
        "|---|---|",
    ]
    lines += [f"| {g} | {len(groups[g])} |" for g in order]

    def rows(items):
        for e in sorted(items, key=lambda e: (-e["relevanceScore"], e["title"].lower())):
            minutes = f"{e['durationSeconds'] / 60:.0f} min" if e["durationSeconds"] else "? min"
            yield f"- {e['relevanceScore']:.2f} · {e['title']} ({minutes})"

    for group in order:
        lines += ["", f"## {group} ({len(groups[group])})"]
        if group == "no language in title":
            by_domain = {}
            for entry in groups[group]:
                by_domain.setdefault(entry["primaryDomain"] or "unresolved", []).append(entry)
            for domain in sorted(by_domain, key=lambda d: (d == "unresolved", -len(by_domain[d]), d)):
                lines += ["", f"### {domain} ({len(by_domain[domain])})", *rows(by_domain[domain])]
        else:
            lines += list(rows(groups[group]))
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    root = args.root.resolve()
    rules = Rules()
    validator = jsonschema.Draft202012Validator(json.loads(ENTRY_SCHEMA_PATH.read_text("utf-8")))

    paths = sorted(p for p in root.rglob("*") if p.suffix.lower() in VIDEO_EXTENSIONS and p.is_file())
    entries, failures = [], []
    for number, path in enumerate(paths, 1):
        try:
            entry = build_entry(rules, root, path)
            validator.validate(entry)
            entries.append(entry)
        except (OSError, jsonschema.ValidationError) as error:
            failures.append({"relativePath": path.relative_to(root).as_posix(), "error": str(error).splitlines()[0]})
        if number % 100 == 0:
            print(f"{number}/{len(paths)}", file=sys.stderr, flush=True)

    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "catalog.jsonl").write_text(
        "".join(json.dumps(e, ensure_ascii=False) + "\n" for e in entries), "utf-8"
    )
    (args.out / "catalog-by-language.md").write_text(render_markdown(entries), "utf-8")
    titled = [e for e in entries if e["kind"] == "titled"]
    summary = {
        "videos": len(entries),
        "titled": len(titled),
        "generatedOrFixture": len(entries) - len(titled),
        "primaryLanguage": dict(Counter(e["primaryLanguage"] or "none" for e in titled).most_common()),
        "primaryDomain": dict(Counter(e["primaryDomain"] or "unresolved" for e in titled).most_common()),
        "withEmbeddedSubtitles": sum(1 for e in entries if e["embeddedSubtitleStreams"]),
        "withoutAudio": sum(1 for e in entries if e["hasAudio"] is False),
        "probeErrors": sum(1 for e in entries if e["probeError"]),
        "duplicateContentCopies": len(entries) - len({e["videoSha256"] for e in entries}),
        "totalHours": round(sum(e["durationSeconds"] or 0 for e in entries) / 3600, 1),
        "failures": failures,
        "rulesRevision": rules.revision,
    }
    (args.out / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False), "utf-8")
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
