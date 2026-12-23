<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/sparql.html -->

# Sparql Adapter[](#sparql-adapter "Link to this heading")

This is an abstract base class for any SPARQL adapter, whether they are remote or local.

Currently there are two main implementations:

* [Ontobee Adapter](ontobee.html#ontobee-implementation)
* [Ubergraph Adapter](ubergraph.html#ubergraph-implementation)

## Code[](#code "Link to this heading")

*class* oaklib.implementations.sparql.sparql\_implementation.SparqlImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *\_association\_index: ~oaklib.utilities.associations.association\_index.AssociationIndex = None*, *normalizers: ~typing.List[~oaklib.interfaces.association\_provider\_interface.EntityNormalizer] = <factory>*, *sparql\_wrapper: <module 'SPARQLWrapper' from '/home/runner/work/ontology-access-kit/ontology-access-kit/.venv/lib/python3.14/site-packages/SPARQLWrapper/\_\_init\_\_.py'> = None*, *graph: ~rdflib.graph.Graph = None*, *\_list\_of\_named\_graphs: ~typing.List[str] = None*, *\_subset\_uris: ~typing.Dict[str*, *~typing.List[str]] = None*, *max\_concurrent\_queries: int = 4*)[[source]](../../_modules/oaklib/implementations/sparql/sparql_implementation.html#SparqlImplementation)[](#oaklib.implementations.sparql.sparql_implementation.SparqlImplementation "Link to this definition")
:   Wraps any local or remote sparql endpoint
