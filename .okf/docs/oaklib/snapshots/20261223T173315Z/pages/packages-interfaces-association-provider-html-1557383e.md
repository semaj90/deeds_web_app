<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/association-provider.html -->

# Association Provider Interface[](#association-provider-interface "Link to this heading")

*class* oaklib.interfaces.association\_provider\_interface.AssociationProviderInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *\_association\_index: ~oaklib.utilities.associations.association\_index.AssociationIndex = None*, *normalizers: ~typing.List[~oaklib.interfaces.association\_provider\_interface.EntityNormalizer] = <factory>*)[[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface "Link to this definition")
:   An ontology provider that provides associations.

    Associations (also known as annotations) connect data elements or entities to
    an ontology class. Examples of associations include:

    * Gene associations to terms in ontologies like GO, Mondo, Uberon, HPO, MPO, CL
    * Associations between spans of text and ontology entities

    Data models and file formats include:

    * The GO GAF and GPAD formats.
    * The HPOA association file format.
    * KGX (Knowledge Graph Exchange).
    * The W3 [Open Annotation](https://www.w3.org/TR/annotation-model/) (OA) data model

    The OA datamodel considers an annotation to be between a *body* and a *target*:

    ![https://www.w3.org/TR/annotation-vocab/images/examples/annotation.png](https://www.w3.org/TR/annotation-vocab/images/examples/annotation.png)

    Warning

    the signature of some methods are subject to change while we
    decide on the best patterns to define here.

    Note that most ontology sources are not themselves providers of associations; there is no agreed upon
    way to represent associations in OWL, and associations are typically distributed separately from
    ontologies. See the section [Associations and Curated Annotations](../../guide/associations.html#associations) in the OAK guide for more details.

    OAK provides a number of ways to augment an ontology adapter with associations.

    The most expressive way is to provide an InputSpecification:

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter("src/oaklib/conf/go-pombase-input-spec.yaml")

    ```

    This combines an ontology source with one or more association sources.

    Another approach is to use an adapter that directly supports associations. An example of this
    is the amigo\_implementation:

    ```
    >>> from oaklib import get_adapter
    >>> amigo = get_adapter("amigo:NCBITaxon:10090") # mouse

    ```

    ## Command Line Use[](#command-line-use "Link to this heading")

    ```
    runoak -i foo.db associations UBERON:0002101

    ```

    associations(*subjects: Iterable[str] = None*, *predicates: Iterable[str] = None*, *objects: Iterable[str] = None*, *property\_filter: Dict[str, Any] = None*, *subject\_closure\_predicates: List[str] | None = None*, *predicate\_closure\_predicates: List[str] | None = None*, *object\_closure\_predicates: List[str] | None = None*, *include\_modified: bool = False*, *add\_closure\_fields: bool = False*, *\*\*kwargs*) → Iterator[Association][[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.associations)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.associations "Link to this definition")
    :   Yield all matching associations.

        To query by subject (e.g. genes):

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("src/oaklib/conf/go-pombase-input-spec.yaml")
        >>> genes = ["PomBase:SPAC1142.02c", "PomBase:SPAC3H1.05", "PomBase:SPAC1142.06", "PomBase:SPAC4G8.02c"]
        >>> for assoc in adapter.associations(genes):
        ...    print(f"{assoc.object} {adapter.label(assoc.object)}")

        ...
        GO:0006620 post-translational protein targeting to endoplasmic reticulum membrane
        ...

        ```

        To query by object (e.g. descriptor terms):

        ```
        >>> from oaklib import get_adapter
        >>> from oaklib.datamodels.vocabulary import IS_A, PART_OF
        >>> adapter = get_adapter("src/oaklib/conf/go-pombase-input-spec.yaml")
        >>> for assoc in adapter.associations(objects=["GO:0006620"], object_closure_predicates=[IS_A, PART_OF]):
        ...    print(f"{assoc.subject} {assoc.subject_label}")

        ...
        PomBase:SPAC1142.02c sgt2
        ...

        ```

        When determining a match on objects, the predicates in `object_closure_predicates` is used.
        We recommend you always explicitly provide this. A good choice is typically IS\_A and PART\_OF for
        ontologies like GO, Uberon, CL, ENVO.

        Parameters:
        :   * **subjects** – constrain to these subjects (e.g. genes in a gene association)
            * **predicates** – constrain to these predicates (e.g. involved-in for a gene to pathway association)
            * **objects** – constrain to these objects (e.g. terms)
            * **property\_filter** – generic query filter
            * **subject\_closure\_predicates** – subjects is treated as descendant via these predicates
            * **predicate\_closure\_predicates** – predicates is treated as descendant via these predicates
            * **object\_closure\_predicates** – object is treated as descendant via these predicates
            * **add\_closure\_fields** – add subject and object closure fields to the association
            * **include\_modified**

        Returns:

    associations\_subjects(*\*args*, *\*\*kwargs*) → Iterator[str][[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.associations_subjects)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.associations_subjects "Link to this definition")
    :   Yields all distinct subjects.

        ```
        >>> from oaklib import get_adapter
        >>> from oaklib.datamodels.vocabulary import IS_A, PART_OF
        >>> adapter = get_adapter("src/oaklib/conf/go-pombase-input-spec.yaml")
        >>> preds = [IS_A, PART_OF]
        >>> for gene in adapter.associations_subjects(objects=["GO:0045047"], object_closure_predicates=preds):
        ...    print(gene)

        ...
        PomBase:SPBC1271.05c
        ...

        ```

        Parameters:
        :   **kwargs** – same arguments as for [Associations and Curated Annotations](../../guide/associations.html#associations)

        Returns:

    associations\_subject\_search(*subjects: Iterable[str] = None*, *predicates: Iterable[str] = None*, *objects: Iterable[str] = None*, *property\_filter: Dict[str, Any] = None*, *subject\_closure\_predicates: List[str] | None = None*, *predicate\_closure\_predicates: List[str] | None = None*, *object\_closure\_predicates: List[str] | None = None*, *subject\_prefixes: List[str] | None = None*, *include\_similarity\_object: bool = False*, *method: str | None = None*, *limit: int | None = 10*, *sort\_by\_similarity: bool = True*, *\*\*kwargs*) → Iterator[Tuple[float, TermSetPairwiseSimilarity | None, str]][[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.associations_subject_search)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.associations_subject_search "Link to this definition")
    :   Search over all subjects in the association index.

        This relies on the SemanticSimilarityInterface.

        Note

        this is currently quite slow, this will be optimized in future

        Parameters:
        :   * **subjects** – optional set of subjects (e.g. genes) to search against
            * **predicates** – only use associations with this predicate
            * **objects** – this is the query - the asserted objects for all subjects
            * **property\_filter** – passed to associations query
            * **subject\_closure\_predicates** – passed to associations query
            * **predicate\_closure\_predicates** – passed to associations query
            * **object\_closure\_predicates** – closure to use over the ontology
            * **subject\_prefixes** – only consider subjects with these prefixes
            * **include\_similarity\_object** – include the similarity object in the result
            * **method** – similarity method to use
            * **limit** – max number of results to return
            * **kwargs**

        Returns:
        :   iterator over ordered pairs of (score, sim, subject)

    association\_pairwise\_coassociations(*curies1: Iterable[str]*, *curies2: Iterable[str]*, *inputs\_are\_subjects=False*, *include\_reciprocals=False*, *include\_diagonal=True*, *include\_entities=True*, *include\_negated=False*, *\*\*kwargs*) → Iterator[PairwiseCoAssociation][[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.association_pairwise_coassociations)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.association_pairwise_coassociations "Link to this definition")
    :   Find co-associations.

        ```
        >>> from oaklib import get_adapter
        >>> from oaklib.datamodels.vocabulary import IS_A, PART_OF
        >>> adapter = get_adapter("src/oaklib/conf/go-pombase-input-spec.yaml")
        >>> terms = ["GO:0000910", "GO:0006281", "GO:0006412"]
        >>> preds = [IS_A, PART_OF]
        >>> for coassoc in adapter.association_pairwise_coassociations(curies1=terms,
        ...                                              curies2=terms,
        ...                                              object_closure_predicates=preds):
        ...    print(coassoc.object1, coassoc.object2, coassoc.number_subjects_in_common)

        ...
        GO:0006281 GO:0000910 0
        ...

        ```

        Parameters:
        :   * **curies1**
            * **curies2**
            * **inputs\_are\_subjects**
            * **kwargs**

        Returns:

    add\_associations(*associations: Iterable[Association]*, *normalizers: List[EntityNormalizer] = None*, *\*\*kwargs*) → bool[[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.add_associations)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.add_associations "Link to this definition")
    :   Store a collection of associations for later retrievals.

        Parameters:
        :   * **associations**
            * **normalizers**

        Returns:

    association\_counts(*subjects: Iterable[str] = None*, *predicates: Iterable[str] = None*, *property\_filter: Dict[str, Any] = None*, *subject\_closure\_predicates: List[str] | None = None*, *predicate\_closure\_predicates: List[str] | None = None*, *object\_closure\_predicates: List[str] | None = None*, *include\_modified: bool = False*, *group\_by: str | None = 'object'*, *limit: int | None = None*, *\*\*kwargs*) → Iterator[Tuple[str, int]][[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.association_counts)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.association_counts "Link to this definition")
    :   Yield objects together with the number of distinct associations.

        Parameters:
        :   * **subjects**
            * **predicates**
            * **property\_filter**
            * **subject\_closure\_predicates**
            * **predicate\_closure\_predicates**
            * **object\_closure\_predicates**
            * **include\_modified**
            * **group\_by**
            * **limit**
            * **kwargs**

        Returns:

    association\_subject\_counts(*subjects: Iterable[str] = None*, *predicates: Iterable[str] = None*, *property\_filter: Dict[str, Any] = None*, *subject\_closure\_predicates: List[str] | None = None*, *predicate\_closure\_predicates: List[str] | None = None*, *object\_closure\_predicates: List[str] | None = None*, *include\_modified: bool = False*, *\*\*kwargs*) → Iterator[Tuple[str, int]][[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.association_subject_counts)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.association_subject_counts "Link to this definition")
    :   Yield objects together with the number of distinct associated subjects.

        Here objects are typically nodes from ontologies and subjects are annotated
        entities such as genes.

        ```
        >>> from oaklib import get_adapter
        >>> from oaklib.datamodels.vocabulary import IS_A, PART_OF
        >>> adapter = get_adapter("src/oaklib/conf/go-pombase-input-spec.yaml")
        >>> genes = ["PomBase:SPAC1142.02c", "PomBase:SPAC3H1.05", "PomBase:SPAC1142.06"]
        >>> preds = [IS_A, PART_OF]
        >>> for term, num in adapter.association_subject_counts(genes, object_closure_predicates=preds):
        ...    print(term, num)

        ...
        GO:0051668 3
        ...

        ```

        This shows that <GO:0051668> (localization within membrane) is used for all 3 input subjects.
        If subjects is empty, this is calculated for all subjects in the association set.

        Parameters:
        :   * **subjects** – constrain to these subjects (e.g. genes in a gene association)
            * **predicates** – constrain to these predicates (e.g. involved-in for a gene to pathway association)
            * **property\_filter** – generic filter
            * **subject\_closure\_predicates** – subjects is treated as descendant via these predicates
            * **predicate\_closure\_predicates** – predicates is treated as descendant via these predicates
            * **object\_closure\_predicates** – object is treated as descendant via these predicates
            * **include\_modified** – include modified associations
            * **kwargs** – additional arguments

        Returns:

    map\_associations(*subjects: Iterable[str] = None*, *predicates: Iterable[str] = None*, *objects: Iterable[str] = None*, *subset: str = None*, *subset\_entities: Iterable[str] = None*, *property\_filter: Dict[str, Any] = None*, *subject\_closure\_predicates: List[str] | None = None*, *predicate\_closure\_predicates: List[str] | None = None*, *object\_closure\_predicates: List[str] | None = None*, *include\_modified: bool = False*) → Iterator[Association][[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.map_associations)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.map_associations "Link to this definition")
    :   Maps matching associations to a subset (map2slim, rollup).

        Parameters:
        :   * **subjects** – constrain to these subjects
            * **predicates** – constrain to these predicates (e.g. involved-in for a gene to pathway association)
            * **objects** – constrain to these objects (e.g. terms)
            * **subset** – subset to map to
            * **subset\_entities** – subset entities to map to
            * **property\_filter** – generic filter
            * **subject\_closure\_predicates** – subjects is treated as descendant via these predicates
            * **predicate\_closure\_predicates** – predicates is treated as descendant via these predicates
            * **object\_closure\_predicates** – object is treated as descendant via these predicates
            * **include\_modified** – include modified associations

        Returns:

    normalize\_associations(*associations: Iterable[Association]*, *normalizers: List[EntityNormalizer] | None = None*) → Iterator[Association][[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.normalize_associations)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.normalize_associations "Link to this definition")
    :   Normalize associations.

        Parameters:
        :   * **associations**
            * **normalizers**

        Returns:

    normalize\_association(*association: Association*, *normalizers: List[EntityNormalizer] | None = None*) → Association[[source]](../../_modules/oaklib/interfaces/association_provider_interface.html#AssociationProviderInterface.normalize_association)[](#oaklib.interfaces.association_provider_interface.AssociationProviderInterface.normalize_association "Link to this definition")
    :   Normalize identifiers in an association.

        Parameters:
        :   * **association**
            * **normalizers**

        Returns:
