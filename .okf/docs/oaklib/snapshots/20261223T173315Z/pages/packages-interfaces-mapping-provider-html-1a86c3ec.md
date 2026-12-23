<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/mapping-provider.html -->

# Mapping Provider Interface[](#mapping-provider-interface "Link to this heading")

*class* oaklib.interfaces.mapping\_provider\_interface.MappingProviderInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface "Link to this definition")
:   An ontology interface that provides mappings according to the SSSOM data model.

    Example:

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter("sqlite:obo:go")
    >>> for mapping in adapter.sssom_mappings("GO:0016772"):
    ...     print(mapping.subject_id, mapping.predicate_id, mapping.object_id)

    ...
    GO:0016772 EC:2.7.-.-
    ...

    ```

    For more on the SSSOM Data Model, see <https://w3id.org/sssom/>

    Note

    most ontologies only include minimal metadata about mappings at this time, so many fields
    in the sssom mapping datamodel are not populated.

    The core method in this interface is [`sssom_mappings()`](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.sssom_mappings "oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.sssom_mappings").

    Note

    This interface is for serving pre-calculated mappings.
    See sssom\_utils for on-the-fly mapping creation

    ## Data Model[](#data-model "Link to this heading")

    The central datamodel used here is [SSSOM](http://w3id.org/sssom)

    ## Command Line Use[](#command-line-use "Link to this heading")

    ```
    runoak -i bioportal: term-mappings UBERON:0002101  -O sssom -o limb-mappings.sssom.tsv

    ```

    sssom\_mappings(*curies: str | Iterable[str] | None = None*, *source: str | None = None*) → Iterable[Mapping][[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface.sssom_mappings)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.sssom_mappings "Link to this definition")
    :   returns all sssom mappings matching filter conditions.

        To fetch all mappings, simply leave the filter conditions empty:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> for mapping in adapter.sssom_mappings():
        ...     print(mapping.subject_id, mapping.object_id)

        ...
        GO:0016772 EC:2.7.-.-
        ...

        ```

        To get annotations for a particular term or terms, and to constrain the source of the
        mapping, use the curies and source parameters:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> for mapping in adapter.sssom_mappings(["GO:0005886"], source="Wikipedia"):
        ...     print(mapping.subject_id, mapping.object_id)
        GO:0005886 Wikipedia:Cell_membrane

        ```

        Note you can also lookup from the perspective of the mapped entity:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> for mapping in adapter.sssom_mappings(["Wikipedia:Cell_membrane"]):
        ...     print(mapping.subject_id, mapping.object_id)
        GO:0005886 Wikipedia:Cell_membrane

        ```

        Parameters:
        :   * **curies** – [Optional] entity IDs (in ontology or mapped ontology) to filter by
            * **source** – [Optional] only show mappings to source

        Returns:

    sssom\_mappings\_by\_source(*subject\_or\_object\_source: str | None = None*) → Iterable[Mapping][[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface.sssom_mappings_by_source)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.sssom_mappings_by_source "Link to this definition")
    :   All SSSOM mappings in the ontology

        The subject\_id MUST be a CURIE in the ontology

        Parameters:
        :   **object\_source**

        Returns:

    all\_sssom\_mappings(*subject\_or\_object\_source: str | None = None*) → Iterable[Mapping][[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface.all_sssom_mappings)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.all_sssom_mappings "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by sssom\_mappings()

    get\_sssom\_mappings\_by\_curie(*\*args*, *\*\*kwargs*) → Iterable[Mapping][[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface.get_sssom_mappings_by_curie)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.get_sssom_mappings_by_curie "Link to this definition")
    :   All SSSOM mappings about a curie

        MUST yield mappings where EITHER subject OR object equals the CURIE

        Parameters:
        :   **kwargs**

        Returns:

        Deprecated since version 0.1.33: Use sssom\_mappings()

    get\_transitive\_mappings\_by\_curie(*curie: str*) → Iterable[Mapping][[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface.get_transitive_mappings_by_curie)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.get_transitive_mappings_by_curie "Link to this definition")
    :   Parameters:
        :   **curie**

        Returns:

    normalize(*curie: str*, *target\_prefixes: List[str]*, *source\_prefixes: List[str] | None = None*, *strict=False*) → str | None[[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface.normalize)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.normalize "Link to this definition")
    :   Normalize a CURIE to a target prefix.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> adapter.normalize("Wikipedia:Cell_membrane", ["GO"])
        'GO:0005886'

        ```

        Parameters:
        :   * **curie** – the CURIE to normalize
            * **target\_prefixes** – the prefixes to normalize to
            * **source\_prefixes** – the prefixes to normalize from
            * **strict** – if True, raise an error if there is no single mapping to a target prefix

        Returns:
        :   the normalized CURIE

    normalize\_prefix(*curie: str*, *prefixes: Collection[str] | None = None*, *prefix\_alias\_map: Dict[str, str] | None = None*) → str[[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface.normalize_prefix)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.normalize_prefix "Link to this definition")
    :   Normalize a CURIE to a target prefix.

        If a prefix alias map is supplied, this is takes precedence:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> adapter.normalize_prefix("uniprot:P12345", prefix_alias_map={"uniprot": "UniProtKB"})
        'UniProtKB:P12345'

        ```

        If not prefix alias map is supplied, then the prefix is mapped to the preferred
        casing determined by the supplied prefixes:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> adapter.normalize_prefix("go:0000001", prefixes=["GO"])
        'GO:0000001'

        ```

        Parameters:
        :   * **curie** – the CURIE to normalize
            * **prefixes** – the prefixes to normalize to
            * **prefix\_alias\_map** – a map of prefix aliases to prefixes

        Returns:
        :   the normalized CURIE

    create\_normalization\_map(*curies: Iterable[str] | None = None*, *source\_prefixes: Collection[str] | None = None*, *target\_prefixes: Collection[str] | None = None*, *prefix\_alias\_map: Dict[str, str] | None = None*) → Dict[str, str][[source]](../../_modules/oaklib/interfaces/mapping_provider_interface.html#MappingProviderInterface.create_normalization_map)[](#oaklib.interfaces.mapping_provider_interface.MappingProviderInterface.create_normalization_map "Link to this definition")
    :   Create a normalization map for a set of CURIEs.

        This map can then be used to map IDs from one prefix space to another.

        For each curie in curies, find a mapping to a target prefix, and add it to the map.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> nmap = adapter.create_normalization_map(source_prefixes=["GO"], target_prefixes=["Wikipedia"])
        >>> nmap["GO:0005634"]
        'Wikipedia:Cell_nucleus'

        ```

        You can also pass in an explicit prefix alias map:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> nmap = adapter.create_normalization_map(source_prefixes=["GO"], target_prefixes=["WIKIPEDIA"],
        ...     prefix_alias_map={"Wikipedia": "WIKIPEDIA"})
        >>> nmap["GO:0005634"]
        'WIKIPEDIA:Cell_nucleus'

        ```

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> nmap = adapter.create_normalization_map(source_prefixes=["go"], target_prefixes=["WIKIPEDIA"],
        ...     prefix_alias_map={"Wikipedia": "WIKIPEDIA", "GO": "go"})
        >>> nmap["go:0005634"]
        'WIKIPEDIA:Cell_nucleus'

        ```

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> nmap = adapter.create_normalization_map(["go:0005634"], source_prefixes=["go"],
        ...     target_prefixes=["WIKIPEDIA"],
        ...     prefix_alias_map={"Wikipedia": "WIKIPEDIA", "GO": "go"})
        >>> nmap["go:0005634"]
        'WIKIPEDIA:Cell_nucleus'

        ```

        Parameters:
        :   * **curies**
            * **subject\_prefixes**
            * **object\_prefixes**
            * **prefix\_alias\_map** – maps from prefixes used in the adapter to desired prefixes

        Returns:
