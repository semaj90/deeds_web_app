<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/pronto.html -->

# Pronto / OBO Files Adapter[](#pronto-obo-files-adapter "Link to this heading")

## About[](#about "Link to this heading")

## Initialization[](#initialization "Link to this heading")

Pronto will automatically be used for obo format files and obo json files. Currently it will also be
used for RDF/XML files but this is not guaranteed in future.

To ensure use of pronto when specifying a selector, use the `pronto` schema:

```
runoak -i pronto:path/to/file.obo COMMAND [COMMAND-OPTIONS]

```

## Code[](#code "Link to this heading")

*class* oaklib.implementations.pronto.pronto\_implementation.ProntoImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *functional\_writer: ~typing.Any = None*, *\_association\_index: ~oaklib.utilities.associations.association\_index.AssociationIndex = None*, *normalizers: ~typing.List[~oaklib.interfaces.association\_provider\_interface.EntityNormalizer] = <factory>*, *wrapped\_ontology: ~pronto.ontology.Ontology = None*, *\_relationship\_index\_cache: ~typing.Dict[str*, *~typing.List[~typing.Tuple[str*, *str*, *str]]] = None*, *\_alt\_id\_to\_replacement\_map: ~typing.Dict[str*, *~typing.List[str]] = None*)[[source]](../../_modules/oaklib/implementations/pronto/pronto_implementation.html#ProntoImplementation)[](#oaklib.implementations.pronto.pronto_implementation.ProntoImplementation "Link to this definition")
:   An adapter that standardizes access to OBO Format files by wrapping the Pronto library.

    [Pronto](https://github.com/althonos/pronto/) is a high-performance parsing library
    for parsing obo format 1.4 and other formats.

    ### Input Selector[](#input-selector "Link to this heading")

    This adapter uses the `pronto:` [Input Selector](../../glossary.html#term-Input-Selector); e.g.

    * `pronto:path/to/my/file`
    * `pronto:https://example.com/my/file`
    * [``](#id1)prontolib:go`

    ### Examples[](#examples "Link to this heading")

    ```
    >>> from oaklib.implementations import ProntoImplementation
    >>> resource = OntologyResource(slug='go-nucleus.obo', directory='tests/input', local=True)
    >>> adapter = ProntoImplementation(resource)

    ```

    Or use a selector:

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter("pronto:tests/input/go-nucleus.obo")

    ```

    Then you can use any of the methods implemented by pronto

    ```
    >>> rels = adapter.relationships(['GO:0005773'])
    >>> for _s, p, o in rels:
    ...    print(f'  {p} {o} ! {adapter.label(o)}')
    rdfs:subClassOf GO:0043231 ! intracellular membrane-bounded organelle
    BFO:0000050 GO:0005737 ! cytoplasm

    ```

    Warning

    pronto uses the fastobo library for loading ontologies. This follows a strict
    interpretation of obo format, and some ontologies may fail to load.
    In these cases, consider an alternative implementation

    Alternatives:

    * use the [Simple OBO Adapter](simple_obo.html#simple-obo-implementation)
    * convert to an OWL representation using ROBOT
    * convert to a JSON representation using ROBOT and use obograph\_implementation
