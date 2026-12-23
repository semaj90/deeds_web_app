<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/class-enrichment.html -->

# Class Enrichment Calculation Interface[](#class-enrichment-calculation-interface "Link to this heading")

*class* oaklib.interfaces.class\_enrichment\_calculation\_interface.ClassEnrichmentCalculationInterface(*resource: OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *\_association\_index: ~oaklib.utilities.associations.association\_index.AssociationIndex = None*, *normalizers: ~typing.List[~oaklib.interfaces.association\_provider\_interface.EntityNormalizer] = <factory>*)[[source]](../../_modules/oaklib/interfaces/class_enrichment_calculation_interface.html#ClassEnrichmentCalculationInterface)[](#oaklib.interfaces.class_enrichment_calculation_interface.ClassEnrichmentCalculationInterface "Link to this definition")
:   An interface that provides services to test for over representation of class membership in a set of entities.

    This interface is intended to be used to test for over representation of a class in a set of entities,

    for example: to
    test for over representation of a disease in a set of genes.

    enriched\_classes(*subjects: Iterable[str] | None = None*, *item\_list: ItemList | None = None*, *predicates: Iterable[str] = None*, *object\_closure\_predicates: List[str] | None = None*, *background: Iterable[str] = None*, *hypotheses: Iterable[str] = None*, *cutoff=0.05*, *autolabel=False*, *filter\_redundant=False*, *sort\_by: str = None*, *direction='greater'*) → Iterator[ClassEnrichmentResult][[source]](../../_modules/oaklib/interfaces/class_enrichment_calculation_interface.html#ClassEnrichmentCalculationInterface.enriched_classes)[](#oaklib.interfaces.class_enrichment_calculation_interface.ClassEnrichmentCalculationInterface.enriched_classes "Link to this definition")
    :   Test for over-representation of classes in a set of entities.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("src/oaklib/conf/go-pombase-input-spec.yaml")
        >>> sample = ["PomBase:SPAC1142.02c", "PomBase:SPAC3H1.05", "PomBase:SPAC1142.06", "PomBase:SPAC4G8.02c"]
        >>> for result in adapter.enriched_classes(sample, autolabel=True):
        ...    assert result.p_value < 0.05
        ...    print(f"{result.class_id} {result.class_label}")

        GO:0006620 post-translational protein targeting to endoplasmic reticulum membrane
        ...

        ```

        By default, results may include redundant terms. If we set filter\_redundant=True,
        then redundant terms are removed, unless they are more significant than the
        descendant term

        Parameters:
        :   * **subjects** – The set of entities to test for over-representation of classes
            * **item\_list** – An item list objects as an alternate way to specify subjects
            * **background** – The set of entities to use as a background for the test (recommended)
            * **hypotheses** – The set of classes to test for over-representation (default is all)
            * **cutoff** – The threshold to use for the adjusted p-value
            * **labels** – Whether to include labels (names) for the classes
            * **direction** – The direction of the test. One of ‘greater’, ‘less’, ‘two-sided’
            * **filter\_redundant** – Whether to filter out redundant hypotheses
            * **sort\_by** – The field to sort by. One of ‘p\_value’, ‘sample\_count’, ‘background\_count’, ‘odds\_ratio’
            * **direction** – The direction of the test. One of ‘greater’, ‘less’, ‘two-sided’

        Returns:
        :   An iterator over ClassEnrichmentResult objects

    create\_self\_associations()[[source]](../../_modules/oaklib/interfaces/class_enrichment_calculation_interface.html#ClassEnrichmentCalculationInterface.create_self_associations)[](#oaklib.interfaces.class_enrichment_calculation_interface.ClassEnrichmentCalculationInterface.create_self_associations "Link to this definition")
    :   Create self associations for all terms in the ontology.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> adapter.create_self_associations()
        >>> assocs = list(adapter.associations(["GO:0005773"]))
        >>> assert len(assocs) == 1
        >>> assoc = assocs[0]
        >>> print(assoc.subject, assoc.predicate, assoc.object)
        GO:0005773 owl:equivalentClass GO:0005773

        ```

        This is useful for simple over-representation tests over term sets without any annotations.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> adapter.create_self_associations()
        >>> terms = ["GO:0034357", "GO:0031965", "GO:0005773"]
        >>> for r in adapter.enriched_classes(terms, autolabel=True, filter_redundant=True):
        ...     print(r.class_id, r.class_label, round(r.p_value_adjusted,3))
        GO:0016020 membrane 0.004
        ...

        ```
