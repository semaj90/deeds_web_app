<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/ubergraph.html -->

# Ubergraph Adapter[](#ubergraph-adapter "Link to this heading")

## About[](#about "Link to this heading")

[Ubergraph](https://github.com/INCATools/ubergraph) is a SPARQL
endpoint serving multiple OBO ontologies, pre-processed with

* relation-graph
* information content scores
* biolink categories

This implementation is a specialization of the sparql interface, tuned for Ubergraph

Note

This is a remote endpoint implementation - as such, throttling is implemented
to limit overuse

## Interfaces Implemented[](#interfaces-implemented "Link to this heading")

This implements most interfaces. It also attempts to implement each in the most performant way, avoiding
iterative queries, attempting instead to batch queries into larger SPARQL query

### Connecting[](#connecting "Link to this heading")

Use `ubergraph:` as a selector.

To restrict queries to a particular ontology, use the ontology ID as a suffix, e.g. `ubergraph:uberon`

### Search[](#search "Link to this heading")

```
runoak -i ubergraph: search hippocampus

```

## Code[](#code "Link to this heading")

*class* oaklib.implementations.ubergraph.ubergraph\_implementation.UbergraphImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *sparql\_wrapper: <module 'SPARQLWrapper' from '/home/runner/work/ontology-access-kit/ontology-access-kit/.venv/lib/python3.14/site-packages/SPARQLWrapper/\_\_init\_\_.py'> = None*, *graph: ~rdflib.graph.Graph = None*, *\_list\_of\_named\_graphs: ~typing.List[str] = None*, *\_subset\_uris: ~typing.Dict[str*, *~typing.List[str]] = None*, *max\_concurrent\_queries: int = 4*, *normalized\_information\_content: bool = False*, *\_ic\_background\_count: int | None = None*)[[source]](../../_modules/oaklib/implementations/ubergraph/ubergraph_implementation.html#UbergraphImplementation)[](#oaklib.implementations.ubergraph.ubergraph_implementation.UbergraphImplementation "Link to this definition")
:   Wraps the Ubergraph sparql endpoint

    See: <https://github.com/INCATools/ubergraph>

    This is a specialization of the more generic [`SparqlImplementation`](sparql.html#oaklib.implementations.sparql.sparql_implementation.SparqlImplementation "oaklib.implementations.sparql.sparql_implementation.SparqlImplementation"), which
    has knowledge of some of the specialized patterns found in Ubergraph

    An UbergraphImplementation can be initialed by:

    ```
    >>> from oaklib.implementations.ubergraph.ubergraph_implementation import UbergraphImplementation
    >>> adapter = UbergraphImplementation()

    ```

    or

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter("ubergraph:")

    ```

    to use a specific ontology or named graph within ubergraph:

    ```
    >>> adapter = get_adapter("ubergraph:cl")

    ```

    Information content scores are returned as log2 bits, consistent with other adapters.
    Set `normalized_information_content` to get Ubergraph’s native 0-100 scores instead.

*class* oaklib.implementations.ubergraph.ubergraph\_implementation.RelationGraphEnum(*\*values*)[[source]](../../_modules/oaklib/implementations/ubergraph/ubergraph_implementation.html#RelationGraphEnum)[](#oaklib.implementations.ubergraph.ubergraph_implementation.RelationGraphEnum "Link to this definition")
:   triples in UG are organized into different graphs
