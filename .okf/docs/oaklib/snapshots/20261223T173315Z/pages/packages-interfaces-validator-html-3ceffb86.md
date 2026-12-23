<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/validator.html -->

# Validator Interface[](#validator-interface "Link to this heading")

The Validator Interface provides access to a number of different validation operations over ontologies.

The notion of validation in OAK is intentionally very flexible, and may encompass:

> * *Schema* validation, for example, checking definitions are strings and have 0..1 cardinality.
> * *Logical* validation, using a reasoner.
> * *Lexical* validation, for example, ensuring there are no spelling errors
> * *Stylistic* validation, against a style guide
> * *Content* validation, checking the content of the ontology against domain knowledge or other ontologies.

Different adapters may implement different portions of this.

## Schema Validation[](#schema-validation "Link to this heading")

The core validate method is configured using a *metadata schema*. The default one used is:

* [Ontology Metadata](https://w3id.org/oak/ontology-metadata)

This is specified using LinkML which provides an expressive way to state constraints on metadata elements,
such as AnnotationProperty assertions in ontologies. For example, this schema states that definition
is *recommended* (not required), and that it is single-valued.

Different projects may wish to configure this - it is possible to pass in a different or modified schema

For more details see [this howto guide](https://incatools.github.io/ontology-access-kit/howtos/validate-an-obo-ontology)

Warning

Currently only implemented for :ref`sql\_implementation`

## LLM-based validation[](#llm-based-validation "Link to this heading")

See use\_llms

*class* oaklib.interfaces.validator\_interface.ValidatorInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface)[](#oaklib.interfaces.validator_interface.ValidatorInterface "Link to this definition")
:   Multi-faceted ontology validator.

    This interface defines a number of different validation processes

    The overall goal is to support the following

    * validating against OntologyMetadata schema
    * lexical checks
    * wrapping reasoning
    * structural graph checks

    Specific implementations may choose to implement efficient methods for this.
    For example, a SQL implementation can quickly determine all terms
    missing definitions with a query over an indexed table.

    Currently the main implementation for this is the SqlDatabase implementation,
    this implements a generic property check using the OntologyMetadata datamodel

    See:

    > * [OntologyMetadata](https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/)

    term\_curies\_without\_definitions() → Iterable[str][[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.term_curies_without_definitions)[](#oaklib.interfaces.validator_interface.ValidatorInterface.term_curies_without_definitions "Link to this definition")
    :   Yields all entities that do not have a definition.

        Returns:

    validate(*configuration: ValidationConfiguration = None*) → Iterable[ValidationResult][[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.validate)[](#oaklib.interfaces.validator_interface.ValidatorInterface.validate "Link to this definition")
    :   Validate entire ontology or wrapped ontologies.

        Validation results might be implementation specific

        * reasoners will yield logical problems
        * shape checkers or schema checkers like SHACL or LinkML will return closed-world structural violations
        * specialized implementations may yield lexical or other kinds of problems

        Returns:

    validate\_mappings(*entities: Iterable[str] = None*, *adapters: Dict[str, [BasicOntologyInterface](basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")] = None*, *configuration: ValidationConfiguration = None*) → Iterable[MappingValidationResult][[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.validate_mappings)[](#oaklib.interfaces.validator_interface.ValidatorInterface.validate_mappings "Link to this definition")
    :   Validate mappings for a set of entities.

        Different adapters may implement different aspects of mapping validation.

        It includes:

        * checking cardinality of mappings (e.g. skos:exactMatch should be 1:1)
        * looking up mapped entities to check they are not obsolete
        * using AI to validate the content of mappings

        Parameters:
        :   * **entities** – entities to validate mappings for (None=all)
            * **adapters** – adapter mapping to look up external entities
            * **configuration** – validation configuration

        Returns:

    validate\_synonyms(*entities: Iterable[str] = None*, *adapters: Dict[str, [BasicOntologyInterface](basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")] = None*, *configuration: ValidationConfiguration = None*, *synonymizer\_rules: RuleSet | None = None*) → Iterable[ValidationResult][[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.validate_synonyms)[](#oaklib.interfaces.validator_interface.ValidatorInterface.validate_synonyms "Link to this definition")
    :   Validate synonyms for a set of entities.

        Different adapters may implement different aspects of synonym validation.

        It includes:

        * checking for duplicates
        * looking up mapped entities to check they are not obsolete
        * ensuring that a referenced synonym is still supported
        * using AI to validate the content of mappings

        Parameters:
        :   * **entities** – entities to validate mappings for (None=all)
            * **adapters** – adapter mapping to look up external entities
            * **configuration** – validation configuration

        Returns:

    validate\_definitions(*entities: Iterable[str] = None*, *adapters: Dict[str, [BasicOntologyInterface](basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")] = None*, *configuration: ValidationConfiguration = None*, *skip\_text\_annotation=False*, *\*\*kwargs*) → Iterable[ValidationResult][[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.validate_definitions)[](#oaklib.interfaces.validator_interface.ValidatorInterface.validate_definitions "Link to this definition")
    :   Validate text definitions for a set of entities.

        Different adapters may implement different aspects of mapping validation.

        It includes:

        * testing definitions are present
        * validating the text definition against the SRS rubric
        * using AI to align the definition against any references

        Parameters:
        :   * **entities**
            * **configuration**
            * **kwargs**

        Returns:

    repair(*configuration: RepairConfiguration = None*, *dry\_run=False*) → Iterable[RepairOperation][[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.repair)[](#oaklib.interfaces.validator_interface.ValidatorInterface.repair "Link to this definition")
    :   Finds problems and fixes them.

        Parameters:
        :   * **configuration**
            * **dry\_run**

        Returns:

    is\_coherent() → bool[[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.is_coherent)[](#oaklib.interfaces.validator_interface.ValidatorInterface.is_coherent "Link to this definition")
    :   True if the ontology is logically coherent, as determined by deductive reasoning
        (e.g. an OWL reasoner)

        Returns:
        :   true if coherent

    unsatisfiable\_classes(*exclude\_nothing=True*) → Iterable[str][[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.unsatisfiable_classes)[](#oaklib.interfaces.validator_interface.ValidatorInterface.unsatisfiable_classes "Link to this definition")
    :   Yields all classes that are unsatisfiable, as determined by deductive reasoning
        (e.g. an OWL reasoner)

        Parameters:
        :   **exclude\_nothing** – if True (default) do not include the tautological owl:Nothing

        Returns:
        :   class curie iterator

    lookup\_references(*references: List[str]*, *adapters: Dict[str, [BasicOntologyInterface](basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")] = None*, *\*\*kwargs*) → Dict[str, bool | Dict[str, Any]][[source]](../../_modules/oaklib/interfaces/validator_interface.html#ValidatorInterface.lookup_references)[](#oaklib.interfaces.validator_interface.ValidatorInterface.lookup_references "Link to this definition")
    :   Lookup references in external ontologies.

        Parameters:
        :   * **references** – list of CURIEs to look up
            * **adapters** – adapter mapping to look up external entities
            * **kwargs** – additional arguments

        Returns:
        :   mapping between CURIEs and pub objects
