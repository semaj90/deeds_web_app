"""Extract California code sections from the official leginfo bulk feed (pubinfo_*.zip).

Source: https://downloads.leginfo.legislature.ca.gov/ (published by the Legislature for reuse).
Reads LAW_SECTION_TBL.dat + referenced .lob files only; writes one JSON object per current section.

  python -I extract-ca-codes-pubinfo.py --zip pubinfo_2025.zip --out sections.jsonl --codes PEN,HSC,CIV

Of several ACTIVE versions of one section, keeps the one in force on --as-of (default today), judged from the
effective_date column and the dates in the history note; the latest start date wins. A section with no version in
force is left out and counted. "Conditionally ..." clauses cannot be decided from the feed: the version is kept and
marked "conditional". For an old zip, pass --as-of with the feed date. A clause about subdivisions ("Subd. (h)
inoperative ...") does not end the section. CONS (the Constitution) restarts section numbers in each article, so
its sections are identified by article and number.
"""
import argparse, datetime, hashlib, html, json, re, zipfile

COLS = ["id", "law_code", "section_num", "op_statutes", "op_chapter", "op_section", "effective_date",
        "version_id", "division", "title", "part", "chapter", "article", "history", "content_lob",
        "active_flag", "trans_uid", "trans_update"]


def cell(v):
    if v == "NULL":
        return None
    return v[1:-1] if len(v) >= 2 and v[0] == "`" and v[-1] == "`" else v


def to_text(xml):
    t = re.sub(r"<\s*br\s*/?>", "\n", xml, flags=re.I)
    t = re.sub(r"</\s*(p|div|li|caml:[A-Za-z]+)\s*>", "\n", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = html.unescape(t)
    lines = [re.sub(r"[ \t ]+", " ", ln).strip() for ln in t.splitlines()]
    return "\n".join(ln for ln in lines if ln)


MONTH_DATE = r"((?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4})"
EVENT = re.compile(r"\b(conditionally\s+)?(inoperative|repealed|operative)(?:\s+(?:on|as|of|or|after))*\s+" + MONTH_DATE, re.I)
# A history sentence whose subject is part of a section. "Inoperative ..., as provided in subd. (g)" is not one.
SENTENCE_END = re.compile(r"\.\s+(?=[A-Z])")
PART_SUBJECT = re.compile(r"\s*(subds?\.|subdivisions?\b|paragraphs?\b)", re.I)


def section_key(r):
    """What identifies one section: the number, plus the article for the Constitution."""
    if r["law_code"] == "CONS":
        return (r["law_code"], r.get("article") or "", r["section_num"])
    return (r["law_code"], r["section_num"])


def section_number(law_code, raw):
    """"1950.5." -> "1950.5"; the Constitution's "SEC. 22." / "SECTION 1." -> "22" / "1"."""
    if law_code == "CONS":
        raw = re.sub(r"(?i)^\s*(section|sec\.)\s*", "", raw)
    return raw.strip().rstrip(".")


def version_status(history, effective, as_of):
    """Return (status, start, conditional); status is IN_FORCE, NOT_YET or ENDED."""
    starts, ends, conditional = [], [], False
    note = " ".join((history or "").split())
    for event in EVENT.finditer(note):
        sentence_start = max((m.end() for m in SENTENCE_END.finditer(note, 0, event.start())), default=0)
        if PART_SUBJECT.match(note, sentence_start, event.start()):
            continue
        maybe, word, text = event.groups()
        if maybe:
            conditional = True
            continue
        day = datetime.datetime.strptime(text.title(), "%B %d, %Y").date().isoformat()
        (starts if word.lower() == "operative" else ends).append(day)
    starts = starts or [(effective or "0000-00-00")[:10]]
    begun = [d for d in starts if d <= as_of]
    if not begun:
        return "NOT_YET", min(starts), conditional
    start = max(begun)
    # An end date stands unless the note states a later operative date.
    if any(d <= as_of and d >= start for d in ends) or (ends and max(ends) <= as_of and start == (effective or "")[:10]):
        return "ENDED", start, conditional
    return "IN_FORCE", start, conditional


def select_versions(rows, as_of):
    """Pick one version in force per section (see section_key). Returns (chosen, omitted)."""
    groups = {}
    for r in rows:
        groups.setdefault(section_key(r), []).append(r)
    chosen, omitted = {}, {}
    for key, versions in groups.items():
        live, states = [], set()
        for r in versions:
            status, start, conditional = version_status(r["history"], r["effective_date"], as_of)
            states.add(status)
            if status == "IN_FORCE":
                r["conditional"] = conditional
                live.append(((start, r["effective_date"] or "", r["trans_update"] or "", r["version_id"] or ""), r))
        if live:
            chosen[key] = max(live, key=lambda item: item[0])[1]
        else:
            omitted[key] = "+".join(sorted(states))
    return chosen, omitted


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--codes", required=True)
    ap.add_argument("--as-of", type=datetime.date.fromisoformat, default=datetime.date.today())
    a = ap.parse_args()
    want = {c.strip().upper() for c in a.codes.split(",") if c.strip()}
    as_of = a.as_of.isoformat()
    rows = []
    with zipfile.ZipFile(a.zip) as z:
        with z.open("LAW_SECTION_TBL.dat") as f:
            for raw in f:
                parts = raw.decode("utf-8", "replace").rstrip("\n").split("\t")
                if len(parts) != len(COLS):
                    continue
                r = dict(zip(COLS, (cell(p) for p in parts)))
                if r["law_code"] not in want or r["active_flag"] != "Y" or not r["content_lob"]:
                    continue
                rows.append(r)
        best, omitted = select_versions(rows, as_of)
        n = 0
        with open(a.out, "w", encoding="utf-8") as out:
            for _, r in sorted(best.items()):
                code = r["law_code"]
                try:
                    xml = z.read(r["content_lob"]).decode("utf-8", "replace")
                except KeyError:
                    continue
                text = to_text(xml)
                if not text:
                    continue
                out.write(json.dumps({
                    "law_code": code, "section_num": section_number(code, r["section_num"]), "text": text,
                    "sha256": hashlib.sha256(xml.encode("utf-8")).hexdigest(),
                    "effective_date": r["effective_date"][:10] if r["effective_date"] else None,
                    "op_statutes": r["op_statutes"], "op_chapter": r["op_chapter"], "op_section": r["op_section"],
                    "division": r["division"], "title": r["title"], "part": r["part"], "chapter": r["chapter"],
                    "article": r["article"], "history": r["history"], "version_id": r["version_id"],
                    "source_id": r["id"], "as_of": as_of, "conditional": r["conditional"],
                }, ensure_ascii=False) + "\n")
                n += 1
    print(f"wrote {n} sections for {sorted(want)} in force on {as_of}; "
          f"left out {len(omitted)} with no version in force; "
          f"{sum(r['conditional'] for r in best.values())} marked conditional")
    for key, why in sorted(omitted.items()):
        print(f"  left out {' '.join(part.rstrip('.') for part in key)} ({why})")


if __name__ == "__main__":
    main()
