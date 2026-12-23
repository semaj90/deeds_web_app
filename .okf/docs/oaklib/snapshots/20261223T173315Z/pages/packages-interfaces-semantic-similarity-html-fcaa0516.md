<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/semantic-similarity.html -->

# Semantic Similarity Interface[](#semantic-similarity-interface "Link to this heading")

*class* oaklib.interfaces.semsim\_interface.SemanticSimilarityInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface "Link to this definition")
:   An interface for calculating similarity measures between pairs of terms or
    collections of terms

    cached\_information\_content\_map*: Dict[str, float]* *= None*[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.cached_information_content_map "Link to this definition")
    :   Mapping from term to information content

    most\_recent\_common\_ancestors(*subject: str*, *object: str*, *predicates: List[str] = None*, *include\_owl\_thing: bool = True*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.most_recent_common_ancestors)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.most_recent_common_ancestors "Link to this definition")
    :   Most recent common ancestors (MRCAs) for a pair of entities

        The MRCAs are the set of Common Ancestors (CAs) that are not themselves proper
        ancestors of another CA

        Parameters:
        :   * **subject**
            * **object**
            * **predicates**
            * **include\_owl\_thing**

        Returns:

    setwise\_most\_recent\_common\_ancestors(*subjects: List[str]*, *predicates: List[str] = None*, *include\_owl\_thing: bool = True*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.setwise_most_recent_common_ancestors)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.setwise_most_recent_common_ancestors "Link to this definition")
    :   Most recent common ancestors (MRCAs) for a set of entities

        The MRCAs are the set of Common Ancestors (CAs) that are not themselves proper
        ancestors of another CA

        Parameters:
        :   * **subjects**
            * **predicates**
            * **include\_owl\_thing**

        Returns:

    multiset\_most\_recent\_common\_ancestors(*subjects: List[str]*, *predicates: List[str] = None*, *asymmetric=True*) → Iterable[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.multiset_most_recent_common_ancestors)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.multiset_most_recent_common_ancestors "Link to this definition")
    :   All pairwise common ancestors for all pairs in a set of terms

        Parameters:
        :   * **subjects**
            * **predicates**
            * **asymmetric**

        Returns:

    common\_ancestors(*subject: str*, *object: str*, *predicates: List[str] = None*, *subject\_ancestors: List[str] = None*, *object\_ancestors: List[str] = None*, *include\_owl\_thing: bool = True*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.common_ancestors)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.common_ancestors "Link to this definition")
    :   Common ancestors of a subject-object pair

        Parameters:
        :   * **subject**
            * **object**
            * **predicates**
            * **subject\_ancestors** – optional pre-generated ancestor list
            * **object\_ancestors** – optional pre-generated ancestor list
            * **include\_owl\_thing**

        Returns:

    load\_information\_content\_scores(*source: str*) → None[[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.load_information_content_scores)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.load_information_content_scores "Link to this definition")
    :   Load term information content values from file

        Parameters:
        :   **source**

        Returns:

    set\_information\_content\_scores(*scores: Iterable[Tuple[str, float]]*) → None[[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.set_information_content_scores)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.set_information_content_scores "Link to this definition")
    :   Load term information content values from file

        Parameters:
        :   **source**

        Returns:

    get\_information\_content(*curie: str*, *predicates: List[str] = None*) → float | None[[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.get_information_content)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.get_information_content "Link to this definition")
    :   Returns the information content of a term.

        IC(t) = -log2(Pr(t))

        Parameters:
        :   * **curie**
            * **predicates**

        Returns:

    information\_content\_method(*object\_closure\_predicates: List[str] = None*, *use\_associations: bool = None*) → InformationContentMethod[[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.information_content_method)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.information_content_method "Link to this definition")
    :   Describes how [`information_content_scores()`](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.information_content_scores "oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.information_content_scores") computes IC with the given options.

        IC scores are only comparable if they were computed using the same method.
        Scores loaded with [`load_information_content_scores()`](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.load_information_content_scores "oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.load_information_content_scores") or
        [`set_information_content_scores()`](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.set_information_content_scores "oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.set_information_content_scores") are assumed to be in log2 bits.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> method = adapter.information_content_method(object_closure_predicates=["rdfs:subClassOf"])
        >>> str(method.scale)
        'log2_bits'
        >>> str(method.corpus)
        'ontology'
        >>> method.closure_predicates
        ['rdfs:subClassOf']

        ```

        Parameters:
        :   * **object\_closure\_predicates** – predicates used to compute term frequencies
            * **use\_associations** – if True, associations are used as the corpus

        Returns:
        :   description of the method

    information\_content\_scores(*curies: Iterable[str] | None = None*, *predicates: List[str] = None*, *object\_closure\_predicates: List[str] = None*, *use\_associations: bool = None*, *term\_to\_entities\_map: Dict[str, List[str]] = None*, *\*\*kwargs*) → Iterator[Tuple[str, float]][[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.information_content_scores)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.information_content_scores "Link to this definition")
    :   Yields entity-score pairs for a given collection of entities.

        The Information Content (IC) score for a term t is determined by:

        > IC(t) = -log2(Pr(t))

        Where the probability Pr(t) is determined by the frequency of that term against
        the whole corpus:

        > Pr(t) = freq(t)/[|items|](#id2)

        Parameters:
        :   * **curies**
            * **predicates**
            * **object\_closure\_predicates**
            * **use\_associations**
            * **term\_to\_entities\_map**
            * **kwargs**

        Returns:

    pairwise\_similarity(*subject: str*, *object: str*, *predicates: List[str] = None*, *subject\_ancestors: List[str] = None*, *object\_ancestors: List[str] = None*, *min\_jaccard\_similarity: float | None = None*, *min\_ancestor\_information\_content: float | None = None*) → TermPairwiseSimilarity | None[[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.pairwise_similarity)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.pairwise_similarity "Link to this definition")
    :   Pairwise similarity between a pair of ontology terms

        Parameters:
        :   * **subject**
            * **object**
            * **predicates**
            * **subject\_ancestors** – optional pre-generated ancestor list
            * **object\_ancestors** – optional pre-generated ancestor list
            * **min\_jaccard\_similarity** – minimum Jaccard similarity for a pair to be considered
            * **min\_ancestor\_information\_content** – minimum IC for a common ancestor to be considered

        Returns:

    all\_by\_all\_pairwise\_similarity(*subjects: Iterable[str]*, *objects: Iterable[str]*, *predicates: List[str] = None*, *min\_jaccard\_similarity: float | None = None*, *min\_ancestor\_information\_content: float | None = None*) → Iterator[TermPairwiseSimilarity][[source]](../../_modules/oaklib/interfaces/semsim_interface.html#SemanticSimilarityInterface.all_by_all_pairwise_similarity)[](#oaklib.interfaces.semsim_interface.SemanticSimilarityInterface.all_by_all_pairwise_similarity "Link to this definition")
    :   Compute similarity for all combinations of terms in subsets vs all terms in objects

        Parameters:
        :   * **subjects**
            * **objects**
            * **predicates**

        Returns:
