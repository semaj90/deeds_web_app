<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/owl.html -->

# OWL Interface[](#owl-interface "Link to this heading")

`OwlInterface` exposes OWL axioms and OWL-specific helpers directly, without
forcing everything through a graph abstraction.

## Quick examples[](#quick-examples "Link to this heading")

Load a local OWL ontology using the default selector logic:

```
from oaklib import get_adapter

oi = get_adapter("path/to/my-ontology.owl")

```

Inspect common OWL axiom types:

```
from oaklib import get_adapter

oi = get_adapter("path/to/my-ontology.owl")

subclass_axioms = list(oi.subclass_axioms(subclass="GO:0005634"))
label_axioms = list(
    oi.annotation_assertion_axioms(
        subject="GO:0005634",
        property="rdfs:label",
    )
)
eq_axioms = list(oi.equivalence_axioms(about="GO:0031965"))

```

Project graph-style relationships from OWL axioms:

```
from oaklib import get_adapter

oi = get_adapter("path/to/my-ontology.owl")

direct = list(oi.relationships(subjects=["GO:0005634"]))
entailed = list(
    oi.relationships(
        subjects=["GO:0005634"],
        include_entailed=True,
    )
)

```

## Reasoning[](#reasoning "Link to this heading")

`OwlInterface` does not currently expose a general OWL reasoner. The
horned-owl-backed implementation can still provide a lightweight projected
closure for graph APIs when `include_entailed=True` is used, but that should
not be interpreted as complete OWL reasoning.

*class* oaklib.interfaces.owl\_interface.OwlInterface(*resource: OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *functional\_writer: ~typing.Any = None*)[[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface)[](#oaklib.interfaces.owl_interface.OwlInterface "Link to this definition")
:   Presents an ontology as an OWL ontology using the py-horned-owl object model.

    We leverage the [FunOwl](../../datamodels/funowl/index.html#funowl-datamodel), now backed by py-horned-owl.

    Currently there is one implementation, the [FunOwl Adapter](../implementations/funowl.html#funowl-implementation).

    **Quick examples**

    Load a local OWL file through the default selector logic and inspect asserted
    OWL axioms:

    ```
    from oaklib import get_adapter

    oi = get_adapter("path/to/my-ontology.owl")
    for axiom in oi.subclass_axioms(subclass="GO:0005634"):
        print(type(axiom).__name__, axiom)

    ```

    Filter annotation assertions for a single subject:

    ```
    from oaklib import get_adapter

    oi = get_adapter("path/to/my-ontology.owl")
    labels = list(
        oi.annotation_assertion_axioms(
            subject="GO:0005634",
            property="rdfs:label",
        )
    )

    ```

    Project lightweight graph-style relationships from OWL axioms:

    ```
    from oaklib import get_adapter

    oi = get_adapter("path/to/my-ontology.owl")
    direct = list(oi.relationships(subjects=["GO:0005634"]))
    entailed = list(
        oi.relationships(
            subjects=["GO:0005634"],
            include_entailed=True,
        )
    )

    ```

    **Reasoning status**

    `OwlInterface` does not currently expose a pluggable OWL reasoner. For the
    horned-owl-backed implementation, `reasoner_configurations()` returns an
    empty list and `ReasonerConfiguration` is not accepted by axiom filtering.

    Some graph-facing methods can still return a lightweight, implementation-
    specific closure when `include_entailed=True` is used. Treat that as
    projected graph closure over supported OWL patterns, not as complete OWL
    reasoning or satisfiability checking.

    In future the SqlDatabase implementation will implement this, as well as:

    * owlery
    * robot/owlapi via py4j

    subclass\_axioms(*subclass: str | None = None*, *superclass: str | None = None*, *reasoner: ReasonerConfiguration | None = None*) → Iterable[SubClassOf][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.subclass_axioms)[](#oaklib.interfaces.owl_interface.OwlInterface.subclass_axioms "Link to this definition")
    :   Gets all SubClassOf axioms matching criterion

        Parameters:
        :   * **subclass** – if specified, constrains to axioms where this is the subclass
            * **superclass** – if specified, constrains to axioms where this is the superclass
            * **reasoner**

        Returns:

        **Example**

        ```
        from oaklib import get_adapter

        oi = get_adapter("path/to/my-ontology.owl")
        for axiom in oi.subclass_axioms(subclass="GO:0005634"):
            print(axiom)

        ```

    equivalence\_axioms(*about: str | None = None*, *references: str | None = None*, *reasoner: ReasonerConfiguration | None = None*) → Iterable[EquivalentClasses][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.equivalence_axioms)[](#oaklib.interfaces.owl_interface.OwlInterface.equivalence_axioms "Link to this definition")
    :   All EquivalentClasses axioms matching criteria

        Parameters:
        :   * **about**
            * **references**
            * **reasoner**

        Returns:

        **Example**

        ```
        from oaklib import get_adapter

        oi = get_adapter("path/to/my-ontology.owl")
        eq_axioms = list(oi.equivalence_axioms(about="GO:0031965"))

        ```

    annotation\_assertion\_axioms(*subject: str | None = None*, *property: str | None = None*, *value: Any = None*) → Iterable[AnnotationAssertion][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.annotation_assertion_axioms)[](#oaklib.interfaces.owl_interface.OwlInterface.annotation_assertion_axioms "Link to this definition")
    :   Filters all matching annotation axioms

        Parameters:
        :   * **subject**
            * **property**
            * **value**

        Returns:

        **Example**

        ```
        from oaklib import get_adapter

        oi = get_adapter("path/to/my-ontology.owl")
        labels = list(
            oi.annotation_assertion_axioms(
                subject="GO:0005634",
                property="rdfs:label",
            )
        )

        ```

    disjoint\_pairs(*subjects: Iterable[str] | None = None*) → Iterable[Tuple[str, str]][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.disjoint_pairs)[](#oaklib.interfaces.owl_interface.OwlInterface.disjoint_pairs "Link to this definition")
    :   Gets all disjoint pairs of entities

        Parameters:
        :   **subjects**

        Returns:

    is\_disjoint(*subject: str*, *object: str*) → bool[[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.is_disjoint)[](#oaklib.interfaces.owl_interface.OwlInterface.is_disjoint "Link to this definition")
    :   Checks if two entities are declared or entailed disjoint.

        Parameters:
        :   * **subject**
            * **object**

        Returns:

    is\_satisfiable(*curie: str*) → bool[[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.is_satisfiable)[](#oaklib.interfaces.owl_interface.OwlInterface.is_satisfiable "Link to this definition")
    :   Note: this may move to the validation interface

        Parameters:
        :   **curie**

        Returns:

    reasoner\_configurations() → List[ReasonerConfiguration][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.reasoner_configurations)[](#oaklib.interfaces.owl_interface.OwlInterface.reasoner_configurations "Link to this definition")
    :   Lists all available reasoner configurations

        Returns:

        **Example**

        ```
        from oaklib import get_adapter

        oi = get_adapter("path/to/my-ontology.owl")
        configs = oi.reasoner_configurations()

        ```

    axiom\_is\_about(*axiom: OntologyID | DocIRI | OntologyAnnotation | Import | DeclareClass | DeclareObjectProperty | DeclareAnnotationProperty | DeclareDataProperty | DeclareNamedIndividual | DeclareDatatype | SubClassOf | EquivalentClasses | DisjointClasses | DisjointUnion | SubObjectPropertyOf | EquivalentObjectProperties | DisjointObjectProperties | InverseObjectProperties | ObjectPropertyDomain | ObjectPropertyRange | FunctionalObjectProperty | InverseFunctionalObjectProperty | ReflexiveObjectProperty | IrreflexiveObjectProperty | SymmetricObjectProperty | AsymmetricObjectProperty | TransitiveObjectProperty | SubDataPropertyOf | EquivalentDataProperties | DisjointDataProperties | DataPropertyDomain | DataPropertyRange | FunctionalDataProperty | DatatypeDefinition | HasKey | SameIndividual | DifferentIndividuals | ClassAssertion | ObjectPropertyAssertion | NegativeObjectPropertyAssertion | DataPropertyAssertion | NegativeDataPropertyAssertion | AnnotationAssertion | SubAnnotationPropertyOf | AnnotationPropertyDomain | AnnotationPropertyRange | Rule*) → Iterable[IRI][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.axiom_is_about)[](#oaklib.interfaces.owl_interface.OwlInterface.axiom_is_about "Link to this definition")
    :   Gives an axiom, yield all of the entity IRIs which this axiom is *about*

        For example, a SubClassOf axiom is about the IRI in the subClassOf expression

        We use a consistent definition of *about* as in the OWLAPI

        Parameters:
        :   **axiom**

        Returns:
        :   entity IRI iterator

    axiom\_references(*axiom: OntologyID | DocIRI | OntologyAnnotation | Import | DeclareClass | DeclareObjectProperty | DeclareAnnotationProperty | DeclareDataProperty | DeclareNamedIndividual | DeclareDatatype | SubClassOf | EquivalentClasses | DisjointClasses | DisjointUnion | SubObjectPropertyOf | EquivalentObjectProperties | DisjointObjectProperties | InverseObjectProperties | ObjectPropertyDomain | ObjectPropertyRange | FunctionalObjectProperty | InverseFunctionalObjectProperty | ReflexiveObjectProperty | IrreflexiveObjectProperty | SymmetricObjectProperty | AsymmetricObjectProperty | TransitiveObjectProperty | SubDataPropertyOf | EquivalentDataProperties | DisjointDataProperties | DataPropertyDomain | DataPropertyRange | FunctionalDataProperty | DatatypeDefinition | HasKey | SameIndividual | DifferentIndividuals | ClassAssertion | ObjectPropertyAssertion | NegativeObjectPropertyAssertion | DataPropertyAssertion | NegativeDataPropertyAssertion | AnnotationAssertion | SubAnnotationPropertyOf | AnnotationPropertyDomain | AnnotationPropertyRange | Rule*) → Iterable[IRI][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.axiom_references)[](#oaklib.interfaces.owl_interface.OwlInterface.axiom_references "Link to this definition")
    :   Gives an axiom, yield all of the entity IRIs which this axiom references
        (i.e. entities in the signature)

        Parameters:
        :   **axiom**

        Returns:
        :   entity IRI iterator

    property\_characteristics(*property: str*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.property_characteristics)[](#oaklib.interfaces.owl_interface.OwlInterface.property_characteristics "Link to this definition")
    :   Gets all property characteristics for a given property

        Parameters:
        :   **property**

        Returns:

        **Example**

        ```
        from oaklib import get_adapter

        oi = get_adapter("path/to/my-ontology.owl")
        characteristics = list(oi.property_characteristics("BFO:0000050"))

        ```

    transitive\_object\_properties() → Iterable[str][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.transitive_object_properties)[](#oaklib.interfaces.owl_interface.OwlInterface.transitive_object_properties "Link to this definition")
    :   Gets all transitive object properties

        Returns:

        **Example**

        ```
        from oaklib import get_adapter

        oi = get_adapter("path/to/my-ontology.owl")
        transitive_properties = list(oi.transitive_object_properties())

        ```

    simple\_subproperty\_of\_chains() → Iterable[Tuple[str, List[str]]][[source]](../../_modules/oaklib/interfaces/owl_interface.html#OwlInterface.simple_subproperty_of_chains)[](#oaklib.interfaces.owl_interface.OwlInterface.simple_subproperty_of_chains "Link to this definition")
    :   Gets all property chains with a named super-property.

        Returns:

        ### Example[](#example "Link to this heading")

        ```
        from oaklib import get_adapter

        oi = get_adapter("path/to/my-ontology.owl")
        chains = list(oi.simple_subproperty_of_chains())

        ```
