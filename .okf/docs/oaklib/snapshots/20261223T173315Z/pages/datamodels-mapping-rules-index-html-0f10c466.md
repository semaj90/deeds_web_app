<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/mapping-rules/index.html -->

# Mapping Rules Datamodel[](#mapping-rules-datamodel "Link to this heading")

A datamodel for specifying lexical mapping rules. Rules consist of *preconditions* which are used to match elements to match on, and *postconditions* which are used to generate new elements. Each rule can be assigned a *weight*, these weights are summed and then a logit function applied to obtain an SSSOM-compatible confidence score.

URI: https://w3id.org/oak/mapping-rules-datamodel

Name: mapping-rules-datamodel

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [Activity](Activity.html) | Generic grouping for any lexical operation |
| [LexicalTransformation](LexicalTransformation.html) | An atomic lexical transformation applied on a term (string) yielding a transformed string |
| [LexicalTransformationPipeline](LexicalTransformationPipeline.html) | A collection of atomic lexical transformations that are applied in serial fashion |
| [Any](Any.html) | None |
| [LexicalGrouping](LexicalGrouping.html) | A grouping of ontology elements by a shared lexical term |
| [LexicalIndex](LexicalIndex.html) | An index over an ontology keyed by lexical unit |
| [MappingRule](MappingRule.html) | An individual mapping rule, if preconditions match the postconditions are applied |
| [MappingRuleCollection](MappingRuleCollection.html) | A collection of mapping rules |
| [Postcondition](Postcondition.html) | None |
| [Precondition](Precondition.html) | A pattern to be matched against an individual SSSOM mapping |
| [RelationshipToTerm](RelationshipToTerm.html) | A relationship of an ontology element to a lexical term |
| [RuleSet](RuleSet.html) | A set of rules for generating synonyms or alternate lexical elements. |
| [Synonymizer](Synonymizer.html) | Specification of a rule for generating a synonym or alternate lexical element. |
| [Test](Test.html) | A unit test for a rule, specifies an intended output for an input |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [description](description.html) |  |
| [element](element.html) |  |
| [element\_term](element_term.html) | the original term used in the element |
| [groupings](groupings.html) | all groupings |
| [in\_place](in_place.html) | Whether the rule is applied in place or not |
| [input](input.html) | Input string for the rule |
| [mapping\_source\_one\_of](mapping_source_one_of.html) | The source of the mapping to be matched |
| [match](match.html) | Reg-ex rule to match substrings in labels |
| [match\_scope](match_scope.html) | Synonym scope of the reg-ex rule, e |
| [minimum\_confidence](minimum_confidence.html) |  |
| [name](name.html) |  |
| [object\_match\_field\_one\_of](object_match_field_one_of.html) | The field in the object to be matched |
| [object\_source\_one\_of](object_source_one_of.html) | The source of the object to be matched |
| [oneway](oneway.html) | if true then subject and object can be switched and predicate inverted |
| [output](output.html) | Output based on the rule |
| [params](params.html) | Any parameters to be applied to the transformation algorithm |
| [pipeline](pipeline.html) |  |
| [pipelines](pipelines.html) | all pipelines used to build the index |
| [postconditions](postconditions.html) | conditions that apply if preconditions match |
| [preconditions](preconditions.html) | all of the criteria that must be true before a rule is fired |
| [predicate](predicate.html) |  |
| [predicate\_id](predicate_id.html) | The predicate that is inferred |
| [predicate\_id\_one\_of](predicate_id_one_of.html) | The predicate to be matched |
| [prefix](prefix.html) | The prefix that qualifies for the rule |
| [qualifier](qualifier.html) | Type of match for the new synonym generated |
| [relationships](relationships.html) | All ontology elements grouped and their relationship to the normalized term |
| [replacement](replacement.html) | Reg-ex rule to replace substrings in labels |
| [rules](rules.html) | all rules |
| [source](source.html) |  |
| [subject\_match\_field\_one\_of](subject_match_field_one_of.html) | The field in the subject to be matched |
| [subject\_source\_one\_of](subject_source_one_of.html) | The source of the subject to be matched |
| [synonymized](synonymized.html) |  |
| [synonymizer](synonymizer.html) | Normalizing rules to labels |
| [term](term.html) | A normalized term that groups ontology elements |
| [tests](tests.html) | Unit tests for each rules |
| [transformations](transformations.html) |  |
| [transformations\_included\_in](transformations_included_in.html) |  |
| [type](type.html) | The type of transformation |
| [weight](weight.html) | Weighting of the rule |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [TransformationType](TransformationType.html) | A controlled datamodels of the types of transformation that can be applied to |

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
| [RegularExpressionString](RegularExpressionString.html) |  |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
