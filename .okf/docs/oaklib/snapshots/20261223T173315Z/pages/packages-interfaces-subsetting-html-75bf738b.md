<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/subsetting.html -->

# Subsetting[](#subsetting "Link to this heading")

*class* oaklib.interfaces.subsetter\_interface.SubsetterInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/subsetter_interface.html#SubsetterInterface)[](#oaklib.interfaces.subsetter_interface.SubsetterInterface "Link to this definition")
:   an interface that provides subsetting operations.

    Subsets are named sets of entities/terms in an ontology. Subsetting operations include
    extracting, and “rolling up” to a subset.

    See:

    > * <http://geneontology.org/docs/go-subset-guide/>

    extract\_subset\_ontology(*seed\_curies: List[str]*, *strategy: SubsetStrategy = None*) → [BasicOntologyInterface](basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")[[source]](../../_modules/oaklib/interfaces/subsetter_interface.html#SubsetterInterface.extract_subset_ontology)[](#oaklib.interfaces.subsetter_interface.SubsetterInterface.extract_subset_ontology "Link to this definition")
    :   Extracts an ontology subset using a seed list of curies

        EXPERIMENTAL: this method may be removed in future

        Parameters:
        :   * **seed\_curies**
            * **strategy**

        Returns:

    gap\_fill\_relationships(*seed\_curies: List[str]*, *predicates: List[str] = None*) → Iterator[Tuple[str, str, str]][[source]](../../_modules/oaklib/interfaces/subsetter_interface.html#SubsetterInterface.gap_fill_relationships)[](#oaklib.interfaces.subsetter_interface.SubsetterInterface.gap_fill_relationships "Link to this definition")
    :   Given a term subset as a list of curies, find all non-redundant relationships connecting them.

        This assumes relation-graph entailed edges, so currently only implemented for ubergraph and sqlite

        First the subset of all entailed edges conforming to the predicate profile connecting any pair of terms in the
        subset is selected

        Then naive transitive reduction on a per predicate basis is performed. This may yield edges that are formally
        redundant, but these are still assumed to be useful for the user

        Parameters:
        :   * **seed\_curies**
            * **predicates** – if specified, only consider relationships using these predicates

        Returns:
