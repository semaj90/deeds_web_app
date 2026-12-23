<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/relation-graph.html -->

# Relation Graph[](#relation-graph "Link to this heading")

*class* oaklib.interfaces.relation\_graph\_interface.RelationGraphInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/relation_graph_interface.html#RelationGraphInterface)[](#oaklib.interfaces.relation_graph_interface.RelationGraphInterface "Link to this definition")
:   An interface that provides relation graph abstractions.

    Note

    this interface is now largely subsumed into the BasicOntologyInterface

    entailed\_outgoing\_relationships(*curie: str*, *predicates: List[str] = None*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/relation_graph_interface.html#RelationGraphInterface.entailed_outgoing_relationships)[](#oaklib.interfaces.relation_graph_interface.RelationGraphInterface.entailed_outgoing_relationships "Link to this definition")
    :   The return relationship map is keyed by relationship type, where the values
        are the ‘parents’ or fillers

        OWL formulation:

        > * is\_a: {P : SubClassOf(C P), class(P)}
        > * R: {P : SubClassOf(C ObjectSomeValuesFrom( RP), class(P), property(P)}

        Parameters:
        :   * **curie** – the ‘child’ term
            * **predicates**

        Returns:

    entailed\_incoming\_relationships(*curie: str*, *predicates: List[str] = None*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/relation_graph_interface.html#RelationGraphInterface.entailed_incoming_relationships)[](#oaklib.interfaces.relation_graph_interface.RelationGraphInterface.entailed_incoming_relationships "Link to this definition")
    :   The return relationship map is keyed by relationship type, where the values
        are the ‘parents’ or fillers

        OWL formulation:

        > * is\_a: {P : SubClassOf(C P), class(P)}
        > * R: {P : SubClassOf(C ObjectSomeValuesFrom( RP), class(P), property(P)}

        Parameters:
        :   * **curie** – the ‘child’ term
            * **predicates**

        Returns:

    entailed\_relationships\_between(*subject: str*, *object: str*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/relation_graph_interface.html#RelationGraphInterface.entailed_relationships_between)[](#oaklib.interfaces.relation_graph_interface.RelationGraphInterface.entailed_relationships_between "Link to this definition")
    :   Yield the predicates of all valid relationships connecting subject and object, both direct and indirect

        Parameters:
        :   * **subject**
            * **object**

        Returns:
