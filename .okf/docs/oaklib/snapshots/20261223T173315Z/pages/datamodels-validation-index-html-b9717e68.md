<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/validation/index.html -->

# Validation Results Data Model[](#validation-results-data-model "Link to this heading")

A datamodel for data validation results.

URI: https://w3id.org/linkml/validation\_results

Name: validaton-results

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [NamedResource](NamedResource.html) | None |
| [ConstraintComponent](ConstraintComponent.html) | None |
| [Node](Node.html) | None |
| [RepairConfiguration](RepairConfiguration.html) | Configuration parameters for execution of validation repairs |
| [Report](Report.html) | A report object that is a holder to multiple report results |
| [RepairReport](RepairReport.html) | A report that consists of repair operation results |
| [ValidationReport](ValidationReport.html) | A report that consists of validation results |
| [Result](Result.html) | Abstract base class for any individual report result |
| [MappingValidationResult](MappingValidationResult.html) | A validation result where the check is to determine if a mapping is correct |
| [RepairOperation](RepairOperation.html) | The result of performing an individual repair |
| [ValidationResult](ValidationResult.html) | An individual result arising from validation of a data instance using a particular rule |
| [DefinitionValidationResult](DefinitionValidationResult.html) | None |
| [ExternalReferenceValidationResult](ExternalReferenceValidationResult.html) | A validation result where the check is to determine if a link to an external resource is still valid |
| [TypeSeverityKeyValue](TypeSeverityKeyValue.html) | key-value pair that maps a validation result type to a severity setting, for overriding default severity |
| [ValidationConfiguration](ValidationConfiguration.html) | Configuration parameters for execution of a validation report |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [category](category.html) | The category of the validation issue |
| [confidence](confidence.html) |  |
| [definition](definition.html) |  |
| [definition\_source](definition_source.html) |  |
| [documentation\_objects](documentation_objects.html) | paths or URLs to files containing best practice documentation, SOPs, etc |
| [dry\_run](dry_run.html) |  |
| [http\_response\_code](http_response_code.html) |  |
| [id](id.html) |  |
| [info](info.html) | additional information about the issue |
| [instantiates](instantiates.html) | The type of the subject |
| [lookup\_references](lookup_references.html) | if true, then look up references used as provenance (axiom annotation) |
| [max\_number\_results\_per\_type](max_number_results_per_type.html) | if set then truncate results such that no more than this number of results ar… |
| [modified](modified.html) |  |
| [number\_of\_attempts](number_of_attempts.html) |  |
| [object](object.html) |  |
| [object\_id](object_id.html) |  |
| [object\_info](object_info.html) |  |
| [object\_str](object_str.html) |  |
| [predicate](predicate.html) | The predicate or property of the subject which the result is about |
| [predicate\_id](predicate_id.html) |  |
| [problem](problem.html) |  |
| [prompt\_info](prompt_info.html) | for AI agents, this allows passing through of additional info to the prompt |
| [proposed\_new\_definition](proposed_new_definition.html) |  |
| [repairs](repairs.html) |  |
| [results](results.html) | collection of results |
| [schema\_path](schema_path.html) | allows overriding the default OMO schema |
| [severity](severity.html) | the severity of the issue |
| [source](source.html) |  |
| [subject](subject.html) | The instance which the result is about |
| [subject\_id](subject_id.html) |  |
| [subject\_info](subject_info.html) |  |
| [successful](successful.html) |  |
| [suggested\_modifications](suggested_modifications.html) |  |
| [suggested\_predicate](suggested_predicate.html) |  |
| [time\_checked](time_checked.html) |  |
| [type](type.html) | The type of validation result |
| [type\_severity\_map](type_severity_map.html) | Allows overriding of severity of a particular type |
| [url](url.html) |  |
| [validation\_configuration](validation_configuration.html) | repair configurations include validation configurations |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [SeverityOptions](SeverityOptions.html) |  |
| [ValidationResultType](ValidationResultType.html) |  |

## Types[](#types "Link to this heading")

| Type | Description |
| --- | --- |
| [Boolean](Boolean.html) | A binary (true or false) value |
| [Curie](Curie.html) | a compact URI |
| [Date](Date.html) | a date (year, month and day) in an idealized calendar |
| [DateOrDatetime](DateOrDatetime.html) | Either a date or a datetime |
| [Datetime](Datetime.html) | The combination of a date and time |
| [Decimal](Decimal.html) | A real number with arbitrary precision that conforms to the xsd:decimal speci… |
| [Double](Double.html) | A real number that conforms to the xsd:double specification |
| [Float](Float.html) | A real number that conforms to the xsd:float specification |
| [Integer](Integer.html) | An integer |
| [Jsonpath](Jsonpath.html) | A string encoding a JSON Path |
| [Jsonpointer](Jsonpointer.html) | A string encoding a JSON Pointer |
| [Ncname](Ncname.html) | Prefix part of CURIE |
| [Nodeidentifier](Nodeidentifier.html) | A URI, CURIE or BNODE that represents a node in a model |
| [Objectidentifier](Objectidentifier.html) | A URI or CURIE that represents an object in the model |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
