<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/gilda.html -->

# Gilda Adapter[](#gilda-adapter "Link to this heading")

## Command Line Examples[](#command-line-examples "Link to this heading")

Use the `gilda` selector:

```
$ runoak -i gilda: COMMAND [COMMAND-ARGUMENTS-AND-OPTIONS]

```

Currently ontology sub-selectors are not supported

### Annotation[](#annotation "Link to this heading")

```
$ runoak -i gilda: annotate -W "cell cortex"

```

## Code[](#code "Link to this heading")

*class* oaklib.implementations.gilda.GildaImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *grounder: Optional[gilda.Grounder] = None*)[[source]](../../_modules/oaklib/implementations/gilda.html#GildaImplementation)[](#oaklib.implementations.gilda.GildaImplementation "Link to this definition")
:   Perform named entity normalization on text strings with Gilda [[gyori2021]](#gyori2021).

    [[gyori2021](#id1)]

    Benjamin M Gyori, Charles Tapley Hoyt, Albert Steppi (2021)
    [Gilda: biomedical entity text normalization with machine-learned
    disambiguation as a service](https://doi.org/10.1093/bioadv/vbac034),
    *Bioinformatics Advances*, Volume 2, Issue 1, 2022, vbac034,
