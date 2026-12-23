<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/simple_obo.html -->

# Simple OBO Adapter[](#simple-obo-adapter "Link to this heading")

## About[](#about "Link to this heading")

This is an alternative to [Pronto / OBO Files Adapter](pronto.html#pronto-implementation) for loading OBO Format files

## Initialization[](#initialization "Link to this heading")

To ensure use of simpleobo when specifying a selector, use the `simpleobo` scheme:

```
runoak -i simpleobo:path/to/file.obo COMMAND [COMMAND-OPTIONS]

```

## Code[](#code "Link to this heading")

*class* oaklib.implementations.simpleobo.simple\_obo\_implementation.SimpleOboImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *functional\_writer: ~typing.Any = None*, *obo\_document: ~oaklib.implementations.simpleobo.simple\_obo\_parser.OboDocument = None*, *\_relationship\_index\_cache: ~typing.Dict[str*, *~typing.List[~typing.Tuple[str*, *str*, *str]]] = None*, *\_alt\_id\_to\_replacement\_map: ~typing.Dict[str*, *~typing.List[str]] = None*, *\_uses\_legacy\_properties: bool = None*)[[source]](../../_modules/oaklib/implementations/simpleobo/simple_obo_implementation.html#SimpleOboImplementation)[](#oaklib.implementations.simpleobo.simple_obo_implementation.SimpleOboImplementation "Link to this definition")
:   Simple OBO-file backed implementation

    This implementation is incomplete and is intended primarily as a Patcher implementation

    This can be abandoned when pronto is less strict
