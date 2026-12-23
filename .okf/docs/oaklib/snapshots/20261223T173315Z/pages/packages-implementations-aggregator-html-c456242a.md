<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/aggregator.html -->

# Aggregator Adapter[](#aggregator-adapter "Link to this heading")

## Documentation[](#documentation "Link to this heading")

*class* oaklib.implementations.aggregator.aggregator\_implementation.AggregatorImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *\_association\_index: ~oaklib.utilities.associations.association\_index.AssociationIndex = None*, *normalizers: ~typing.List[~oaklib.interfaces.association\_provider\_interface.EntityNormalizer] = <factory>*, *implementations: ~typing.List[~oaklib.interfaces.basic\_ontology\_interface.BasicOntologyInterface] = None*)[[source]](../../_modules/oaklib/implementations/aggregator/aggregator_implementation.html#AggregatorImplementation)[](#oaklib.implementations.aggregator.aggregator_implementation.AggregatorImplementation "Link to this definition")
:   An OAK adapter that wraps multiple implementations and integrates results together.

    This allows for multiple implementations to be wrapped, with calls to
    the aggregator farming out queries to multiple implementations, and weaving
    the results together.

    Example:

    ```
    >>> from oaklib import get_adapter
    >>> from oaklib.implementations import AggregatorImplementation
    >>> from oaklib.datamodels.search import SearchConfiguration, SearchTermSyntax
    >>> hp = get_adapter("sqlite:obo:hp")
    >>> mp = get_adapter("sqlite:obo:mp")
    >>> cfg = SearchConfiguration(syntax=SearchTermSyntax.REGULAR_EXPRESSION)
    >>> agg = AggregatorImplementation(implementations=[hp, mp])
    >>> for entity in sorted(agg.basic_search("parathyroid", config=cfg)):
    ...     print(entity, agg.label(entity))

    ...
    HP:0000860 Parathyroid hypoplasia
    ...
    MP:0000680 absent parathyroid glands
    ...

    ```

    ### Command Line Usage[](#command-line-usage "Link to this heading")

    Use the `--add` (`-a`) option before the main command to add additional implementations.

    E.g

    ```
    runoak -i db/mp.db -a db/hp.db COMMAND [COMMAND OPTIONS]

    ```
