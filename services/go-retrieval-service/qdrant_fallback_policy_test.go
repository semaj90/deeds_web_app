package main

import (
	"testing"

	qdrantclient "github.com/qdrant/go-client/qdrant"
)

func TestCodebaseRESTFallbackOnlyAllowsLosslessDefaultVectorQuery(t *testing.T) {
	const defaultCollection = "codebase_chunks_768"
	tests := []struct {
		name         string
		collection   string
		query        string
		kinds        []string
		pathPrefixes []string
		filters      []*qdrantclient.Condition
		bm25         bool
		want         bool
	}{
		{name: "plain default vector query", collection: defaultCollection, want: true},
		{name: "alternate representation collection", collection: "codebase_chunks_768_turbo8", want: false},
		{name: "kind filter", collection: defaultCollection, kinds: []string{"function"}, want: false},
		{name: "path filter", collection: defaultCollection, pathPrefixes: []string{"src/"}, want: false},
		{name: "extra identity filter", collection: defaultCollection, filters: []*qdrantclient.Condition{{}}, want: false},
		{name: "hybrid query", collection: defaultCollection, query: "find parser", bm25: true, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := canUseCodebaseRESTFallbackV1(tt.collection, defaultCollection, tt.query, tt.kinds, tt.pathPrefixes, tt.filters, tt.bm25)
			if got != tt.want {
				t.Fatalf("canUseCodebaseRESTFallbackV1() = %v, want %v", got, tt.want)
			}
		})
	}
}
