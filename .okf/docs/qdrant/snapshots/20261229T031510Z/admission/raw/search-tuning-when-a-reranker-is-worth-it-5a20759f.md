<!-- source: https://qdrant.tech/documentation/search-tuning/when-a-reranker-is-worth-it/ -->

# When Is a Reranker Worth It?

Before you tune a reranker, use the [pre-tuning checks](https://qdrant.tech/documentation/search-tuning/before-tuning-a-qdrant-collection/) to verify index state and set a labeled baseline.

Your candidate list can already contain documents your ranking never shows. Score those candidates as if they were perfectly ordered, then compare that with the score your pipeline returns today. The gap between the two is everything a better ranking stage could recover, so measure it before you reach for a model. Use `nDCG@10`, which grades the top 10 results and gives more credit to relevant documents near the top.

A wide gap means a better order is worth chasing. The deepest count measured here was 200 candidates. At that count, the `nDCG@10` gap ran from 0.247 to 0.487 across the five datasets, and [candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/) shows how to measure it on your own collection.

Reranking covers several model families. This article measures cross-encoders, which read the query and candidate together as a single sequence. A classification head returns one relevance score for the pair. Joint reading lets the model capture token interactions that separately encoded query and document vectors miss.

Every candidate takes a forward pass at query time, which rules a cross-encoder out as a first stage and keeps it in the reranking slot. Late interaction models rerank from stored vectors instead, and the last section covers where they fit.

**Note:** The measurements in this article use five public datasets chosen to vary in corpus size, document and query shape, and relevance task, so read these reranker deltas as directional. They range from 5,183 to 100,000 documents, and each collection was built in one batch on one shard, unquantized and unfiltered, with `all-MiniLM-L6-v2` for dense retrieval and Qdrant's core BM25 for sparse retrieval. Four cross-encoders reranked the fused candidates at counts from 10 through 200, scored on 200 queries per dataset. [Held-out validation](https://qdrant.tech/documentation/search-tuning/before-tuning-a-qdrant-collection/#check-the-winner-on-fresh-queries) explains the split, and [building a labeled set](https://qdrant.tech/documentation/search-tuning/before-tuning-a-qdrant-collection/#make-sure-your-labels-can-detect-a-gain) explains the labels.

The Decide whether to rerank prompt hands this call to an agent, starting with the cheaper alternative worth ruling out before you add a model.

Agent Prompt
Decide whether to rerank

```
Help me decide whether a reranker is worth adding to my search. First, read https://skills.qdrant.tech/qdrant-search-quality/search-strategies/SKILL.md and https://skills.qdrant.tech/qdrant-search-quality/search-strategies/relevance-feedback/SKILL.md.

Ask me how I currently rank results, which queries I have relevance labels for, and what my latency budget is. Wait until I provide labels before recommending anything. Then help me determine whether a reranker would address the problem I’m seeing, or whether expanding the candidate pool with relevance feedback would be a cheaper way to solve it.

Start by measuring how much room there is to improve. Compare my pipeline’s current results with the best possible ordering of the same candidates. If the gap is too small to justify a reranker’s cost, tell me.

If there’s enough room to improve, test reranking 10 candidates using the model I would actually deploy. If it doesn’t improve results, don’t increase the candidate count to try to get a win. Before ruling it out, check whether the model fits my data: compare the 95th-percentile token count of my query–document pairs with its context window, and compare its training domain with my corpus.

Only if the test improves results, find the smallest candidate count that preserves most of the gain. Then measure throughput and tail latency on my deployment hardware, and tell me whether the setup can meet my serving requirements.
```

Uses the
[`qdrant-search-quality/search-strategies`](https://skills.qdrant.tech/qdrant-search-quality/search-strategies/SKILL.md) and
[`qdrant-search-quality/search-strategies/relevance-feedback`](https://skills.qdrant.tech/qdrant-search-quality/search-strategies/relevance-feedback/SKILL.md)
agent skills.
[What are agent skills?](https://qdrant.tech/documentation/agentic-tools/skills/)

## Test a Reranker in Three Steps

1. Establish the baseline the reranker has to beat: [tuned fusion](https://qdrant.tech/documentation/search-tuning/how-to-tune-hybrid-search/) if you run hybrid search, your current ranking if you run dense-only or sparse-only. Confirm the documents your labels mark relevant reach the candidate list. A reranker only reorders what it receives; missing documents are a [candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/) or retrieval problem.
2. Rerank 10 candidates with the model you would actually serve, since model choice moved our results more than any other setting. Read its model card first for languages, domains, and context window. [Reranking with FastEmbed](https://qdrant.tech/documentation/fastembed/fastembed-rerankers/) shows the cross-encoder workflow and the available models. Compare the result with the first-stage baseline on held-out labeled queries.
3. Raise the candidate count only if the reranker wins. Measure throughput on your document lengths before making it part of the serving path.

Step 2 starts from the request your service already sends. Request the payload fields the reranker reads and your labels key on, and keep the fusion settings you serve today.

```
from qdrant_client import QdrantClient, models

# Both prefetches use the models the collection was indexed with.
from your_embedding_setup import dense_query, sparse_query

client = QdrantClient(
    url="https://YOUR-CLUSTER.cloud.qdrant.io",
    api_key="<your-api-key>",
)
query_text = "the query text"

fused = client.query_points(
    collection_name="products",
    prefetch=[
        models.Prefetch(query=dense_query, using="dense", limit=200),
        models.Prefetch(query=sparse_query, using="bm25", limit=200),
    ],
    # Your tuned fusion settings; k=2 with equal weights is the default.
    # RrfQuery needs Qdrant v1.17 or later and a client release that exposes it.
    query=models.RrfQuery(rrf=models.Rrf(k=2, weights=[1.0, 1.0])),
    limit=10,
    with_payload=["text", "doc_id"],
).points

```

Then score the same 10 candidates with a cross-encoder and sort them by that score. Any [FastEmbed cross-encoder](https://qdrant.tech/documentation/fastembed/fastembed-rerankers/) works here, so name the model you plan to serve. `Xenova/ms-marco-MiniLM-L-6-v2` appears in the examples because it is the quickest to download.

```
from fastembed.rerank.cross_encoder import TextCrossEncoder

encoder = TextCrossEncoder(model_name="Xenova/ms-marco-MiniLM-L-6-v2")
scores = list(encoder.rerank(query_text, [point.payload["text"] for point in fused]))

# Sort by position so tied scores never compare the points themselves.
order = sorted(range(len(fused)), key=lambda i: scores[i], reverse=True)
reranked = [fused[i] for i in order]

```

You now have two orderings of the same 10 candidates. Score both with the `nDCG@10` function from the [pre-tuning article](https://qdrant.tech/documentation/search-tuning/before-tuning-a-qdrant-collection/#make-sure-your-labels-can-detect-a-gain).

```
# relevance holds this query's labels, keyed by doc_id.
before = ndcg_at_k([point.payload["doc_id"] for point in fused], relevance)
after = ndcg_at_k([point.payload["doc_id"] for point in reranked], relevance)

```

Run that over your labeled queries, average the per-query difference, then check the interval around it before you trust the direction.

## Compare with the Best First Stage

Compare the reranker against the strongest first stage you can build. Qdrant’s default reciprocal rank fusion (RRF) is already a solid baseline, and fusion tuned on your own labels is stronger. A reranker measured against the default can look like a win that tuning would have delivered for far less work at query time.

So [tune fusion](https://qdrant.tech/documentation/search-tuning/how-to-tune-hybrid-search/) first, then make that tuned ranking the number the reranker has to beat on held-out labeled queries.

Each row in the following table reports the best of four cross-encoders on that dataset. The deltas show the `nDCG@10` change over default RRF and over fusion tuned on the same candidates. `MiniLM-L-6`, `MiniLM-L-12`, and `bge-reranker-base` truncate each pair at 512 tokens. `jina-reranker-v2` reads up to 1024 and was trained on a broader mix, including code.

The held-out column is the one that decides. It holds the share of 200 split-half draws where the gain survived on queries it was not selected on.

| Dataset | Best Model | vs. Default RRF | vs. Tuned Fusion | Held Out |
| --- | --- | --- | --- | --- |
| SciFact | `jina-reranker-v2` @ 200 | +0.057 | +0.033 | no, 37% |
| ArguAna | `jina-reranker-v2` @ 25 | +0.031 | +0.017 | no, 2.5% |
| WANDS | `MiniLM-L-6` @ 200 | +0.039 | -0.008 | no, 0% |
| CodeSearchNet | `jina-reranker-v2` @ 200 | +0.169 | +0.135 | yes, 100% |
| DBPedia-entity | `jina-reranker-v2` @ 200 | +0.137 | +0.115 | yes, 100% |

Ship a reranker gain only when it survives held-out validation. The two confirmed wins here held in 100% of the split-half draws, while the three unconfirmed results held in under half of them. When a positive result fails the split, add queries or keep fusion, and use [the label-count table in the pre-tuning article](https://qdrant.tech/documentation/search-tuning/before-tuning-a-qdrant-collection/#make-sure-your-labels-can-detect-a-gain) to size that confirmation.

Keep fusion when the reranker loses to the tuned first stage. WANDS gained +0.039 over default RRF and still lost to fusion tuned on the same candidates.

Both confirmed wins came from the model whose window and training data fit the corpus, scoring the same candidates the other three saw. Even those wins closed part of the gap, recovering 46% of it on CodeSearchNet and 24% on DBPedia-entity.

On DBPedia-entity, fusion left the page for “(Just Like) Starting Over” at rank 49 of 200, even though every term of the query “John Lennon Yoko Ono album Starting Over” sits in the page’s first two sentences. Fusion reads ranks, and neither prefetch ranked the page high: 35th dense, 45th sparse, behind pages whose titles name both Lennon and Ono. The cross-encoder read the query and page as one sequence and put it first.

## Diagnose a Loss Before You Stop

If the reranker loses at 10 candidates, go back to fit and measure it. Tokenize a sample of your query-document pairs with the model’s tokenizer. Compare the 95th percentile length with the model’s window: a longer pair gets truncated, and the model scores a document it only partly read. Then reread the card’s languages and domains against your corpus.

Two mismatches explain every loss in the table. Long queries are the first. ArguAna queries average 168 words, which leaves little room for the document inside a 512-token truncation. The 1024-token model turned that loss into a win, though it held in only 2.5% of the held-out splits, so the label set cannot confirm it.

A training-domain gap is the second. None of the three older models was trained on code, and `jina-reranker-v2` flipped CodeSearchNet from a loss into the largest confirmed win in the table, scoring the same candidates the others saw.

If you find a mismatch, swap in a model whose window and training data fit your documents and rerun the 10-candidate test. If the model fits and still loses, keep the tuned first stage and spend the tuning effort elsewhere: on WANDS, tuned fusion beat all four models at every candidate count.

## Set Candidate Count After a Win

Start with 10 candidates, and confirm on your labeled queries that the reranker beats tuned fusion before you change the count. In these five datasets, every configuration that trailed tuned fusion at 10 candidates still trailed it at 200, so a deeper list did not rescue a reranker that lost at 10; treat that as a finding to check against your own labels and not as an always-valid guarantee. `nDCG@10` grades the same top 10 results at every count, so the count changes only what the reranker gets to choose from.

![Five dataset lines share one plot of reranker gain over tuned fusion. CodeSearchNet and DBPedia-entity gain most as candidate count increases. WANDS stays negative, and ArguAna peaks at 25 then falls slightly below zero at 200.](https://qdrant.tech/documentation/reranker/gain.svg)

The best nDCG@10 change over tuned fusion among four models, by candidate count. A line above zero is a reranker win; WANDS never crosses it.

Chart data

**Measured reranker results**

| dataset | candidate\_count | best\_gain | best\_model | reranker\_ndcg\_10 | tuned\_fusion\_ndcg\_10 |
| --- | --- | --- | --- | --- | --- |
| SciFact | 10 | 0.016245 | jina-reranker-v2-base-multilingual | 0.781827 | 0.765582 |
| SciFact | 25 | 0.031150 | jina-reranker-v2-base-multilingual | 0.796732 | 0.765582 |
| SciFact | 50 | 0.028209 | jina-reranker-v2-base-multilingual | 0.793791 | 0.765582 |
| SciFact | 100 | 0.029876 | jina-reranker-v2-base-multilingual | 0.795458 | 0.765582 |
| SciFact | 200 | 0.032718 | jina-reranker-v2-base-multilingual | 0.798300 | 0.765582 |
| ArguAna | 10 | 0.006772 | jina-reranker-v2-base-multilingual | 0.469684 | 0.462912 |
| ArguAna | 25 | 0.017350 | jina-reranker-v2-base-multilingual | 0.480262 | 0.462912 |
| ArguAna | 50 | 0.010199 | jina-reranker-v2-base-multilingual | 0.473111 | 0.462912 |
| ArguAna | 100 | 0.000613 | jina-reranker-v2-base-multilingual | 0.463525 | 0.462912 |
| ArguAna | 200 | -0.001043 | jina-reranker-v2-base-multilingual | 0.461869 | 0.462912 |
| WANDS | 10 | -0.033478 | ms-marco-MiniLM-L-12-v2 | 0.742713 | 0.776191 |
| WANDS | 25 | -0.009709 | jina-reranker-v2-base-multilingual | 0.766482 | 0.776191 |
| WANDS | 50 | -0.008270 | ms-marco-MiniLM-L-6-v2 | 0.767921 | 0.776191 |
| WANDS | 100 | -0.008970 | ms-marco-MiniLM-L-6-v2 | 0.767220 | 0.776191 |
| WANDS | 200 | -0.007916 | ms-marco-MiniLM-L-6-v2 | 0.768275 | 0.776191 |
| CodeSearchNet | 10 | 0.046975 | jina-reranker-v2-base-multilingual | 0.729504 | 0.682529 |
| CodeSearchNet | 25 | 0.086092 | jina-reranker-v2-base-multilingual | 0.768621 | 0.682529 |
| CodeSearchNet | 50 | 0.107161 | jina-reranker-v2-base-multilingual | 0.789690 | 0.682529 |
| CodeSearchNet | 100 | 0.129529 | jina-reranker-v2-base-multilingual | 0.812058 | 0.682529 |
| CodeSearchNet | 200 | 0.135025 | jina-reranker-v2-base-multilingual | 0.817554 | 0.682529 |
| DBPedia-entity | 10 | 0.032788 | jina-reranker-v2-base-multilingual | 0.490784 | 0.457996 |
| DBPedia-entity | 25 | 0.096173 | jina-reranker-v2-base-multilingual | 0.554169 | 0.457996 |
| DBPedia-entity | 50 | 0.111213 | jina-reranker-v2-base-multilingual | 0.569209 | 0.457996 |
| DBPedia-entity | 100 | 0.113639 | jina-reranker-v2-base-multilingual | 0.571635 | 0.457996 |
| DBPedia-entity | 200 | 0.114618 | jina-reranker-v2-base-multilingual | 0.572614 | 0.457996 |

Step 1 confirmed that your relevant documents reach the candidate list. Run that same check at each count you are considering, before you run the reranker at any of them. The share of queries whose relevant documents are already in the candidate list limits how much increasing the count can help. Beyond that point, extra candidates only add documents that can push the relevant ones out of the top 10.

Rerank only at candidate counts where that share is still climbing. When the first stage finds relevant documents early, the share flattens quickly. In ArguAna, each query has one relevant document, and 90% of queries already included it within the first 25 candidates. Increasing the count to 200 raised that share to 98%, but turned the gain into a loss.

Where the share keeps rising, deeper reranking keeps finding documents the first stage buried. CodeSearchNet held the relevant document for 80.5% of queries at 25 candidates and for 90.5% at 200, and its gain kept climbing through 200.

The relevance gain can flatten before that share does, so take the smallest count that captures most of it. DBPedia-entity reached 96% of its eventual gain by 50 candidates, so going to 200 quadrupled the reranking work for the last 4%.

The shape you get depends on how many relevant documents your queries have and how well your first stage already ranks them. Measure it on your own labels rather than borrowing a count from these datasets.

## Size Reranking for Production

Once relevance has settled the candidate count and the model, measure query-candidate pairs per second and tail latency on the hardware you plan to deploy, using representative document lengths and concurrency.

The table shows CPU throughput for the four [FastEmbed cross-encoders](https://qdrant.tech/documentation/fastembed/fastembed-rerankers/), listed by their full model IDs and measured in one process on an Apple M5 Pro with 15 threads, on FastEmbed 0.8.x. A different version can move these rates, so a good practice to reproduce them is to pin the minor version (`fastembed>=0.8,<0.9`), or directly re-time your own candidates on the version you plan to serve. The last column converts that rate to whole queries at 100 candidates each.

| Model | Size | Docs per Second | Queries per Second |
| --- | --- | --- | --- |
| `Xenova/ms-marco-MiniLM-L-6-v2` | 0.08 GB | 64 to 212 | 0.6 to 2.1 |
| `Xenova/ms-marco-MiniLM-L-12-v2` | 0.12 GB | 34 to 117 | 0.3 to 1.2 |
| `BAAI/bge-reranker-base` | 1.04 GB | 16 to 45 | 0.2 to 0.5 |
| `jinaai/jina-reranker-v2-base-multilingual` | 1.11 GB | under 2 | under 0.02 |

Document length explains each range. DBPedia-entity has short entity abstracts, while SciFact has full paper abstracts.

Weigh those rates against the held-out gain. At 100 candidates, one CPU process spends between half a second and five seconds per query with the three smaller models, where the second prefetch behind [tuned fusion](https://qdrant.tech/documentation/search-tuning/how-to-tune-hybrid-search/) added 0.6 to 1.5 ms in the same setup. The 10-candidate test itself stays fast even on CPU, at 47 to 156 ms per query with the smallest model, so run it before you plan any serving work.

Pick the model on fit rather than size. `bge-reranker-base` and `jina-reranker-v2` are nearly the same size, and only the second ever beat tuned fusion. Training data and context window separated them.

Some models only reach a usable rate on a GPU. The `jina-reranker-v2` ONNX export runs one CPU thread at a time through an attention kernel, which is why its row reads under 2. On a GPU through PyTorch it ran at 32 to 310 documents per second, and the quality numbers here come from that run. It ships under a CC-BY-NC-4.0 license, so check the terms first.

## Use Other Stages for Different Problems

Match the stage to the symptom you see in your results. Each of these stages adds latency or storage, so before adding one, confirm the gap it would close is real: [measure retrieval quality](https://qdrant.tech/documentation/search-evaluation/retrieval-relevance/) on your own labeled queries, and verify the applicability of the fixes reported here.

| Symptom | Stage |
| --- | --- |
| Relevant candidates ranked below weaker ones | A cross-encoder or a late interaction model as a reranker |
| Results are repetitive or near-duplicates | [Maximal marginal relevance](https://qdrant.tech/documentation/search/search-relevance/#maximal-marginal-relevance-mmr) |
| One document’s chunks fill the first page | [Grouping](https://qdrant.tech/documentation/search/search/#grouping-api) |
| Recency, popularity, or other payload signals should shape the order | [Formula Query](https://qdrant.tech/documentation/search/hybrid-queries/#custom-scoring-with-a-formula-query) |

Maximal marginal relevance trades relevance for diversity, and `nDCG` does not reward the diversity it adds, so measure the direction on your own labels before shipping it.

Grouping fits collections that store each chunk of a document as its own point. `query_points_groups` with `group_by` on the document ID field returns the best chunk per document, so one long document cannot fill the first page. The grouped field needs a [payload index](https://qdrant.tech/documentation/manage-data/indexing/#payload-index); without one on `document_id`, Qdrant Cloud returns a 400.

Formula Query rescores the same candidates with an expression over payload fields, such as recency or popularity, and needs a payload index on each field the formula references.

Test a [late interaction model](https://qdrant.tech/documentation/fastembed/fastembed-colbert/) when a cross-encoder is too slow. Document vectors are built at ingest, so only the query goes through the model per request, and the rescoring runs inside Qdrant in the same multi-stage query. Storage grows to a vector per token. [Multivectors and Late Interaction](https://qdrant.tech/documentation/tutorials-search-engineering/using-multivector-representations/) walks the full setup.

## What to Tune Next

After a win, the work moves to throughput, where the candidate count you can serve decides how much of the gain survives. After a loss, the gap is still there and the candidates are what to change, so revisit retrieval and [candidate depth](https://qdrant.tech/documentation/search-tuning/candidate-depth/) before adding another ranking stage.

Next, if memory is the constraint, [measure what memory placement and rescoring add to query latency](https://qdrant.tech/documentation/search-tuning/when-your-collection-outgrows-ram/).

[Tune Your Retrieval Pipeline](https://qdrant.tech/documentation/search-tuning/) · Part 5 of 6

[PreviousHow to Tune Hybrid Search in Qdrant](https://qdrant.tech/documentation/search-tuning/how-to-tune-hybrid-search/)
[NextWhen Your Collection Outgrows RAM](https://qdrant.tech/documentation/search-tuning/when-your-collection-outgrows-ram/)
