"""Independent scalar oracle for tokens emitted by the canonical JS BM25 owner."""
from collections import Counter
import json
import math
import sys


def score(documents, queries, k1=1.2, b=0.75):
    if not documents:
        raise ValueError("BM25_CORPUS_EMPTY")
    counts = [Counter(row) for row in documents]
    df = Counter(t for row in counts for t in row)
    lengths = [sum(row.values()) for row in counts]
    avg = max(sum(lengths) / len(lengths), 1)
    return [[sum(
        frequency * math.log1p((len(counts) - df[t] + 0.5) / (df[t] + 0.5))
        * row[t] * (k1 + 1) / (row[t] + k1 * (1 - b + b * length / avg))
        for t, frequency in Counter(query).items() if row[t]
    ) for row, length in zip(counts, lengths)] for query in queries]


if __name__ == "__main__":
    request = json.load(sys.stdin)
    json.dump(score(request["documents"], request["queries"]), sys.stdout)
