package main

import (
	"math"
	"testing"
)

func TestBM25TermAndCSRParity(t *testing.T) {
	score, err := BM25Term(5, 100, 10000, 250, 200.0, DefaultBM25K1, DefaultBM25B)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	// Reference: idf=ln(1 + (10000-100+0.5)/(100+0.5))=4.60028..., term=7.87597...
	if math.Abs(score-7.87597) > 1e-4 {
		t.Fatalf("expected ~7.87597, got %v", score)
	}

	// Reject invalid statistics
	if _, err := BM25Term(1, 0, 100, 10, 10.0, 1.2, 0.75); err == nil {
		t.Fatalf("expected error for tf>0 with df=0")
	}
	if _, err := BM25Term(1, 5, 100, 10, math.NaN(), 1.2, 0.75); err == nil {
		t.Fatalf("expected error for NaN avgdl")
	}

	// Sparse CSR row parity against Float64 BM25DocumentScore
	terms := []BM25TermInput{
		{TermID: 10, TF: 5, DF: 100},
		{TermID: 42, TF: 2, DF: 500},
		{TermID: 10, TF: 5, DF: 100}, // duplicate query term ignored
	}
	docScore, err := BM25DocumentScore(terms, 250, 10000, 200.0, DefaultBM25K1, DefaultBM25B)
	if err != nil {
		t.Fatalf("BM25DocumentScore error: %v", err)
	}

	w10, _ := BM25Term(5, 100, 10000, 250, 200.0, DefaultBM25K1, DefaultBM25B)
	w42, _ := BM25Term(2, 500, 10000, 250, 200.0, DefaultBM25K1, DefaultBM25B)
	csrScore, err := BM25SparseCSRRowScore(
		[]uint32{10, 25, 42},
		[]float32{float32(w10), 1.25, float32(w42)},
		map[uint32]struct{}{10: {}, 42: {}},
	)
	if err != nil {
		t.Fatalf("BM25SparseCSRRowScore error: %v", err)
	}
	if math.Abs(docScore-csrScore) > 1e-5 {
		t.Fatalf("CSR parity mismatch: doc=%v csr=%v", docScore, csrScore)
	}
}
