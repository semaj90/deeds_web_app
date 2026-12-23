<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/text-annotator/index.html -->

# Text Annotator Datamodel[](#text-annotator-datamodel "Link to this heading")

A datamodel for representing the results of textual named entity recognition annotation results. This draws upon both SSSOM and https://www.w3.org/TR/annotation-model/

URI: https://w3id.org/oak/text\_annotator

Name: text-annotator

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [HasSpan](HasSpan.html) | None |
| [TextAnnotation](TextAnnotation.html) | An individual text annotation |
| [TextAnnotationConfiguration](TextAnnotationConfiguration.html) | configuration for search |
| [TextAnnotationResultSet](TextAnnotationResultSet.html) | A collection of annotation results |
| [TextualElement](TextualElement.html) | None |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [annotations](annotations.html) | all annotations |
| [categories](categories.html) | A list of named entity categories to include |
| [confidence](confidence.html) |  |
| [id](id.html) |  |
| [include\_aliases](include_aliases.html) | If true, then the aliases (synonyms) of the matched entity are included in th… |
| [info](info.html) |  |
| [is\_longest\_match](is_longest_match.html) |  |
| [limit](limit.html) | The maximum number of annotations to return |
| [match\_string](match_string.html) |  |
| [match\_type](match_type.html) |  |
| [matches\_whole\_text](matches_whole_text.html) | If true, then only grounding is performed, and the entire text is used as the… |
| [model](model.html) | The name of the model to use for annotation |
| [object\_aliases](object_aliases.html) |  |
| [object\_categories](object_categories.html) |  |
| [object\_id](object_id.html) |  |
| [object\_label](object_label.html) |  |
| [object\_source](object_source.html) |  |
| [parent\_document](parent_document.html) |  |
| [predicate\_id](predicate_id.html) |  |
| [source\_text](source_text.html) |  |
| [sources](sources.html) |  |
| [subject\_end](subject_end.html) |  |
| [subject\_label](subject_label.html) | The portion of the subject text that is matched, ranging from subject\_start t… |
| [subject\_source](subject_source.html) |  |
| [subject\_start](subject_start.html) |  |
| [subject\_text\_id](subject_text_id.html) |  |
| [text](text.html) |  |
| [token\_exclusion\_list](token_exclusion_list.html) | A list of tokens to exclude from the annotation process |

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
| [Position](Position.html) |  |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
