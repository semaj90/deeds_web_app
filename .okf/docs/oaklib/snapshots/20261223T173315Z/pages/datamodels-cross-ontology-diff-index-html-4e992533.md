<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/cross-ontology-diff/index.html -->

# Cross-Ontology Diff[](#cross-ontology-diff "Link to this heading")

A datamodel for representing the results of relational diffs across a pair of ontologies connected by mappings

URI: https://w3id.org/oak/cross-ontology-diff

Name: cross-ontology-diff

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [RelationalDiff](RelationalDiff.html) | A relational diff expresses the difference between an edge in one ontology, and an edge (or lack of edge) in |
| another ontology (or a different version of the same ontology). The diff is from the perspective of one |  |
| ontology (the one on the “left” side). |  |

For every edge in the left ontology, the subject and object are mapped to the right ontology.
If mappings cannot be found then the diff is categorized as missing mappings.
The predicate is also mapped, with the reflexivity assumption.

for every mapped subject and object pair (the “right” subject and object), the entailed relationship
is examined to determine if it consistent with the left predicate.

```
left_object    <--- mapped to ---> right_object
   ^                                  ^
   |                                  |
   |                                  |
   | left                             | right
   | predicate                        | predicate
   |                                  |
   |                                  |
left_subject   <--- mapped to ---> right_subject

```

The above figure gives hows the basic structure. Classification of the edge is done from the perspective
of the left edge. |
| [StructureDiffResultSet](StructureDiffResultSet.html) | A collection of relational diff results |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [category](category.html) | Each match (or lack of match) is placed into exactly one category |
| [is\_functional](is_functional.html) | Maps to exactly one thing |
| [label](label.html) | human readable label |
| [left\_object\_id](left_object_id.html) | The object (parent) of the source/left edge |
| [left\_object\_is\_functional](left_object_is_functional.html) | True if an object mapping is present, and maps uniquely within the same ontol… |
| [left\_object\_label](left_object_label.html) | The name of the object (parent) of the source/left edge |
| [left\_predicate\_id](left_predicate_id.html) | The predicate (relation) of the source/left edge |
| [left\_predicate\_label](left_predicate_label.html) | The name of the predicate of the source/left edge |
| [left\_side](left_side.html) | The first ontology is arbitrarily designated the left side |
| [left\_source](left_source.html) | Ontology source for left entities |
| [left\_subject\_id](left_subject_id.html) | The subject (child) of the source/left edge |
| [left\_subject\_is\_functional](left_subject_is_functional.html) | True if a subject mapping is present, and maps uniquely within the same ontol… |
| [left\_subject\_label](left_subject_label.html) | The name of the subject (child) of the source/left edge |
| [object](object.html) | The object node on left or right side |
| [object\_mapping\_cardinality](object_mapping_cardinality.html) | The mapping cardinality of the object pair |
| [object\_mapping\_predicate](object_mapping_predicate.html) | The mapping predicate that holds between left\_object\_id and right\_object\_id |
| [predicate](predicate.html) | The relationship type between subject and object on left or right side |
| [results](results.html) | all differences between a pair of ontologies |
| [right\_intermediate\_ids](right_intermediate_ids.html) |  |
| [right\_object\_id](right_object_id.html) | The object (parent) of the matched/right edge, if matchable |
| [right\_object\_label](right_object_label.html) | The name of the object (parent) of the matched/right edge, if matchable |
| [right\_predicate\_ids](right_predicate_ids.html) | \* If the match type is consistent, then all consistent predicates |
| [right\_predicate\_labels](right_predicate_labels.html) | The names corresponding to the right\_predicate\_ids |
| [right\_side](right_side.html) | The second ontology is arbitrarily designated the right side |
| [right\_source](right_source.html) | Ontology source for right entities |
| [right\_subject\_id](right_subject_id.html) | The subject (child) of the matched/right edge, if matchable |
| [right\_subject\_label](right_subject_label.html) | The name of the subject (child) of the matched/right edge, if matchable |
| [side](side.html) | left or right side |
| [subject](subject.html) | The child node on left or right side |
| [subject\_mapping\_cardinality](subject_mapping_cardinality.html) | The mapping cardinality of the subject pair |
| [subject\_mapping\_predicate](subject_mapping_predicate.html) | The mapping predicate that holds between left\_subject\_id and right\_subject\_id |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [DiffCategory](DiffCategory.html) | Category of the cross-ontology diff, from the perspective of the left-hand ed… |
| [MappingCardinalityEnum](MappingCardinalityEnum.html) |  |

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
| [EntityReference](EntityReference.html) | A reference to a mapped entity |
| [Float](Float.html) | A real number that conforms to the xsd:float specification |
| [Integer](Integer.html) | An integer |
| [Jsonpath](Jsonpath.html) | A string encoding a JSON Path |
| [Jsonpointer](Jsonpointer.html) | A string encoding a JSON Pointer |
| [Label](Label.html) | A string that is used as a human-readable label |
| [Ncname](Ncname.html) | Prefix part of CURIE |
| [Nodeidentifier](Nodeidentifier.html) | A URI, CURIE or BNODE that represents a node in a model |
| [Objectidentifier](Objectidentifier.html) | A URI or CURIE that represents an object in the model |
| [Source](Source.html) | The name of an ontology that acts as a source |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
