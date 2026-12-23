<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/search.html -->

# Search Interface[](#search-interface "Link to this heading")

*class* oaklib.interfaces.search\_interface.SearchInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/search_interface.html#SearchInterface)[](#oaklib.interfaces.search_interface.SearchInterface "Link to this definition")
:   An Ontology Interface that supports text-based search.

    The search interface provides a largely implementation-neutral way to query an ontology. It allows for

    * exact or partial matches
    * matching the beginning of a term
    * regular expression search

    It also allows you to control which metadata elements are searched over (typically labels and aliases)

    Implementations may differ in their behavior. Some implementations may not be able to honor specific requests.
    For example, the SqlDatabaseImplementation implementation may not be able to fulfil regular
    expression queries.

    Some endpoints may return results that are ranked by relevance, others may be arbitrary

    ## Command Line[](#command-line "Link to this heading")

    A good way to explore this interface is via the search subcommand:

    Ubergraph uses relevancy ranking:

    ```
    runoak -i ubergraph:uberon search limb

    ```

    Exact match for a label using sqlite:

    ```
    runoak -i db/cl.db search l=neuron

    ```

    Inexact match for a label or synonym using sqlite:

    ```
    poetry run runoak -i db/cl.db search .~neuron

    ```

    ## Datamodels[](#datamodels "Link to this heading")

    Search uses <https://w3id.org/oak/search> to specify both an input query and search results,
    :   see [Datamodels](#datamodels)

    basic\_search(*search\_term: str*, *config: [SearchConfiguration](../../search-syntax.html#oaklib.datamodels.search.SearchConfiguration "oaklib.datamodels.search.SearchConfiguration") | None = None*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/search_interface.html#SearchInterface.basic_search)[](#oaklib.interfaces.search_interface.SearchInterface.basic_search "Link to this definition")
    :   Search over ontology using the specified search term.

        Searching over aliases (synonyms) as well as labels:

        ```
        >>> from oaklib import get_adapter
        >>> from oaklib.datamodels.search import SearchProperty, SearchConfiguration
        >>> uberon = get_adapter("sqlite:obo:uberon")
        >>> config = SearchConfiguration(properties=[SearchProperty.ALIAS])
        >>> for curie in uberon.basic_search("hand", config=config):
        ...     print(curie, uberon.label(curie))
        UBERON:0002398 manus

        ```

        Searching over mapped identifiers (xrefs):

        ```
        >>> config = SearchConfiguration(properties=[SearchProperty.MAPPED_IDENTIFIER])
        >>> for curie in uberon.basic_search("FMA:9712", config=config):
        ...     print(curie, uberon.label(curie))
        UBERON:0002398 manus

        ```

        Partial search:

        ```
        >>> config = SearchConfiguration(is_partial=True, properties=[SearchProperty.ALIAS])
        >>> for curie in sorted(uberon.basic_search("hand", config=config)):
        ...     print(curie, uberon.label(curie))

        ...
        UBERON:0007723 interphalangeal joint of manual digit 1
        UBERON:0007729 interphalangeal joint of manual digit 2
        ...

        ```

        Parameters:
        :   * **search\_term**
            * **config**

        Returns:

    multiterm\_search(*search\_terms: List[str]*, *config: [SearchConfiguration](../../search-syntax.html#oaklib.datamodels.search.SearchConfiguration "oaklib.datamodels.search.SearchConfiguration") | None = None*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/search_interface.html#SearchInterface.multiterm_search)[](#oaklib.interfaces.search_interface.SearchInterface.multiterm_search "Link to this definition")
    :   As basic\_search, using multiple terms

        Parameters:
        :   * **search\_terms**
            * **config**

        Returns:

*class* oaklib.interfaces.search\_interface.SearchConfiguration(*\*args*, *\_if\_missing: Callable[[JsonObj, str], Tuple[bool, Any]] = None*, *\*\*kwargs*)[[source]](../../_modules/oaklib/datamodels/search.html#SearchConfiguration)[](#oaklib.interfaces.search_interface.SearchConfiguration "Link to this definition")
:   Parameters for altering behavior of search

    Examples:

    ```
    >>> from oaklib.datamodels.search import SearchConfiguration, SearchTermSyntax
    >>> cfg = SearchConfiguration(syntax=SearchTermSyntax.REGULAR_EXPRESSION)

    ```
