<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/obograph.html -->

# OboGraph Interface[](#obograph-interface "Link to this heading")

*class* oaklib.interfaces.obograph\_interface.OboGraphInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface)[](#oaklib.interfaces.obograph_interface.OboGraphInterface "Link to this definition")
:   an interface that provides an Object Oriented view of an ontology, following the OBO Graph Datamodel

    See [OBOGraphs](https://github.com/geneontology/obographs)

    Key datamodel concepts:

    * `obograph.Node` - any named ontology element
    * `obograph.Edge` - any relationship between elements; for example between “finger” and “hand”
    * `obograph.Graph` - a collection of nodes, edges, and other ontology components

    This datamodel conceives of an ontology as a graph

    enable\_transitive\_query\_cache()[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.enable_transitive_query_cache)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.enable_transitive_query_cache "Link to this definition")
    :   Cache transitive queries

    disable\_transitive\_query\_cache()[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.disable_transitive_query_cache)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.disable_transitive_query_cache "Link to this definition")
    :   Do not cache transitive queries (default)

    node(*curie: str*, *strict=False*, *include\_metadata=False*, *expand\_curies=False*) → Node | None[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.node)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.node "Link to this definition")
    :   Look up a node object by CURIE

        Parameters:
        :   * **curie** – identifier of node
            * **strict** – raise exception if node not found
            * **include\_metadata** – include detailed metadata
            * **expand\_curies** – if True expand CURIEs to URIs

        Returns:

    nodes(*expand\_curies=False*) → Iterator[Node][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.nodes)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.nodes "Link to this definition")
    :   Yields all nodes in all graphs

        Parameters:
        :   **expand\_curies** – if True expand CURIEs to URIs

        Returns:

    edges(*expand\_curies=False*) → Iterator[Edge][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.edges)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.edges "Link to this definition")
    :   Yields all edges in all graphs.

        Parameters:
        :   **expand\_curies** – if True expand CURIEs to URIs

        Returns:

    synonym\_map\_for\_curies(*subject: str | Iterable[str]*) → Dict[str, List[SynonymPropertyValue]][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.synonym_map_for_curies)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.synonym_map_for_curies "Link to this definition")
    :   Get a map of SynonymPropertyValue objects keyed by curie

        Parameters:
        :   **subject** – curie or list of curies

        Returns:

    direct\_graph(*curies: str | List[str]*, *\*\*kwargs*) → Graph[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.direct_graph)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.direct_graph "Link to this definition")
    :   Return a graph object that consists of all the nodes specified in the curies list,
        extended with all direct relationships

        Parameters:
        :   **curies**

        Returns:
        :   direct graph

    ancestor\_graph(*start\_curies: str | List[str]*, *predicates: List[str] = None*, *method: GraphTraversalMethod | None = None*, *\*\*kwargs*) → Graph[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.ancestor_graph)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.ancestor_graph "Link to this definition")
    :   Return a graph object that consists of all the nodes specified in the start\_curies list,
        extended with an interactive walk up the graph following all relationships (optionally filtered by the predicate
        list)

        Parameters:
        :   * **start\_curies**
            * **predicates** – if supplied then only follow edges with these predicates

        Returns:
        :   ancestor graph

    descendant\_graph(*start\_curies: str | List[str]*, *predicates: List[str] = None*) → Graph[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.descendant_graph)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.descendant_graph "Link to this definition")
    :   As ancestor graph, but in opposite direction

        Parameters:
        :   * **start\_curies**
            * **predicates** – if supplied then only follow edges with these predicates

        Returns:
        :   ancestor graph

    non\_redundant\_entailed\_relationships(*predicates: List[str] = None*, *\*\*kwargs*) → Iterator[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.non_redundant_entailed_relationships)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.non_redundant_entailed_relationships "Link to this definition")
    :   Yields all relationships that are directly entailed.

        See <https://github.com/INCATools/ontology-access-kit/issues/739>

        Parameters:
        :   **kwargs** – same as relationships

        Returns:

    ancestors(*start\_curies: str | List[str]*, *predicates: List[str] = None*, *reflexive=True*, *method: GraphTraversalMethod | None = None*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.ancestors)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.ancestors "Link to this definition")
    :   Ancestors obtained from a walk starting from start\_curies ending in roots, following only the specified
        predicates.

        Note

        This operation is reflexive: self is included

        Parameters:
        :   * **start\_curies** – curie or curies to start the walk from
            * **predicates** – only traverse over these (traverses over all if this is not set)
            * **reflexive** – include self
            * **method** – HOP or ENTAILMENT

        Returns:
        :   all ancestor CURIEs

    descendants(*start\_curies: str | List[str]*, *predicates: List[str] = None*, *reflexive=True*, *method: GraphTraversalMethod | None = None*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.descendants)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.descendants "Link to this definition")
    :   Descendants obtained from a walk downwards starting from start\_curies
        ending in roots, following only the specified predicates.

        Note

        This operation is reflexive: self is included

        Parameters:
        :   * **start\_curies** – curie or curies to start the walk from
            * **predicates** – only traverse over these (traverses over all if this is not set)
            * **reflexive** – include self
            * **method**

        Returns:
        :   all descendant CURIEs

    descendant\_count(*start\_curies: str | List[str]*, *predicates: List[str] = None*, *reflexive=True*) → int[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.descendant_count)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.descendant_count "Link to this definition")
    :   Count of descendants.

        See [Descendants](../../howtos/use-oak-expression-language.html#descendants) for more details.

        Parameters:
        :   * **start\_curies** – curie or curies to start the walk from
            * **predicates** – only traverse over these (traverses over all if this is not set)
            * **reflexive** – include self

        Returns:
        :   count of distinct CURIEs

    subgraph\_from\_traversal(*start\_curies: str | List[str]*, *predicates: List[str] = None*, *traversal: [TraversalConfiguration](#oaklib.interfaces.obograph_interface.TraversalConfiguration "oaklib.interfaces.obograph_interface.TraversalConfiguration") = None*) → Graph[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.subgraph_from_traversal)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.subgraph_from_traversal "Link to this definition")
    :   Combines ancestors and descendants according to a traversal configuration.

        ```
        >>> from oaklib import get_adapter
        >>> from oaklib.interfaces.obograph_interface import TraversalConfiguration, Distance
        >>> from oaklib.datamodels.vocabulary import IS_A, PART_OF
        >>> # use an adapter to talk to an endpoint (here, sqlite)
        >>> adapter = get_adapter("tests/input/go-nucleus.db")
        >>> # get a subgraph centered around these nodes
        >>> seeds = ["GO:0005634", "GO:0005773"] # nucleus, vacuole
        >>> # walk up the graph to get ancestors, and also get direct children
        >>> traversal = TraversalConfiguration(up_distance=Distance.TRANSITIVE, down_distance=Distance.DIRECT)
        >>> graph = adapter.subgraph_from_traversal(seeds, predicates=[IS_A, PART_OF], traversal=traversal)
        >>> len(graph.nodes)
        22
        >>> len(graph.edges)
        27

        ```

        Parameters:
        :   * **start\_curies**
            * **predicates**
            * **traversal**

        Returns:

    extract\_graph(*entities: List[str]*, *predicates: List[str] = None*, *dangling=True*, *include\_metadata=True*) → Graph[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.extract_graph)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.extract_graph "Link to this definition")
    :   Extract a subgraph from the graph that contains the specified entities and predicates.

        Parameters:
        :   * **entities** – entities to extract
            * **predicates** – predicates to extract
            * **dangling** – if true, include dangling nodes

        Returns:
        :   subgraph

    relationships\_to\_graph(*relationships: Iterable[Tuple[str, str, str]]*) → Graph[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.relationships_to_graph)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.relationships_to_graph "Link to this definition")
    :   Generates an OboGraph from a list of relationships

        Parameters:
        :   **relationships**

        Returns:

    walk\_up\_relationship\_graph(*start\_curies: str | List[str]*, *predicates: List[str] = None*) → Iterable[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.walk_up_relationship_graph)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.walk_up_relationship_graph "Link to this definition")
    :   Walks up the relation graph from a seed set of curies or individual curie, returning the full ancestry graph

        Note: this may be inefficient for remote endpoints, in future a graph walking endpoint will implement this

        Parameters:
        :   * **start\_curies**
            * **predicates**

        Returns:

    paths(*start\_curies: str | List[str]*, *target\_curies: str | List[str]*, *predicates: List[str] = None*, *predicate\_weights: Dict[str, float] = None*, *shortest=True*, *directed=False*) → Iterator[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.paths)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.paths "Link to this definition")
    :   Returns all paths between sources and targets.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.db", implements=OboGraphInterface)
        >>> for path in sorted(list(adapter.paths(["GO:0005634"], ["GO:0005773"]))):
        ...   print(path)
        ('GO:0005634', 'GO:0005773', 'GO:0005634')
        ('GO:0005634', 'GO:0005773', 'GO:0005773')
        ('GO:0005634', 'GO:0005773', 'GO:0043231')

        ```

        Parameters:
        :   * **start\_curies**
            * **start\_curies**
            * **predicates**
            * **predicate\_weights**
            * **shortest**

        Returns:

    logical\_definitions(*subjects: Iterable[str] | None = None*, *predicates: Iterable[str] = None*, *objects: Iterable[str] = None*, *\*\*kwargs*) → Iterable[LogicalDefinitionAxiom][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.logical_definitions)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.logical_definitions "Link to this definition")
    :   Yields all logical definitions for input subjects.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.db", implements=OboGraphInterface)
        >>> for ldef in adapter.logical_definitions(["GO:0009892"]):
        ...     print(f"Genus: {adapter.label(ldef.genusIds[0])}")
        ...     for r in ldef.restrictions:
        ...         print(f"  Differentia: {adapter.label(r.propertyId)} SOME {adapter.label(r.fillerId)}")
        Genus: biological regulation
          Differentia: negatively regulates SOME metabolic process

        ```

        Leaving the subjects parameter as None will yield all logical definitions in the ontology.

        ```
        >>> len(list(adapter.logical_definitions()))
        50

        ```

        Parameters:
        :   * **subjects** – If specified, defined class must be in this set
            * **predicates** – If specified, only yields logical definitions with these predicates
            * **objects** – If specified, only yields logical definitions with genus or filler in this list

        Returns:

    disjoint\_class\_expressions\_axioms(*subjects: Iterable[str] | None = None*, *predicates: Iterable[str] = None*, *group=False*, *\*\*kwargs*) → Iterable[DisjointClassExpressionsAxiom][[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.disjoint_class_expressions_axioms)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.disjoint_class_expressions_axioms "Link to this definition")
    :   Yields all disjoint class expressions.

        Parameters:
        :   * **subjects** – if present, filter to only those that reference these subjects
            * **predicates** – if present, filter to only those that reference these predicates
            * **group** – if True, group into cliques
            * **kwargs**

        Returns:

    add\_metadata(*graph: Graph*) → None[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.add_metadata)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.add_metadata "Link to this definition")
    :   Decorates the graph with meta objects on all nodes
        :param graph:
        :return:

    as\_obograph(*expand\_curies=False*) → Graph[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.as_obograph)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.as_obograph "Link to this definition")
    :   Convert entire resource to an OBO Graph object

        Warning

        some remote resources may choose to throw a NotImplementedError if it is impractical
        to download the entire ontology as a graph

        Parameters:
        :   **expand\_curies**

        Returns:

    load\_graph(*graph: Graph*, *replace: True*) → None[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#OboGraphInterface.load_graph)[](#oaklib.interfaces.obograph_interface.OboGraphInterface.load_graph "Link to this definition")
    :   Loads a graph into the repository

        Parameters:
        :   * **graph**
            * **replace**

        Returns:

*class* oaklib.interfaces.obograph\_interface.TraversalConfiguration(*predicates: ~typing.List[str] = None*, *up\_distance: ~oaklib.interfaces.obograph\_interface.Distance = <factory>*, *down\_distance: ~oaklib.interfaces.obograph\_interface.Distance = <factory>*)[[source]](../../_modules/oaklib/interfaces/obograph_interface.html#TraversalConfiguration)[](#oaklib.interfaces.obograph_interface.TraversalConfiguration "Link to this definition")
:   Specifies how to walk up and down a graph
