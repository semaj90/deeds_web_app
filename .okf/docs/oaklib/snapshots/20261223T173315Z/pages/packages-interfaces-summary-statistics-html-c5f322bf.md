<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/summary-statistics.html -->

# Summary Statistics[](#summary-statistics "Link to this heading")

*class* oaklib.interfaces.summary\_statistics\_interface.SummaryStatisticsInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/summary_statistics_interface.html#SummaryStatisticsInterface)[](#oaklib.interfaces.summary_statistics_interface.SummaryStatisticsInterface "Link to this definition")
:   generates summary statistics

    Uses SummaryStatistics datamodel, see [Datamodels](search.html#datamodels)

    global\_summary\_statistics(*branches: Dict[str, List[str]] = None*, *group\_by: str = None*, *values: List[Any] = None*, *include\_entailed: bool = False*, *prefixes: List[str] = None*) → GroupedStatistics[[source]](../../_modules/oaklib/interfaces/summary_statistics_interface.html#SummaryStatisticsInterface.global_summary_statistics)[](#oaklib.interfaces.summary_statistics_interface.SummaryStatisticsInterface.global_summary_statistics "Link to this definition")
    :   Gets summary statistics for all ontologies treated as a single ontology.

        Parameters:
        :   * **branches** – if provided, only statistics for the given branch roots will be returned
            * **group\_by** – if provided, statistics will be grouped by the values of this property
            * **values** – if provided, only statistics where the group\_by property value matches this will be considered
            * **include\_entailed** – include inference
            * **prefixes** – if provided, only statistics for entities with these prefixes will be considered

        Returns:

    branch\_summary\_statistics(*branch\_name: str = None*, *branch\_roots: List[str] = None*, *property\_values: Dict[str, Any] = None*, *include\_entailed=False*, *parent: GroupedStatistics = None*, *prefixes: List[str] = None*) → UngroupedStatistics[[source]](../../_modules/oaklib/interfaces/summary_statistics_interface.html#SummaryStatisticsInterface.branch_summary_statistics)[](#oaklib.interfaces.summary_statistics_interface.SummaryStatisticsInterface.branch_summary_statistics "Link to this definition")
    :   Gets summary statistics for all ontologies treated as a single ontology.

        Note that different implementations may implement subsets of the full stats datamodel.

        Parameters:
        :   * **branch\_name**
            * **branch\_roots** – if provided, only statistics for the given branch roots will be returned
            * **property\_values** – if provided, only statistics for entities that match these will be considered
            * **include\_entailed** – if True, include statistics for entailed edges
            * **parent** – set if this is a partition of a larger group
            * **prefixes** – if provided, only statistics for entities with these prefixes will be considered

        Returns:

    metadata\_property\_summary\_statistics(*metadata\_property: str*) → Dict[Any, int][[source]](../../_modules/oaklib/interfaces/summary_statistics_interface.html#SummaryStatisticsInterface.metadata_property_summary_statistics)[](#oaklib.interfaces.summary_statistics_interface.SummaryStatisticsInterface.metadata_property_summary_statistics "Link to this definition")
    :   Gets summary statistics for all ontologies wrapped as multiple dictionaries keyed
        by ontology CURIE

        Returns:

    summary\_statistic\_description(*metric: str*) → str[[source]](../../_modules/oaklib/interfaces/summary_statistics_interface.html#SummaryStatisticsInterface.summary_statistic_description)[](#oaklib.interfaces.summary_statistics_interface.SummaryStatisticsInterface.summary_statistic_description "Link to this definition")
    :   Examines the data dictionary to retrieve the definition of a metric

        Any dictionary can be used, but summary\_statistics\_datamodel is favored

        Parameters:
        :   **metric**

        Returns:
