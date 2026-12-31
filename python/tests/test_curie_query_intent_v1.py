from __future__ import annotations

from atlas_graph_runtime.curie_query_intent_v1 import (
    extract_structured_query_kv_v1,
    resolve_domain_slug_with_crosswalk_v1,
    tokenize_curie_delimiters_v1,
)


def test_curie_delimiter_tokenization_and_crosswalk_resolution():
    assert tokenize_curie_delimiters_v1("atlas_domain_ontology:retrieval") == "atlas domain ontology retrieval"
    assert tokenize_curie_delimiters_v1("database.postgresql") == "database postgresql"
    assert resolve_domain_slug_with_crosswalk_v1("ATLASALG:pagerank") == ("graph",)
    assert resolve_domain_slug_with_crosswalk_v1("ATLASALG:hnsw") == ("retrieval", "database")
    assert resolve_domain_slug_with_crosswalk_v1("ATLASDOM:database.postgresql") == ("database",)
    assert resolve_domain_slug_with_crosswalk_v1("retrieval") == ("retrieval",)


def test_extract_structured_query_kv():
    kv = extract_structured_query_kv_v1(
        "TURBOVEC_UNAVAILABLE 503 port 8793 calling fuseSearchRuntimeCandidates for ATLASALG:bm25"
    )
    assert kv["curies"] == ["ATLASALG:bm25"]
    assert kv["crosswalkDomains"] == ["ATLASDOM:retrieval"]
    assert kv["errorCodes"] == ["TURBOVEC_UNAVAILABLE"]
    assert kv["portsOrStatuses"] == ["503", "8793"]
    assert kv["symbols"] == ["fuseSearchRuntimeCandidates"]


def test_extract_acronym_prefixed_pascal_case_symbols():
    kv = extract_structured_query_kv_v1(
        "DSPy 3.5.0 BaseLM subclass raises LMUnsupportedFeatureError with JSONAdapter and API GPU"
    )
    assert kv["symbols"] == ["BaseLM", "JSONAdapter", "LMUnsupportedFeatureError"]
    assert kv["errorCodes"] == []


def test_extract_snake_case_and_dotted_identifiers():
    kv = extract_structured_query_kv_v1(
        "why does use_native_function_calling fail in dspy.evaluate.answer_passage_match."
    )
    assert kv["symbols"] == [
        "dspy.evaluate.answer_passage_match",
        "use_native_function_calling",
    ]


def test_prose_versions_paths_and_curies_are_not_symbols():
    kv = extract_structured_query_kv_v1(
        "e.g. version 3.5.0 in scripts/atlas/build_index.py and notes.md, "
        "see github.com/a_b/c.d for ATLASDOM:data_flow."
    )
    assert kv["symbols"] == []
    assert kv["curies"] == ["ATLASDOM:data_flow"]



def test_bare_uppercase_words_are_acronyms_not_error_codes():
    kv = extract_structured_query_kv_v1("does TURBOVEC or POSTGRES raise SQLSTATE 23505")
    assert kv["errorCodes"] == ["23505"]
    assert kv["acronyms"] == ["POSTGRES", "TURBOVEC"]


def test_exception_classes_and_spans_point_into_original_query():
    query = "ATLASDOM:retrieval then dspy.utils.AdapterParseError in my_module.run_it"
    kv = extract_structured_query_kv_v1(query)
    assert kv["exceptionClasses"] == ["AdapterParseError"]
    assert "dspy.utils.AdapterParseError" in kv["symbols"]
    for span in kv["spans"]:
        assert query[span["start"]:span["end"]] == span["text"]
