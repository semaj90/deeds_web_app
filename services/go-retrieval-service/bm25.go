package main

import (
	"fmt"
	"math"
)

const (
	DefaultBM25K1 = 1.2
	DefaultBM25B  = 0.75
)

type BM25TermInput struct {
	TermID uint32
	TF     int
	DF     int
}

// BM25Term computes the Okapi BM25 single-term contribution using positive Lucene IDF.
func BM25Term(tf, df, n, dl int, avgdl, k1, b float64) (float64, error) {
	if n <= 0 || df < 0 || df > n || dl < 0 || tf < 0 || tf > dl || avgdl <= 0 || k1 <= 0 || b < 0 || b > 1 {
		return 0, fmt.Errorf("invalid BM25 statistics")
	}
	for _, v := range []float64{avgdl, k1, b} {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return 0, fmt.Errorf("nonfinite BM25 parameter")
		}
	}
	if tf == 0 {
		return 0, nil
	}
	if df == 0 {
		return 0, fmt.Errorf("inconsistent term statistics")
	}

	idf := math.Log1p((float64(n-df) + 0.5) / (float64(df) + 0.5))
	frequency := float64(tf)
	normalization := k1 * (1.0 - b + b*float64(dl)/avgdl)
	score := idf * frequency * (k1 + 1.0) / (frequency + normalization)
	if math.IsNaN(score) || math.IsInf(score, 0) {
		return 0, fmt.Errorf("nonfinite BM25 result")
	}
	return score, nil
}

// BM25DocumentScore sums BM25Term over distinct query terms for a single document.
func BM25DocumentScore(terms []BM25TermInput, dl, n int, avgdl, k1, b float64) (float64, error) {
	seen := make(map[uint32]struct{}, len(terms))
	total := 0.0
	for _, t := range terms {
		if _, dup := seen[t.TermID]; dup {
			continue
		}
		seen[t.TermID] = struct{}{}
		s, err := BM25Term(t.TF, t.DF, n, dl, avgdl, k1, b)
		if err != nil {
			return 0, err
		}
		total += s
	}
	return total, nil
}

// BM25SparseCSRRowScore evaluates s = W * q for one precomputed CSR document row.
func BM25SparseCSRRowScore(colIndices []uint32, weights []float32, queryTerms map[uint32]struct{}) (float64, error) {
	if len(colIndices) != len(weights) {
		return 0, fmt.Errorf("CSR row length mismatch: cols=%d weights=%d", len(colIndices), len(weights))
	}
	total := 0.0
	for i, col := range colIndices {
		if _, hit := queryTerms[col]; hit {
			w := float64(weights[i])
			if math.IsNaN(w) || math.IsInf(w, 0) {
				return 0, fmt.Errorf("nonfinite CSR weight at col %d", col)
			}
			total += w
		}
	}
	return total, nil
}
