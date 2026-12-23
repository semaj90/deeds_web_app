<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/basic.html -->

# Basic Ontology Interface[](#basic-ontology-interface "Link to this heading")

*class* oaklib.interfaces.basic\_ontology\_interface.BasicOntologyInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "Link to this definition")
:   Basic lookup operations on ontologies.

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter('tests/input/go-nucleus.db')
    >>> print(adapter.label("GO:0005634"))
    nucleus

    ```

    No Object Model is used - input and payloads are simple scalars, dicts, and lists

    This presents an intentionally highly simplistic, lossy view of an ontology. It
    is intended to fit the “80% of uses” scenario - for more advanced uses, use one of the
    more specialized subclasses.

    For example, BasicOntologyInterface exposes a simple model of synonyms as aliases:

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter('tests/input/go-nucleus.db')
    >>> for alias in sorted(adapter.entity_aliases("GO:0005634")):
    ...     print(alias)
    cell nucleus
    horsetail nucleus
    nucleus

    ```

    This omits metadata about the synonym, such as the predicate, source, and type.
    For this more granular view, the [OboGraph Interface](obograph.html#obograph-interface) can be used.

    Basic concepts:

    * An ontology is a collection of entities
    * Entities are typically classes (terms), but they may be other types
    * An entity MUST BE uniquely identifier by a CURIE
    * Each entity SHOULD have a single name
    * Entities may have hierarchical parents and children
    * Entities may have simple relationships to other terms

      > + A relationship is a simple triple (in OWL terms, these may represent existential relationships)
      > + A CURIE is used for the predicate
    * Entities may have aliases (synonyms)

      > + these MAY be typed (scoped)
    * Entities have simple key-value metadata associated with them, where keys are open-ended

    Out of scope:

    * Many OWL axioms including:

      > + Disjointness
      > + Equivalence (including “logical definitions”)
      > + Property characteristics
    * All OWL expressions

      > + but note that simple SomeValuesFrom expressions are included as relationships
    * Information about specific assignments (“axiom annotations” in OWL terms)

      > + this includes attribution for synonyms, definitions, …
    * A fixed datamodel for metadata, beyond core minimal information

    CURIEs are used as the default means of identifying entities.

    In some cases there may not be a defined CURIE form for an entity, such as an ontology,
    in which case URIs may be used

    strict*: bool* *= False*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.strict "Link to this definition")
    :   Raise exceptions when entities not found in ID-based lookups

    autosave*: bool*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.autosave "Link to this definition")
    :   For adapters that wrap a transactional source (e.g sqlite), this controls
        whether results should be auto-committed after each operation

    exclude\_owl\_top\_and\_bottom*: bool*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.exclude_owl_top_and_bottom "Link to this definition")
    :   Do not include owl:Thing or owl:Nothing

    ontology\_metamodel\_mapper*: OntologyMetadataMapper | None* *= None*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.ontology_metamodel_mapper "Link to this definition")
    :   An optional mapper that overrides metamodel properties

    auto\_relax\_axioms*: bool* *= None*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.auto_relax_axioms "Link to this definition")
    :   If True, relax some OWL axioms as per <https://robot.obolibrary.org/relax>

    cache\_lookups*: bool* *= False*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.cache_lookups "Link to this definition")
    :   If True, the implementation may choose to cache lookup operations

    prefix\_map() → Mapping[str, str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.prefix_map)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.prefix_map "Link to this definition")
    :   Return a dictionary mapping all prefixes known to the resource to their URI expansion.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for prefix, expansion in adapter.prefix_map().items():
        ...     print(prefix, expansion)

        ...
        GO http://purl.obolibrary.org/obo/GO_
        ...

        ```

        By default, this returns a combination of the OBO Foundry prefix map with
        the default OAKlib prefix map (see `oaklib.datamodels.vocabulary.DEFAULT_PREFIX_MAP`).

        Returns:
        :   prefix map

    get\_prefix\_map() → Mapping[str, str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.get_prefix_map)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.get_prefix_map "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by prefix\_map

    *property* converter*: Converter*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.converter "Link to this definition")
    :   Get a converter for this ontology interface’s prefix map.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> converter = adapter.converter
        >>> print(converter.compress("http://purl.obolibrary.org/obo/GO_0005634"))
        GO:0005634

        ```

        Returns:
        :   A converter

    set\_metamodel\_mappings(*mappings: str | Path | List[Mapping]*) → None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.set_metamodel_mappings)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.set_metamodel_mappings "Link to this definition")
    :   Sets the ontology metamodel mapper.

        Parameters:
        :   **mappings** – Mappings for predicates such as rdfs:subClassOf

        Returns:

    curie\_to\_uri(*curie: str*, *strict: bool = False*) → str | None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.curie_to_uri)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.curie_to_uri "Link to this definition")
    :   Expands a CURIE to a URI.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> print(adapter.curie_to_uri("GO:0005634"))
        http://purl.obolibrary.org/obo/GO_0005634

        ```

        Parameters:
        :   * **curie**
            * **strict** – (Default is False) if True, exceptions will be raised if curie cannot be expanded

        Returns:

    uri\_to\_curie(*uri: str*, *strict: bool = True*, *use\_uri\_fallback=False*) → str | None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.uri_to_curie)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.uri_to_curie "Link to this definition")
    :   Contracts a URI to a CURIE.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> print(adapter.uri_to_curie("http://purl.obolibrary.org/obo/GO_0005634"))
        GO:0005634

        ```

        If strict conditions hold, then no URI can map to more than one CURIE
        (i.e one URI base should not start with another).

        Parameters:
        :   * **uri** – URI
            * **strict** – Boolean [default: True]
            * **use\_uri\_fallback** – if cannot be contracted, use the URI as a CURIE proxy [default: True]

        Returns:
        :   contracted URI, or original URI if no contraction possible

    *property* edge\_index*: EdgeIndex*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.edge_index "Link to this definition")
    :   An index of all asserted edges in the ontology.

        Note

        not all adapters populate this index.

        Returns:
        :   index of edges

    *property* entailed\_edge\_index*: EdgeIndex*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.entailed_edge_index "Link to this definition")
    :   An index of all entailed edges in the ontology.

        Note

        not all adapters populate this index.

        Returns:
        :   index of entailed edges

    *property* multilingual*: bool*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.multilingual "Link to this definition")
    :   Returns True if this ontology interface supports multilingual annotations.

        This is by default inferred from the content of the ontology, if more than
        one language tag is present. This is the case for the international version
        of the HPO:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/hp-international-test.db')
        >>> adapter.multilingual
        True

        ```

        If no language tags are present, then this will return False:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> adapter.multilingual
        False

        ```

        Note

        currently this is only implemented for the SQL backend.

        Returns:
        :   True if multilingual

    languages() → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.languages)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.languages "Link to this definition")
    :   Returns a list of languages explicitly supported by this ontology interface.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/hp-international-test.db')
        >>> for lang in sorted(adapter.languages()):
        ...    print(lang)
        cs
        fr
        nl
        tr

        ```

        Returns:
        :   iterator of language tags

    *property* default\_language*: str | None*[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.default_language "Link to this definition")
    :   Returns the default language for this ontology interface.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/hp-international-test.db')
        >>> adapter.default_language
        'en'

        ```

        Note that here “default” has a particular meaning: it means that lexical elements
        are MUST NOT be explicitly tagged with this language, and that it MUST be assumed that
        a blank/empty/null language tag means that the default language is intended.

        Returns:
        :   language tag

    ontologies() → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.ontologies)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.ontologies "Link to this definition")
    :   Yields all known ontology CURIEs.

        Many OntologyInterfaces will wrap a single ontology, others will wrap multiple.
        Even when a single ontology is wrapped, there may be multiple ontologies included as imports.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.owl.ttl')
        >>> list(adapter.ontologies())
        ['go.owl']

        ```

        Note

        The payload for this method may change to return normalized ontology names such as ‘go’

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('bioportal:')
        >>> for ont in sorted(adapter.ontologies()):
        ...     print(ont)

        ...
        GO
        ...
        UBERON
        ...

        ```

        Returns:
        :   iterator

    ontology\_curies() → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.ontology_curies)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.ontology_curies "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by ontologies()

    all\_ontology\_curies() → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.all_ontology_curies)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.all_ontology_curies "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by ontology\_curies

    obsoletes(*include\_merged=True*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.obsoletes)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.obsoletes "Link to this definition")
    :   Yields all known entities that are obsolete.

        ## Example:[](#example "Link to this heading")

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("sqlite:obo:cob")
        >>> for entity in adapter.obsoletes():
        ...     print(entity)

        ...
        COB:0000014

        ```

        In OWL, obsolete entities (aka deprecated entities) are those
        that have an `owl:deprecated` annotation with value “True”

        By default, *merged terms* are included. Merged terms are entities
        that are:

        * 1. obsolete
        * 2. have a replacement term
        * 3. have an “obsolescence reason” that is “merged term”

        In OBO Format, merged terms do not get their own stanza, but
        instead show up as `alt_id` tags on the replacement term.

        To exclude merged terms, set `include_merged=False`:

        ## Example:[](#id2 "Link to this heading")

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("sqlite:obo:cob")
        >>> for entity in adapter.obsoletes(include_merged=False):
        ...     print(entity)

        ...
        COB:0000014

        ```

        param include\_merged:
        :   If True, merged terms will be included

        return:
        :   iterator over CURIEs

    obsoletes\_migration\_relationships(*entities: Iterable[str]*) → Iterable[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.obsoletes_migration_relationships)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.obsoletes_migration_relationships "Link to this definition")
    :   Yields relationships between an obsolete entity and potential replacements.

        ## Example:[](#id3 "Link to this heading")

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("sqlite:obo:cob")
        >>> for rel in adapter.obsoletes_migration_relationships(adapter.obsoletes()):
        ...     print(rel)

        ```

        Obsoletion relationship predicates may be:

        * IAO:0100001 (term replaced by)
        * oboInOwl:consider
        * rdfs:seeAlso

        return:
        :   iterator

    all\_obsolete\_curies() → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.all_obsolete_curies)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.all_obsolete_curies "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by obsoletes()

    dangling(*curies: Iterable[str] | None = None*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.dangling)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.dangling "Link to this definition")
    :   Yields all known entities in provided set that are dangling.

        ## Example:[](#id4 "Link to this heading")

        This example is over an OBO file with one stanza:

        ```
        [Term]
        id: GO:0012505
        name: endomembrane system
        is_a: GO:0110165 ! cellular anatomical entity
        relationship: has_part GO:0005773 ! vacuole

        ```

        The two edges point to entities that do not exist in the file.

        The following code will show these:

        ```
        >>> from oaklib import get_adapter
        >>> # Note: pronto adapter refuses to parse ontology files with dangling
        >>> adapter = get_adapter("simpleobo:tests/input/dangling-node-test.obo")
        >>> for entity in sorted(adapter.dangling()):
        ...     print(entity)
        GO:0005773
        GO:0110165

        ```

        param curies:
        :   CURIEs to check for dangling; if empty will check all

        return:
        :   iterator over CURIEs

    ontology\_versions(*ontology: str*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.ontology_versions)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.ontology_versions "Link to this definition")
    :   Yields all version identifiers for an ontology.

        Warning

        This method is not yet implemented for all OntologyInterface implementations.

        Parameters:
        :   **ontology**

        Returns:
        :   iterator

    ontology\_metadata\_map(*ontology: str*) → Dict[str, List[str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.ontology_metadata_map)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.ontology_metadata_map "Link to this definition")
    :   Property-values metadata map with metadata about an ontology.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for ont in adapter.ontologies():
        ...     m = adapter.ontology_metadata_map(ont)
        ...     m.get('schema:url')
        ['http://purl.obolibrary.org/obo/go.owl']

        ```

        Parameters:
        :   **ontology**

        Returns:

    entities(*filter\_obsoletes=True*, *owl\_type=None*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.entities)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.entities "Link to this definition")
    :   Yields all known entity CURIEs.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for e in adapter.entities():
        ...     print(e)

        ...
        GO:0005634
        ...

        ```

        ```
        >>> from oaklib import get_adapter
        >>> from oaklib.datamodels.vocabulary import OWL_OBJECT_PROPERTY
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for e in adapter.entities(owl_type=OWL_OBJECT_PROPERTY):
        ...     print(e)

        ...
        BFO:0000051
        ...

        ```

        Parameters:
        :   * **filter\_obsoletes** – if True, exclude any obsolete/deprecated element
            * **owl\_type** – CURIE for RDF metaclass for the object, e.g. owl:Class

        Returns:
        :   iterator

    all\_entity\_curies(*\*\*kwargs*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.all_entity_curies)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.all_entity_curies "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by entities

    owl\_types(*entities: Iterable[str]*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.owl_types)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.owl_types "Link to this definition")
    :   Yields all known OWL types for given entities.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for e, t in sorted(adapter.owl_types(['GO:0005634', 'BFO:0000050'])):
        ...     print(e, t)
        BFO:0000050 owl:ObjectProperty
        BFO:0000050 owl:TransitiveProperty
        GO:0005634 owl:Class

        ```

        The OWL type must either be the instantiated type as the RDFS level, e.g.

        * owl:Class
        * owl:ObjectProperty
        * owl:DatatypeProperty
        * owl:AnnotationProperty
        * owl:NamedIndividual

        Or a vocabulary type for a particular kind of construct, e.g

        * oio:SubsetProperty
        * obo:SynonymTypeProperty

        See Section 8.3<https://www.w3.org/TR/owl2-primer/#Entity\_Declarations> of the OWL 2 Primer

        Parameters:
        :   **entities**

        Returns:
        :   iterator

    owl\_type(*entity: str*) → List[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.owl_type)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.owl_type "Link to this definition")
    :   Get the OWL type for a given entity.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> adapter.owl_type('GO:0005634')
        ['owl:Class']

        ```

        Typically each entity will have a single OWL type, but in some cases
        an entity may have multiple OWL types. This is called “punning”,
        see Section 8.3<https://www.w3.org/TR/owl2-primer/#Entity\_Declarations> of
        the OWL primer

        Parameters:
        :   **entity**

        Returns:
        :   CURIE

    defined\_by(*entity: str*) → str | None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.defined_by)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.defined_by "Link to this definition")
    :   Returns the CURIE of the ontology that defines the given entity.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> adapter.defined_by('GO:0005634')
        'GO'

        ```

        Parameters:
        :   **entity**

        Returns:

    defined\_bys(*entities: Iterable[str]*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.defined_bys)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.defined_bys "Link to this definition")
    :   Yields all known isDefinedBys for given entities.

        This is for determining the ontology that defines a given entity, i.e.
        which ontology the entity belongs to.

        Formally, this should be captured by an rdfs:isDefinedBy triple, but
        in practice this may not be explicitly stated. In this case, implementations
        may choose to use heuristic measures, including using the ontology prefix.

        Parameters:
        :   **entities**

        Returns:
        :   iterator

    roots(*predicates: List[str] | None = None*, *ignore\_owl\_thing=True*, *filter\_obsoletes=True*, *annotated\_roots=False*, *id\_prefixes: List[str] | None = None*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.roots)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.roots "Link to this definition")
    :   Yields all entities without a parent.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for e in sorted(adapter.roots()):
        ...     print(e)

        ...
        BFO:0000003
        ...
        OBI:0100026
        ...

        ```

        Note that the concept of a “root” in an ontology can be ambiguous:

        * is the (trivial) owl:Thing included (OWL tautology)?
        * are we asking for the root of the is-a graph, or a subset of predicates?
        * do we include parents in imported/merged other ontologies (e.g. BFO)?
        * do we include obsolete nodes (which are typically singletons)?

        Note also that the release OWL versions of many OBO ontologies may exhibit a certain
        level of messiness with multiple roots.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for e in sorted(adapter.roots(id_prefixes=['GO'])):
        ...     print(e, adapter.label(e))
        GO:0003674 molecular_function
        GO:0005575 cellular_component
        GO:0008150 biological_process

        ```

        This method will yield entities that are not the subject of an edge, considering
        only edges with a given set of predicates, optionally ignoring owl:Thing, and
        optionally constraining to a given set of entity CURIE prefixes

        Parameters:
        :   * **predicates** – predicates to be considered (default: all)
            * **ignore\_owl\_thing** – do not consider artificial/trivial owl:Thing when calculating (default=True)
            * **filter\_obsoletes** – do not include obsolete/deprecated nodes in results (default=True)
            * **annotated\_roots** – use nodes explicitly annotated as root (IAO:0000700)
            * **id\_prefixes** – limit search to specific prefixes

        Returns:

    leafs(*predicates: List[str] | None = None*, *ignore\_owl\_nothing=True*, *filter\_obsoletes=True*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.leafs)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.leafs "Link to this definition")
    :   Yields all nodes that have no children.

        Note that the concept of a “leaf” in an ontology can be ambiguous:

        * is the (trivial) owl:Nothing included (OWL tautology)?
        * are we asking for the leaf of the is-a graph, or the whole graph?
        * do we include obsolete nodes (which are typically singletons)?

        This method will yield entities that are not the object of an edge, considering
        only edges with a given set of predicates, optionally ignoring owl:Nothing, and
        optionally constraining to a given set of entity CURIE prefixes.

        Parameters:
        :   * **predicates** – predicates to be considered (default: all)
            * **ignore\_owl\_nothing** – do not consider artificial/trivial owl:Nothing when calculating (default=True)
            * **filter\_obsoletes** – do not include obsolete/deprecated nodes in results (default=True)

        Returns:

    singletons(*predicates: List[str] | None = None*, *filter\_obsoletes=True*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.singletons)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.singletons "Link to this definition")
    :   Yields entities that have neither parents nor children.

        All singleton nodes, where a singleton has no connections using the specified
        predicate list

        Parameters:
        :   * **predicates**
            * **ignore\_owl\_nothing**
            * **filter\_obsoletes**

        Returns:

    subsets() → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.subsets)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.subsets "Link to this definition")
    :   Yields all subsets (slims) defined in the ontology.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for e in sorted(adapter.subsets()):
        ...     print(e)

        ...
        goslim_drosophila
        goslim_flybase_ribbon
        goslim_generic
        ...

        ```

        All subsets yielded are contracted to their short form.

        Returns:
        :   iterator

    subset\_curies() → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.subset_curies)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.subset_curies "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by subsets()

    all\_subset\_curies() → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.all_subset_curies)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.all_subset_curies "Link to this definition")
    :   Deprecated since version 0.1.36: Replaced by subsets()

    subset\_members(*subset: str*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.subset_members)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.subset_members "Link to this definition")
    :   Yields all entities belonging to the specified subset.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for e in sorted(adapter.subset_members('goslim_generic')):
        ...     print(e, adapter.label(e))

        ...
        GO:0005634 nucleus
        GO:0005635 nuclear envelope
        GO:0005737 cytoplasm
        GO:0005773 vacuole
        ...

        ```

        Returns:
        :   iterator

    terms\_subsets(*curies: Iterable[str]*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.terms_subsets)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.terms_subsets "Link to this definition")
    :   Yields entity-subset pairs for the given set of entities.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/go-nucleus.db')
        >>> for e, subset in sorted(adapter.terms_subsets(['GO:0005634', 'GO:0005635'])):
        ...     print(subset, e, adapter.label(e))

        ...
        goslim_yeast GO:0005634 nucleus
        goslim_chembl GO:0005635 nuclear envelope
        goslim_generic GO:0005635 nuclear envelope
        ...

        ```

        Returns:
        :   iterator

    terms\_categories(*curies: Iterable[str]*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.terms_categories)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.terms_categories "Link to this definition")
    :   Yields all categories an entity or entities belongs to.

        Note

        This method is not implemented for all adapters.

        Returns:
        :   iterator

    curies\_by\_subset(*subset: str*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.curies_by_subset)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.curies_by_subset "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by subset\_members(subset)

    label(*curie: str*, *lang: str | None = None*) → str | None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.label)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.label "Link to this definition")
    :   fetches the unique label for a CURIE.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.owl")
        >>> adapter.label("GO:0005634")
        'nucleus'

        ```

        The CURIE may be for a class, individual, property, or ontology.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.owl")
        >>> adapter.label("BFO:0000050")
        'part of'

        ```

        For backends that support internationalization, the lang tag can be used:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/hp-international-test.db')
        >>> adapter.label('HP:0000118', lang='fr')
        'Anomalie phénotypique'

        ```

        If the argument matches the default language, and the literal is not
        explicitly language tagged, it is still returned

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/hp-international-test.db')
        >>> adapter.label('HP:0000118', lang='en')
        'Phenotypic abnormality'

        ```

        Parameters:
        :   * **curie**
            * **lang** – [None] language tag

        Returns:
        :   label

    get\_label\_by\_curie(*curie: str*) → str | None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.get_label_by_curie)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.get_label_by_curie "Link to this definition")
    :   Deprecated since version 0.1.33: Use label(curie)

    labels(*curies: Iterable[str]*, *allow\_none=True*, *lang: str = None*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.labels)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.labels "Link to this definition")
    :   Yields entity-label pairs for a CURIE or CURIEs.

        The CURIE may be for a class, individual, property, or ontology.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.owl")
        >>> list(sorted(adapter.labels(["GO:0005634", "GO:0005635"])))
        [('GO:0005634', 'nucleus'), ('GO:0005635', 'nuclear envelope')]

        ```

        Parameters:
        :   * **curies** – identifiers to be queried
            * **allow\_none** – [True] use None as value if no label found

        Returns:
        :   iterator over tuples of (curie, label)

    multilingual\_labels(*curies: Iterable[str]*, *allow\_none=True*, *langs: List[str] | None = None*) → Iterable[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.multilingual_labels)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.multilingual_labels "Link to this definition")
    :   Yields entity-label-language tuples for a CURIE or CURIEs.

        For example, in the HPO international edition:

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter('tests/input/hp-international-test.db')
        >>> for tuple in sorted(adapter.multilingual_labels(['HP:0000118'], langs=['en', 'nl'])):
        ...     print(tuple)
        ('HP:0000118', 'Fenotypische abnormaliteit', 'nl')
        ('HP:0000118', 'Phenotypic abnormality', None)

        ```

        Note that the english label is not explicitly tagged with a language tag, but is returned
        because it matches the default\_language.

        Parameters:
        :   * **curies** – identifiers to be queried
            * **allow\_none** – [True] use None as value if no label found
            * **langs** – [None] list of languages to be queried (None means all)

        Returns:
        :   iterator over tuples of (curie, label, language)

    get\_labels\_for\_curies(*\*\*kwargs*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.get_labels_for_curies)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.get_labels_for_curies "Link to this definition")
    :   Deprecated since version 0.1.33: Use labels(…)

    set\_label(*curie: str*, *label: str*, *lang: str = None*) → bool[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.set_label)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.set_label "Link to this definition")
    :   Sets the value of a label for a CURIE.

        Parameters:
        :   * **curie**
            * **label**
            * **lang**

        Returns:

    curies\_by\_label(*label: str*) → List[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.curies_by_label)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.curies_by_label "Link to this definition")
    :   Fetches all curies with a given label.

        This SHOULD return maximum one CURIE but there are circumstances where multiple CURIEs
        may share a label

        Parameters:
        :   **label**

        Returns:

    get\_curies\_by\_label(*label: str*) → List[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.get_curies_by_label)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.get_curies_by_label "Link to this definition")
    :   Deprecated since version 0.1.33: Use curies\_by\_label(label)

    comments(*curies: Iterable[str]*, *allow\_none=True*, *lang: str = None*) → Iterable[Tuple[str, str | None]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.comments)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.comments "Link to this definition")
    :   Yields entity-comment pairs for a CURIE or CURIEs.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.db")
        >>> for curie, comment in sorted(adapter.comments(["GO:0016772", "GO:0005634"], allow_none=False)):
        ...     print(f"{curie} {comment[0:31]}[snip]")
        GO:0016772 Note that this term encompasses[snip]

        ```

        Note in the above query, no tuples for “<GO:0005634>” were yielded - this is because
        the test ontology has no comments for this CURIE, and `allow_none=False`.

        If `allow_none=True`, then a tuple with a None value in the second position will be yielded.

        The CURIE may be for a class, individual, property, or ontology

        Parameters:
        :   * **curies**
            * **allow\_none** – [True] if False, only yield entities with comments
            * **lang** – [None] language tag

        Returns:
        :   iterator

    relationships(*subjects: Iterable[str] = None*, *predicates: Iterable[str] = None*, *objects: Iterable[str] = None*, *include\_tbox: bool = True*, *include\_abox: bool = True*, *include\_entailed: bool = False*, *exclude\_blank: bool = True*, *invert: bool = False*) → Iterator[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.relationships)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.relationships "Link to this definition")
    :   Yields all relationships matching query constraints.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.db")
        >>> for s, p, o in sorted(adapter.relationships(subjects=["GO:0005634"])):
        ...     print(f"{p} {o} '{adapter.label(o)}'")
        RO:0002160 NCBITaxon:2759 'Eukaryota'
        rdfs:subClassOf GO:0043231 'intracellular membrane-bounded organelle'

        ```

        Parameters:
        :   * **subjects** – constrain search to these subjects (i.e outgoing edges)
            * **predicates** – constrain search to these predicates
            * **objects** – constrain search to these objects (i.e incoming edges)
            * **include\_tbox** – if true, include class-class relationships (default True)
            * **include\_abox** – if true, include instance-instance/class relationships (default True)
            * **include\_entailed**
            * **exclude\_blank** – do not include blank nodes/anonymous expressions

        Returns:

    relationships\_metadata(*relationships: Iterable[Tuple[str, str, str]]*, *\*\*kwargs*) → Iterator[Tuple[Tuple[str, str, str], List[Tuple[str, Any]]]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.relationships_metadata)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.relationships_metadata "Link to this definition")
    :   given collection of relationships, yield relationships with metadata attached.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("sqlite:obo:mondo")
        >>> rels = list(adapter.relationships(["MONDO:0009831"]))
        >>> for rel, metadatas in adapter.relationships_metadata(rels):
        ...     for p, v in metadatas:
        ...         print(rel, p, v)

        ...
        ('MONDO:0009831', 'rdfs:subClassOf', 'MONDO:0002516') oio:source NCIT:C9005
        ...

        ```

        Parameters:
        :   * **relationships** – collection of subject-predicate-object tuples
            * **kwargs**

        Returns:
        :   yields relationships with property-value metadata

    hierarchical\_parents(*curie: str*, *isa\_only: bool = False*) → List[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.hierarchical_parents)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.hierarchical_parents "Link to this definition")
    :   Returns all hierarchical parents.

        The definition of hierarchical parent depends on the provider. For example, in OLS,
        this will return part-of parents for GO, as well as is-a

        This only returns Named Entities; i.e. if an RDF source is wrapped, this will NOT return blank nodes

        To get all relationships, see outgoing\_relationships

        A fresh map is created each invocation

        Parameters:
        :   * **curie**
            * **isa\_only** – restrict hierarchical parents to isa only

        Returns:

    outgoing\_relationship\_map(*curie: str*) → Dict[str, List[str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.outgoing_relationship_map)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.outgoing_relationship_map "Link to this definition")
    :   Returns a predicate-objects map with outgoing relationships for a node.

        The return relationship map is keyed by relationship type, where the values
        are the ‘parents’ or fillers

        OWL formulation:

        > * is\_a: {P : SubClassOf(C P), class(P)}
        > * R: {P : SubClassOf(C ObjectSomeValuesFrom( RP), class(P), property(P)}

        Parameters:
        :   **curie** – the ‘child’ term

        Returns:

    outgoing\_relationships(*curie: str*, *predicates: List[str] | None = None*) → Iterator[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.outgoing_relationships)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.outgoing_relationships "Link to this definition")
    :   Yields relationships where the input curie in the subject.

        Parameters:
        :   * **curie**
            * **predicates** – if None, do not filter

        Returns:

    incoming\_relationship\_map(*curie: str*) → Dict[str, List[str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.incoming_relationship_map)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.incoming_relationship_map "Link to this definition")
    :   Returns a predicate-subjects map with incoming relationships for a node.

        See :ref:outgoing\_relationship\_map:

        Parameters:
        :   **curie**

        Returns:

    incoming\_relationships(*curie: str*, *predicates: List[str] | None = None*) → Iterator[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.incoming_relationships)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.incoming_relationships "Link to this definition")
    :   Returns relationships where curie in the object

        Parameters:
        :   * **curie**
            * **predicates** – if None, do not filter

        Returns:

    all\_relationships() → Iterable[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.all_relationships)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.all_relationships "Link to this definition")
    :   Yields all known relationships.

        Returns:

        Deprecated since version 0.1.33: Use relationships()

    definition(*curie: str*, *lang: str | None = None*) → str | None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.definition)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.definition "Link to this definition")
    :   Lookup the text definition of an entity.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.db")
        >>> for curie, defn, meta in adapter.definitions(["GO:0005634", "GO:0005737"], include_metadata=True):
        ...     print(f"{curie} {defn[0:30]}[snip] [{meta}]")
        GO:0005634 A membrane-bounded organelle o[snip] [{'oio:hasDbXref': ['GOC:go_curators']}]
        GO:0005737 All of the contents of a cell [snip] [{'oio:hasDbXref': ['ISBN:0198547684']}]

        ```

        Parameters:
        :   * **curie** – entity identifier to be looked up
            * **lang** – language tag

        Returns:

    definitions(*curies: Iterable[str]*, *include\_metadata=False*, *include\_missing=False*, *lang: str | None = None*) → Iterator[Tuple[str, str, Dict[str, List[str]]]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.definitions)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.definitions "Link to this definition")
    :   Lookup the text definition plus metadata for a list of entities.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.db")
        >>> for curie, defn, meta in adapter.definitions(["GO:0005634", "GO:0005737"], include_metadata=True):
        ...     print(f"{curie} {defn[0:30]}[snip] [{meta}]")
        GO:0005634 A membrane-bounded organelle o[snip] [{'oio:hasDbXref': ['GOC:go_curators']}]
        GO:0005737 All of the contents of a cell [snip] [{'oio:hasDbXref': ['ISBN:0198547684']}]

        ```

        Parameters:
        :   * **curies** – iterable collection of entity identifiers to be looked up
            * **include\_metadata** – if true, include metadata
            * **include\_missing** – if true, include curies with no definition
            * **lang** – language tag

        Returns:
        :   iterator over (id, definition, metadata) tuples

    get\_definition\_by\_curie(*curie: str*) → str | None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.get_definition_by_curie)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.get_definition_by_curie "Link to this definition")
    :   Deprecated since version 0.1.33: Use definition()

    simple\_mappings\_by\_curie(*curie: str*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.simple_mappings_by_curie)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.simple_mappings_by_curie "Link to this definition")
    :   Yields mappings for a given subject.

        Here, each mapping is represented as a simple tuple (predicate, object)

        Note

        For a more sophisticated mapping interface, see MappingProviderInterface

        Parameters:
        :   **curie** – entity identifier to be looked up

        Returns:
        :   iterator over predicate-object tuples

    simple\_mappings(*curies: Iterable[str]*) → Iterable[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.simple_mappings)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.simple_mappings "Link to this definition")
    :   Yields simple mappings for a collection of subjects

        Parameters:
        :   **curies** – iterable collection of entity identifiers to be looked up

        Returns:
        :   iterable subject-predicate-object tuples

    entity\_aliases(*curie: str*) → List[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.entity_aliases)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.entity_aliases "Link to this definition")
    :   All aliases/synonyms for a given CURIE

        This lumps together all synonym categories (scopes)

        Parameters:
        :   **curie**

        Returns:

    aliases\_by\_curie(*curie: str*) → List[str][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.aliases_by_curie)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.aliases_by_curie "Link to this definition")
    :   Deprecated since version 0.1.33: Use entity\_aliases(curie)

    entity\_alias\_map(*curie: str*) → Dict[str, List[str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.entity_alias_map)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.entity_alias_map "Link to this definition")
    :   Returns aliases keyed by alias type (scope in OBO terms)

        * The alias map MUST include rdfs:label annotations
        * The alias map MAY include other properties the implementation deems to serve an alias role

        Parameters:
        :   **curie**

        Returns:

    alias\_map\_by\_curie(*curie: str*) → Dict[str, List[str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.alias_map_by_curie)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.alias_map_by_curie "Link to this definition")
    :   Deprecated since version 0.1.33: Replaced by alias\_map(curie)

    entity\_metadata\_map(*curie: str*) → Dict[str, List[str]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.entity_metadata_map)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.entity_metadata_map "Link to this definition")
    :   Lookup basic metadata for a given entity.

        Returns a dictionary keyed by property predicate, with a list of zero or more values,
        where each key corresponds to any of a set of open-ended metadata predicates

        This is a simplified version of the metadata model in many ontologies

        Parameters:
        :   **curie**

        Returns:

    entities\_metadata\_statements(*curies: Iterable[str]*, *predicates: List[str] | None = None*, *include\_nested\_metadata=False*, *\*\*kwargs*) → Iterator[Tuple[str, str, Any, str, Dict[str, List[str]] | None] | Tuple[str, str, str, None, Dict[str, List[str]] | None]][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.entities_metadata_statements)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.entities_metadata_statements "Link to this definition")
    :   Retrieve metadata statements (entity annotations) for a collection of entities.

        Parameters:
        :   **curies**

        Returns:

    add\_missing\_property\_values(*curie: str*, *metadata\_map: Dict[str, List[str]]*) → None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.add_missing_property_values)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.add_missing_property_values "Link to this definition")
    :   Add missing property values to a metadata map.

        This is a convenience method for implementations that do not have a complete metadata map.

        Parameters:
        :   * **curie**
            * **metadata\_map**

        Returns:

    create\_entity(*curie: str*, *label: str = None*, *relationships: Dict[str, List[str]] = None*, *replace=False*, *\*\*kwargs*) → str[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.create_entity)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.create_entity "Link to this definition")
    :   Creates and stores an entity.

        Parameters:
        :   * **curie**
            * **label**
            * **relationships**
            * **replace**
            * **kwargs**

        Returns:

    delete\_entity(*curie: str*, *label: str = None*, *\*\*kwargs*) → str[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.delete_entity)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.delete_entity "Link to this definition")
    :   Deletes an entity.

        Parameters:
        :   * **curie**
            * **kwargs**

        Returns:

    query(*query: str*, *syntax: str = None*, *prefixes: List[str] = None*, *\*\*kwargs*) → Iterator[Any][[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.query)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.query "Link to this definition")
    :   Executes a query.

        The behavior of this operation is entirely adapter-dependent, and is
        thus not portable.

        The intention is for SQL backends to support SQL queries, and for
        SPARQL backends to support SPARQL queries.

        Parameters:
        :   * **query**
            * **syntax**
            * **kwargs**

        Returns:
        :   an iterator over the results, which can be arbitrary objects

    save()[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.save)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.save "Link to this definition")
    :   Saves current state.

        Returns:

    clone(*resource: Any*) → None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.clone)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.clone "Link to this definition")
    :   Clones the ontology interface to a new resource.

        Parameters:
        :   **resource**

        Returns:

    precompute\_lookups() → None[[source]](../../_modules/oaklib/interfaces/basic_ontology_interface.html#BasicOntologyInterface.precompute_lookups)[](#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface.precompute_lookups "Link to this definition")
    :   Precompute all main lookup operations.

        An implementation may choose to use this to do lookups in advance. This may be
        faster for some operations that involve repeatedly visiting the same entity.
        :return:
