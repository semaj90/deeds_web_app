from external_doc_eg2_vectors_v1 import parts


def test_long_text_is_split_into_spans_that_cover_it_in_order():
    text = ("alpha beta gamma delta\n" * 30) + "x" * 300
    known, too_long = {}, set()
    spans = parts("t", text, known, too_long, lambda source: None if len(source) > 120 else [1.0])
    assert spans[0][0] == 0 and spans[-1][1] == len(text)
    assert all(a[1] == b[0] for a, b in zip(spans, spans[1:]))
    assert all(sha in known and end - start <= 120 for start, end, sha in spans)
    assert too_long

    def never(source):
        raise AssertionError("a cached split must not embed again")

    assert parts("t", text, known, too_long, never) == spans
