<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/ols.html -->

# Ontology Lookup Service (OLS) Adapter[](#ontology-lookup-service-ols-adapter "Link to this heading")

Provides access to ontologies provided via the EMBL-EBI [Ontology Lookup Service](https://www.ebi.ac.uk/ols/) (OLS)

Also provides interface to [OxO](https://www.ebi.ac.uk/spot/oxo/) mapping endpoint

This adapter uses [ols-client](https://github.com/cthoyt/ols-client) to connect to
any OLS endpoint.

Warning

very partially implemented!

## Code[](#code "Link to this heading")

*class* oaklib.implementations.ols.ols\_implementation.OlsImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Dict[str*, *str] = <factory>*, *label\_cache: ~typing.Dict[str*, *str | None] = <factory>*, *definition\_cache: ~typing.Dict[str*, *str | None] = <factory>*, *focus\_ontology: str = None*, *use\_embedding\_cache: bool = True*, *embedding\_filter\_obsoletes: bool = True*, *\_embedding\_cache: ~oaklib.utilities.embeddings.embedding\_cache.EmbeddingCache | None = None*, *\_embedding\_model\_info: ~typing.List[~typing.Dict[str*, *~typing.Any]] | None = None*)[[source]](../../_modules/oaklib/implementations/ols/ols_implementation.html#OlsImplementation)[](#oaklib.implementations.ols.ols_implementation.OlsImplementation "Link to this definition")
:   Implementation for the EBI OLS instance.
