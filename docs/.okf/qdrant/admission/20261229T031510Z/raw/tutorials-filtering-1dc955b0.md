<!-- source: https://qdrant.tech/documentation/tutorials-filtering/ -->

# Filtering & Data Modeling Tutorials

| Tutorial | What You Build | Stack |
| --- | --- | --- |
| [Multitenancy with Qdrant](https://qdrant.tech/documentation/examples/multitenancy/) | Set up multitenancy with Qdrant using payload-based partitioning to keep each user's data fully isolated in one collection. | Python, FastEmbed |
| [Geo-Filtered Search](https://qdrant.tech/documentation/tutorials-search-engineering/geo-search/) | Combine semantic search with location in Qdrant: an interactive demo, why a geo filter is more than a filter, how Qdrant keeps the index connected, and how to build it. | Python |
| [Dynamic Payloads](https://qdrant.tech/documentation/tutorials-search-engineering/index-dynamic-payloads/) | Index open-ended payloads whose keys are data in Qdrant, using a nested filter over a fixed key-value array instead of one index per key. | Python |
| [Branch-Aware Search](https://qdrant.tech/documentation/tutorials-search-engineering/branch-aware-search/) | Scope search to a version-controlled branch in Qdrant so a query returns that branch's live view, inherited from its ancestors. | Python |
| [Collection Slicing](https://qdrant.tech/documentation/tutorials-search-engineering/slicing-filter/) | Split a Qdrant collection into disjoint, deterministic subsets with the slice filter for parallel scroll and reproducible sampling. | Python |
| [LLM-Powered Filter Automation](https://qdrant.tech/documentation/search-precision/automate-filtering-with-llms/) | Use LLMs to translate natural-language queries into Qdrant payload filters for precise, conversational search. | Python, FastEmbed, Anthropic |
