<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/association/index.html -->

# OAK Association Data Model[](#oak-association-data-model "Link to this heading")

A data model for representing generic associations and changes of these associations.

The core data model is broad, encompassing the W3 Open Annotation data model as well
as common ontology annotation data models using in the biosciences, such as the GAF
data model used by the Gene Ontology, and the HPOA association model used by the Human Phenotype
Ontology.

The core elements of the data model are the *subject* (the entity being described) and the *object*
(the term, descriptor, or other entity that describes some aspect of the subject).

A subject might be a biological entity such as gene, drug, disease, person, or chemical. The object is typically
a class from an ontology such as a term from GO.

URI: https://w3id.org/oak/association

Name: association

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [Any](Any.html) | None |
| [AssociationChange](AssociationChange.html) | A change object describing a change between two associations. |
| [PairwiseCoAssociation](PairwiseCoAssociation.html) | A collection of subjects co-associated with two objects |
| [ParserConfiguration](ParserConfiguration.html) | Settings that determine behavior when parsing associations. |
| [PositiveOrNegativeAssociation](PositiveOrNegativeAssociation.html) | None |
| [Association](Association.html) | A generic association between a thing (subject) and another thing (object). |
| [NegatedAssociation](NegatedAssociation.html) | A negated association between a thing (subject) and another thing (object). |
| [PropertyValue](PropertyValue.html) | A generic tag-value that can be associated with an association. |
| [RollupGroup](RollupGroup.html) | None |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [aggregator\_knowledge\_source](aggregator_knowledge_source.html) | The knowledge source that aggregated the association |
| [associations](associations.html) | A collection of associations |
| [associations\_for\_subjects\_in\_common](associations_for_subjects_in_common.html) |  |
| [closure\_delta](closure_delta.html) |  |
| [closure\_information\_content\_delta](closure_information_content_delta.html) |  |
| [closure\_predicates](closure_predicates.html) | The set of predicates used to determine if the new association object is a sp… |
| [comments](comments.html) | Comments about the association |
| [core\_triple](core_triple.html) | A grouping slot for the core subject-predicate-object triple |
| [creation\_date](creation_date.html) | The date the association was created |
| [date](date.html) | The date the association was created or last updated |
| [denormalized\_slot](denormalized_slot.html) | denormalized slots are for models that follow a denormalized data model |
| [diff\_slot](diff_slot.html) | A mixin for any paired slot that pertains to an association diff |
| [evidence\_type](evidence_type.html) | The type of evidence supporting the association |
| [group\_object](group_object.html) | An ontology entity that is the ancestor of the objects in the group’s |
| [include\_association\_attributes](include_association_attributes.html) | If true, then the parser will include non S/P/O properties as additional attr… |
| [is\_creation](is_creation.html) |  |
| [is\_deletion](is_deletion.html) |  |
| [is\_generalization](is_generalization.html) | True if the association was inferred to become more general (based on closure… |
| [is\_migration](is_migration.html) | if the object (e |
| [is\_specialization](is_specialization.html) | True if the association was inferred to become more specific (based on closur… |
| [modification\_date](modification_date.html) | The date the association was last modified |
| [negated](negated.html) | True if the association is negated - i |
| [new\_date](new_date.html) | The date of the new association |
| [new\_object](new_object.html) | The object (e |
| [new\_predicate](new_predicate.html) | If the association diff is a change in predicate, this is the predicate on th… |
| [number\_subject\_unique\_to\_entity1](number_subject_unique_to_entity1.html) |  |
| [number\_subject\_unique\_to\_entity2](number_subject_unique_to_entity2.html) |  |
| [number\_subjects\_in\_common](number_subjects_in_common.html) |  |
| [number\_subjects\_in\_union](number_subjects_in_union.html) |  |
| [object](object.html) | An ontology entity that is associated with the subject |
| [object1](object1.html) |  |
| [object1\_label](object1_label.html) |  |
| [object2](object2.html) |  |
| [object2\_label](object2_label.html) |  |
| [object\_closure](object_closure.html) | The set of objects that are related to the object of the association via the … |
| [object\_closure\_label](object_closure_label.html) | The set of objects that are related to the object of the association via the … |
| [object\_label](object_label.html) | The label of the ontology entity that is associated with the subject |
| [old\_date](old_date.html) | The date of the old association |
| [old\_object](old_object.html) | The object (e |
| [old\_object\_obsolete](old_object_obsolete.html) | if the object (e |
| [old\_predicate](old_predicate.html) | If the association diff is a change in predicate, this is the predicate on th… |
| [original\_object](original_object.html) | The original object of the association prior to normalization |
| [original\_predicate](original_predicate.html) | The original subject of the association prior to normalization |
| [original\_subject](original_subject.html) | The original subject of the association prior to normalization |
| [predicate](predicate.html) | The type of relationship between the subject and object |
| [predicate\_label](predicate_label.html) | The label of the type of relationship between the subject and object |
| [preserve\_negated\_associations](preserve_negated_associations.html) | If true, then the parser will keep negated associations in the output |
| [primary\_knowledge\_source](primary_knowledge_source.html) | The primary knowledge source for the association |
| [property\_values](property_values.html) | Arbitrary key-value pairs with additional information about the association |
| [proportion\_entity1\_subjects\_in\_entity2](proportion_entity1_subjects_in_entity2.html) |  |
| [proportion\_entity2\_subjects\_in\_entity1](proportion_entity2_subjects_in_entity1.html) |  |
| [proportion\_subjects\_in\_common](proportion_subjects_in_common.html) |  |
| [publication\_is\_added](publication_is_added.html) | True if the publication was not present in the old association set (and prese… |
| [publication\_is\_deleted](publication_is_deleted.html) | True if the publication is not present in the new association set (and presen… |
| [publications](publications.html) | The publications that support the association |
| [sub\_groups](sub_groups.html) | Container for groups within a rollup group |
| [subject](subject.html) | The thing which the association is about |
| [subject\_closure](subject_closure.html) | The set of subjects that are related to the subject of the association via th… |
| [subject\_closure\_label](subject_closure_label.html) | The set of subjects that are related to the subject of the association via th… |
| [subject\_label](subject_label.html) | The label of the thing which the association is about |
| [subjects\_in\_common](subjects_in_common.html) |  |
| [summary\_group](summary_group.html) | The field used to group an association diff summary |
| [supporting\_objects](supporting_objects.html) | The objects that support the association |
| [value\_or\_object](value_or_object.html) |  |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |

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
