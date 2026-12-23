<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/lexical-index/index.html -->

# Lexical Index[](#lexical-index "Link to this heading")

A datamodel for representing a lexical index of an ontology. A lexical index is keyed by optionally normalized terms.

URI: https://w3id.org/oak/lexical-index

Name: lexical-index

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [Activity](Activity.html) | Generic grouping for any lexical operation |
| [LexicalTransformation](LexicalTransformation.html) | An atomic lexical transformation applied on a term (string) yielding a transformed string |
| [LexicalTransformationPipeline](LexicalTransformationPipeline.html) | A collection of atomic lexical transformations that are applied in serial fashion |
| [Any](Any.html) | None |
| [LexicalGrouping](LexicalGrouping.html) | A grouping of ontology elements by a shared lexical term |
| [LexicalIndex](LexicalIndex.html) | An index over an ontology keyed by lexical unit |
| [RelationshipToTerm](RelationshipToTerm.html) | A relationship of an ontology element to a lexical term |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [element](element.html) |  |
| [element\_term](element_term.html) | the original term used in the element |
| [groupings](groupings.html) | all groupings |
| [name](name.html) |  |
| [params](params.html) | Any parameters to be applied to the transformation algorithm |
| [pipeline](pipeline.html) |  |
| [pipelines](pipelines.html) | all pipelines used to build the index |
| [predicate](predicate.html) |  |
| [relationships](relationships.html) | All ontology elements grouped and their relationship to the normalized term |
| [source](source.html) |  |
| [synonymized](synonymized.html) |  |
| [term](term.html) | A normalized term that groups ontology elements |
| [transformations](transformations.html) |  |
| [type](type.html) | The type of transformation |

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
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
