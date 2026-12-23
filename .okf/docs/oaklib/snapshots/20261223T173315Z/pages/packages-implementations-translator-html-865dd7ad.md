<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/translator.html -->

# Translator Adapter[](#translator-adapter "Link to this heading")

## About[](#about "Link to this heading")

### Command Line[](#command-line "Link to this heading")

```
runoak -i translator: mappings UniProtKB:P0DPQ9

```

## Code[](#code "Link to this heading")

*class* oaklib.implementations.translator.translator\_implementation.TranslatorImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/implementations/translator/translator_implementation.html#TranslatorImplementation)[](#oaklib.implementations.translator.translator_implementation.TranslatorImplementation "Link to this definition")
:   Wraps Translator SRI endpoints.
