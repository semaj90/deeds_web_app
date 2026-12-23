<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/obograph.html -->

# OBO Graph Adapter[](#obo-graph-adapter "Link to this heading")

## About[](#about "Link to this heading")

This is an alternative to [Pronto / OBO Files Adapter](pronto.html#pronto-implementation) for loading OBO Graph JSON files.

## Initialization[](#initialization "Link to this heading")

To ensure use of this implementation when specifying a selector, use the `obograph` scheme:

```
runoak -i obograph:path/to/file.json COMMAND [COMMAND-OPTIONS]

```

## Code[](#code "Link to this heading")

*class* oaklib.implementations.obograph.obograph\_implementation.OboGraphImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *obograph\_document: ~oaklib.datamodels.obograph.GraphDocument = None*, *\_relationship\_index\_cache: ~typing.Dict[str*, *~typing.List[~typing.Tuple[str*, *str*, *str]]] = None*)[[source]](../../_modules/oaklib/implementations/obograph/obograph_implementation.html#OboGraphImplementation)[](#oaklib.implementations.obograph.obograph_implementation.OboGraphImplementation "Link to this definition")
:   OBO Graphs JSON backed implementation.

    This implementation works off of an in-memory GraphDocument object.

    To use:

    ```
    >>> from oaklib import get_adapter
    >>> oi = get_adapter('obograph:tests/input/go-nucleus.json')
    >>> for node_id in oi.entities():
    ...     print(node_id, oi.label(node_id))

    ...
    GO:0043226 organelle
    ...

    ```
