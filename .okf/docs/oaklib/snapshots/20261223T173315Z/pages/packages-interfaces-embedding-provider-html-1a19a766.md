<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/embedding-provider.html -->

# Embedding Provider Interface[](#embedding-provider-interface "Link to this heading")

Provides vector embeddings for ontology entities, as numpy matrices or pandas
DataFrames, together with operations derived from them: pairwise and all-by-all
similarity, nearest-neighbour search, and set-wise (best match average) comparison.

Implementations:

* [Ontology Lookup Service (OLS) Adapter](../implementations/ols.html#ols-implementation) serves precomputed embeddings for several models
  (see `embedding_models()`), cached locally so OLS is only asked once per
  term and model. The cache follows the OAK `--caching` policy (default: refresh
  after 1 month). OLS reports similarity as `(1 + cosine) / 2`; OAK converts this
  back to plain cosine.
* Any adapter that can compute ancestors (e.g. `sqlite`) provides the `closure`
  model, in which each term is a multi-hot vector of its reflexive ancestors. This
  puts classic ontology-based similarity on the same footing as learned embeddings;
  e.g. Jaccard over closure vectors is identical to ancestor-set Jaccard.
  Adapters that can compute information content also provide `closure_ic`, where
  each ancestor is weighted by its IC; weighted Jaccard over these vectors is simGIC.
  Set `closure_embedding_predicates` (e.g. `[IS_A, PART_OF]`) to follow other
  relations.

```
>>> from oaklib import get_adapter
>>> ols = get_adapter("ols:hp")  
>>> ids, matrix = ols.entity_embeddings(["HP:0001159", "HP:0006101"])  
>>> ols.embedding_similarity("HP:0001159", "HP:0006101", model="text-embedding-3-small_pca512")  
>>> list(ols.nearest_entities_to_text("webbed fingers", limit=5))  

```

See the [Embeddings Examples](../../examples/Embeddings/index.html#embeddings-examples) notebooks for worked examples, and the
`embedding-models`, `embeddings`, `nearest-entities` and `embedding-similarity`
commands for command-line access.

*class* oaklib.interfaces.embedding\_provider\_interface.EmbeddingProviderInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface "Link to this definition")
:   Provides vector embeddings for entities, and operations over them.

    The core method is [`entity_embeddings()`](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.entity_embeddings "oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.entity_embeddings"), which returns a numpy matrix with one
    row per entity. Similarity, nearest-neighbour search and set-wise (best match)
    comparison are derived from it, so a backend only needs to supply vectors;
    backends that can do more natively (e.g. server-side vector search) override
    the relevant methods.

    Each backend offers one or more named *models* (see [`embedding_models()`](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.embedding_models "oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.embedding_models")).
    Vectors from different models are not comparable.

    Any adapter that also implements `OboGraphInterface` additionally supports
    the `closure` pseudo-model, in which each term is a multi-hot vector of its
    reflexive ancestors. Adapters that can also compute information content support
    `closure_ic`, in which each ancestor is weighted by its IC; weighted Jaccard over
    these vectors is the simGIC measure. Set `closure_embedding_predicates` to
    traverse other relations, e.g. `[IS_A, PART_OF]`. This makes classic
    ontology-based similarity directly comparable with learned embeddings:

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter("tests/input/go-nucleus.db")
    >>> ids, m = adapter.entity_embeddings(["GO:0005634", "GO:0005635"], model="closure")
    >>> m.shape[0]
    2
    >>> round(adapter.embedding_similarity("GO:0005634", "GO:0005634", model="closure"), 3)
    1.0

    ```

    With `closure_ic`, similarity defaults to weighted Jaccard, i.e. simGIC:

    ```
    >>> s = adapter.embedding_similarity("GO:0005634", "GO:0005773", model="closure_ic")
    >>> 0 < s < 1
    True

    ```

    default\_embedding\_model *= None*[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.default_embedding_model "Link to this definition")
    :   Model used when none is specified.

    closure\_embedding\_predicates *= None*[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.closure_embedding_predicates "Link to this definition")
    :   Predicates traversed by the `closure` model; None means is\_a only.

    embedding\_models() → List[str][[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.embedding_models)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.embedding_models "Link to this definition")
    :   Names of the models this adapter can provide embeddings for.

        Returns:
        :   list of model names

    entity\_embeddings(*curies: Iterable[str]*, *model: str | None = None*) → Tuple[List[str], ndarray][[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.entity_embeddings)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.entity_embeddings "Link to this definition")
    :   Embed a collection of entities as a matrix.

        Entities for which no vector is available are dropped; the returned list
        gives the entity for each row, in input order.

        Parameters:
        :   * **curies** – entities to embed
            * **model** – model name; defaults to the adapter’s default model

        Returns:
        :   tuple of (curies, matrix with one row per curie)

    entity\_embedding(*curie: str*, *model: str | None = None*) → ndarray | None[[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.entity_embedding)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.entity_embedding "Link to this definition")
    :   Embed a single entity.

        Note that for the `closure` model the vector dimensions depend on the set of
        entities embedded together, so use [`entity_embeddings()`](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.entity_embeddings "oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.entity_embeddings") to compare.

        Parameters:
        :   * **curie** – entity to embed
            * **model** – model name

        Returns:
        :   vector, or None if the entity has no embedding

    embeddings\_dataframe(*curies: Iterable[str]*, *model: str | None = None*) → DataFrame[[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.embeddings_dataframe)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.embeddings_dataframe "Link to this definition")
    :   Embed a collection of entities as a DataFrame indexed by entity.

        Parameters:
        :   * **curies** – entities to embed
            * **model** – model name

        Returns:
        :   DataFrame with one row per entity and one column per dimension

    text\_embedding(*text: str*, *model: str | None = None*) → ndarray[[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.text_embedding)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.text_embedding "Link to this definition")
    :   Embed arbitrary text, using the same space as the entity embeddings.

        Parameters:
        :   * **text** – text to embed
            * **model** – model name

        Returns:
        :   vector

    embedding\_similarity\_matrix(*subjects: Iterable[str]*, *objects: Iterable[str] | None = None*, *model: str | None = None*, *metric: str | None = None*) → DataFrame[[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.embedding_similarity_matrix)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.embedding_similarity_matrix "Link to this definition")
    :   All-by-all similarity between two sets of entities.

        Entities without embeddings are omitted from the result.

        Parameters:
        :   * **subjects** – row entities
            * **objects** – column entities; defaults to subjects
            * **model** – model name
            * **metric** – `cosine`, `jaccard` or `weighted_jaccard`; defaults to
              `weighted_jaccard` for `closure_ic` and `cosine` otherwise

        Returns:
        :   DataFrame indexed by subject, with a column per object

    embedding\_similarity(*subject: str*, *object: str*, *model: str | None = None*, *metric: str | None = None*) → float | None[[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.embedding_similarity)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.embedding_similarity "Link to this definition")
    :   Similarity between a pair of entities.

        Parameters:
        :   * **subject** – first entity
            * **object** – second entity
            * **model** – model name
            * **metric** – `cosine`, `jaccard` or `weighted_jaccard`; defaults to
              `weighted_jaccard` for `closure_ic` and `cosine` otherwise

        Returns:
        :   similarity score, or None if either entity has no embedding

    embedding\_pairwise\_similarity(*subject: str*, *object: str*, *model: str | None = None*) → TermPairwiseSimilarity | None[[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.embedding_pairwise_similarity)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.embedding_pairwise_similarity "Link to this definition")
    :   Pairwise similarity as a `TermPairwiseSimilarity` object.

        Only the `cosine_similarity` slot is populated. This allows embedding-based
        scores to be used anywhere semantic similarity results are expected.

        Parameters:
        :   * **subject** – first entity
            * **object** – second entity
            * **model** – model name

        Returns:
        :   similarity object, or None if either entity has no embedding

    embedding\_termset\_similarity(*subjects: List[str]*, *objects: List[str]*, *model: str | None = None*, *labels: bool = False*, *metric: str | None = None*) → TermSetPairwiseSimilarity[[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.embedding_termset_similarity)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.embedding_termset_similarity "Link to this definition")
    :   Compare two sets of entities using best-match average over vector similarity.

        This is the embedding analog of
        `SemanticSimilarityInterface.termset_pairwise_similarity()`; the score of
        each best match is the vector similarity under `metric`.

        Parameters:
        :   * **subjects** – first set of entities (e.g. a patient’s phenotypes)
            * **objects** – second set of entities (e.g. a disease’s phenotypes)
            * **model** – model name
            * **labels** – if True, populate labels
            * **metric** – `cosine`, `jaccard` or `weighted_jaccard`; defaults to
              `weighted_jaccard` for `closure_ic` and `cosine` otherwise

        Returns:
        :   set-wise similarity, with `average_score` as the best-match average

    nearest\_entities(*curie: str*, *limit: int = 10*, *model: str | None = None*, *candidates: Iterable[str] | None = None*) → Iterator[Tuple[str, float]][[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.nearest_entities)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.nearest_entities "Link to this definition")
    :   Find the entities whose embeddings are most similar to that of a given entity.

        The default implementation is a brute-force comparison against `candidates`
        (by default, all entities in the adapter). Backends with a vector index
        override this.

        Parameters:
        :   * **curie** – query entity
            * **limit** – maximum number of results
            * **model** – model name
            * **candidates** – entities to search over

        Returns:
        :   iterator of (entity, score) tuples, best first (excluding the query entity)

    nearest\_entities\_to\_vector(*vector: ndarray*, *limit: int = 10*, *model: str | None = None*, *candidates: Iterable[str] | None = None*) → Iterator[Tuple[str, float]][[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.nearest_entities_to_vector)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.nearest_entities_to_vector "Link to this definition")
    :   Find the entities whose embeddings are most similar to a given vector.

        Parameters:
        :   * **vector** – query vector, in the space of `model`
            * **limit** – maximum number of results
            * **model** – model name
            * **candidates** – entities to search over

        Returns:
        :   iterator of (entity, score) tuples, best first

    nearest\_entities\_to\_text(*text: str*, *limit: int = 10*, *model: str | None = None*, *candidates: Iterable[str] | None = None*) → Iterator[Tuple[str, float]][[source]](../../_modules/oaklib/interfaces/embedding_provider_interface.html#EmbeddingProviderInterface.nearest_entities_to_text)[](#oaklib.interfaces.embedding_provider_interface.EmbeddingProviderInterface.nearest_entities_to_text "Link to this definition")
    :   Find the entities whose embeddings are most similar to an embedding of some text.

        Parameters:
        :   * **text** – query text
            * **limit** – maximum number of results
            * **model** – model name
            * **candidates** – entities to search over

        Returns:
        :   iterator of (entity, score) tuples, best first
