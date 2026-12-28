"""Run: python -m pytest scripts/ingest/test_extract_ca_codes_pubinfo.py"""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("extract_pubinfo", Path(__file__).with_name("extract-ca-codes-pubinfo.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

AS_OF = "2026-10-11"


def row(section, effective, history, version="v1"):
    return {"law_code": "CIV", "section_num": section, "effective_date": effective, "history": history,
            "trans_update": None, "version_id": version}


def status(history, effective="2026-01-01", as_of=AS_OF):
    return mod.version_status(history, effective, as_of)[0]


def test_status_from_history_dates():
    assert status("Effective January 1, 2026. Repealed as of October 1, 2026, by its own provisions.") == "ENDED"
    assert status("Effective January 1, 2026. Inoperative July 1, 2026. Repealed as of January 1, 2027.") == "ENDED"
    assert status("Effective January 1, 2026. Repealed as of January 1, 2027.") == "IN_FORCE"
    assert status("Effective January 1, 2026. Operative January 1, 2028, pursuant to Section 1.") == "NOT_YET"
    assert status("Effective June 29, 2026.", "2026-06-29", "2025-04-27") == "NOT_YET"
    assert status(None, None) == "IN_FORCE"


def test_later_operative_date_revives():
    note = "Inoperative January 1, 2020. Operative January 1, 2022, by Sec. 2."
    assert status(note, "2018-01-01") == "IN_FORCE"


def test_conditional_clause_is_flagged_not_applied():
    note = "Conditionally repealed as of January 1, 2025, pursuant to Sec. 14124.168."
    state, _, conditional = mod.version_status(note, "2024-06-29", AS_OF)
    assert (state, conditional) == ("IN_FORCE", True)


def test_subdivision_clause_does_not_end_the_section():
    note = "Subdivision (c) amended June 5, 2018, by Prop. 72.  Res.Ch. 1, 2018.   Subd. (h) inoperative February 16, 2021, pursuant to Section 2.1."
    assert status(note, None) == "IN_FORCE"
    assert status("Effective January 1, 2024.   Subdivisions (m) and (n) inoperative January 1, 2023.", "2024-01-01") == "IN_FORCE"
    # The whole section ends here: the subdivision is only the authority for it.
    assert status("Effective January 1, 2012.   Inoperative January 1, 2017, as provided in subd. (g).", "2012-01-01") == "ENDED"


def test_constitution_sections_are_keyed_by_article():
    def cons(article, section):
        return {"law_code": "CONS", "article": article, "section_num": section, "effective_date": None,
                "history": None, "trans_update": None, "version_id": article}

    chosen, _ = mod.select_versions([cons("I", "SECTION 1."), cons("XIII", "SECTION 1.")], AS_OF)
    assert len(chosen) == 2
    assert [mod.section_number("CONS", s) for s in ("SECTION 1.", "SEC. 22.", "Section 4", "Sec. 7")] == ["1", "22", "4", "7"]
    assert mod.section_number("CIV", "1950.5.") == "1950.5"


def test_picks_version_in_force_not_latest_effective():
    chosen, omitted = mod.select_versions([
        row("2982.", "2026-01-01", "Repealed as of October 1, 2026.", "old"),
        row("2982.", "2026-01-01", "Operative October 1, 2026.", "new"),
        row("9.", "2024-01-01", "Effective January 1, 2024.", "current"),
        row("9.", "2026-01-01", "Operative January 1, 2028.", "future"),
        row("7.", "2020-01-01", "Repealed as of January 1, 2026.", "dead"),
    ], AS_OF)
    assert chosen[("CIV", "2982.")]["version_id"] == "new"
    assert chosen[("CIV", "9.")]["version_id"] == "current"
    assert omitted == {("CIV", "7."): "ENDED"}
