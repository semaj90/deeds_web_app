<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/summary-statistics/index.html -->

# Summary Statistics Datamodel[](#summary-statistics-datamodel "Link to this heading")

A datamodel for reports on data

URI: https://w3id.org/oak/summary\_statistics

Name: summary-statistics

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [Agent](Agent.html) | An agent |
| [ChangeTypeStatistic](ChangeTypeStatistic.html) | statistics for a particular kind of diff |
| [ContributorRole](ContributorRole.html) | A role that a contributor can have |
| [ContributorStatistics](ContributorStatistics.html) | Statistics for a contributor |
| [FacetedCount](FacetedCount.html) | Counts broken down by a facet |
| [Ontology](Ontology.html) | An ontology |
| [SummaryStatisticsCalculationActivity](SummaryStatisticsCalculationActivity.html) | An activity that calculates summary statistics for an ontology |
| [SummaryStatisticsReport](SummaryStatisticsReport.html) | abstract base class for all summary statistics reports |
| [GroupedStatistics](GroupedStatistics.html) | summary statistics for the entire resource |
| [UngroupedStatistics](UngroupedStatistics.html) | A summary statistics report object |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [acted\_on\_behalf\_of](acted_on_behalf_of.html) | the agent that the activity acted on behalf of |
| [agents](agents.html) | Agents that contributed to the report |
| [annotation\_property\_count](annotation_property_count.html) | Number of annotation properties (metadata properties) in the ontology or subs… |
| [anonymous\_class\_expression\_count](anonymous_class_expression_count.html) | Number of anonymous class expressions in the ontology or subset |
| [anonymous\_individual\_count](anonymous_individual_count.html) | Number of anonymous individuals in the ontology or subset |
| [change\_summary](change_summary.html) | Summary of changes between two versions of an ontology |
| [class\_count](class_count.html) | Number of classes in the ontology or subset |
| [class\_count\_by\_category](class_count_by_category.html) | Number of classes grouped by category in the ontology or subset |
| [class\_count\_by\_subset](class_count_by_subset.html) | Number of classes grouped by subset (slim, value set) in the ontology or subs… |
| [class\_count\_with\_text\_definitions](class_count_with_text_definitions.html) | Number of classes with text definitions in the ontology or subset |
| [class\_count\_without\_text\_definitions](class_count_without_text_definitions.html) | Number of classes without text definitions in the ontology or subset |
| [class\_statistic\_group](class_statistic_group.html) |  |
| [compared\_with](compared_with.html) | For diffs, the ontologies being compared against |
| [contributor\_id](contributor_id.html) | the contributor |
| [contributor\_name](contributor_name.html) | the name of the contributor |
| [contributor\_summary](contributor_summary.html) |  |
| [count\_statistic](count_statistic.html) |  |
| [datatype\_property\_count](datatype_property_count.html) | Number of datatype properties in the ontology or subset |
| [deprecated\_class\_count](deprecated_class_count.html) | Number of deprecated (obsoleted) classes in the ontology or subset |
| [deprecated\_object\_property\_count](deprecated_object_property_count.html) | Number of deprecated (obsoleted) object properties in the ontology or subset |
| [description](description.html) | a description of the resource |
| [description\_logic\_profile](description_logic_profile.html) | Description logic profile (e |
| [distinct\_synonym\_count](distinct_synonym_count.html) | Number of distinct synonym strings in the ontology or subset |
| [edge\_count\_by\_predicate](edge_count_by_predicate.html) | Number of edges grouped by predicate in the ontology or subset |
| [ended\_at\_time](ended_at_time.html) | the time at which the activity ended |
| [entailed\_edge\_count\_by\_predicate](entailed_edge_count_by_predicate.html) | Number of entailed (includes indirect) edges grouped by predicate in the onto… |
| [equivalent\_classes\_axiom\_count](equivalent_classes_axiom_count.html) | Number of equivalent classes axioms in the ontology or subset |
| [facet](facet.html) | the facet used to group the counts |
| [filtered\_count](filtered_count.html) | the number of items in the facet |
| [id](id.html) | Unique handle for this report |
| [individual\_count](individual_count.html) | Number of individuals (named and anonymous) in the ontology or subset |
| [individual\_statistic\_group](individual_statistic_group.html) |  |
| [label](label.html) | the label for the agent |
| [mapping\_count](mapping_count.html) | Number of mappings (including xrefs) in the ontology or subset |
| [mapping\_statement\_count\_by\_object\_source](mapping_statement_count_by_object_source.html) | Number of mappings grouped by object\_source (prefix of external vocabulary) i… |
| [mapping\_statement\_count\_by\_predicate](mapping_statement_count_by_predicate.html) | Number of mappings grouped by predicate (e |
| [mapping\_statement\_count\_subject\_by\_object\_source](mapping_statement_count_subject_by_object_source.html) | Number of distinct subject entities grouped by object\_source (prefix of exter… |
| [merged\_class\_count](merged_class_count.html) | Number of merged classes (obsoletions with merge reason) in the ontology or s… |
| [metadata\_statistic\_group](metadata_statistic_group.html) |  |
| [named\_individual\_count](named_individual_count.html) | Number of named individuals in the ontology or subset |
| [non\_deprecated\_class\_count](non_deprecated_class_count.html) | Number of non-deprecated (non-obsoleted) classes in the ontology or subset |
| [non\_deprecated\_object\_property\_count](non_deprecated_object_property_count.html) | Number of non-deprecated (non-obsoleted) object properties in the ontology or… |
| [normalization\_comments](normalization_comments.html) | if contributor name normalization was applied, provide details here |
| [object\_property\_count](object_property_count.html) | Number of object properties (relations) in the ontology or subset |
| [ontologies](ontologies.html) | Ontology for which the statistics are computed |
| [ontology\_count](ontology_count.html) | Number of ontologies (including imports) for the ontology or subset |
| [owl\_axiom\_count](owl_axiom_count.html) | Number of OWL axioms in the ontology or subset |
| [owl\_statistic\_group](owl_statistic_group.html) |  |
| [partitions](partitions.html) | statistics grouped by a particular property |
| [prefix](prefix.html) | the prefix for the ontology |
| [property\_count](property_count.html) | Number of properties in the ontology or subset |
| [property\_statistic\_group](property_statistic_group.html) |  |
| [rdf\_triple\_count](rdf_triple_count.html) | Number of RDF triples in the ontology or subset |
| [role\_counts](role_counts.html) |  |
| [started\_at\_time](started_at_time.html) | the time at which the activity started |
| [subclass\_of\_axiom\_count](subclass_of_axiom_count.html) | Number of subclass axioms in the ontology or subset |
| [subset\_count](subset_count.html) | Number of distinct subsets (slims, value sets) in the ontology or subset |
| [synonym\_statement\_count](synonym_statement_count.html) | Number of synonym statements (assertions) in the ontology or subset |
| [synonym\_statement\_count\_by\_predicate](synonym_statement_count_by_predicate.html) | Number of synonym statements (assertions) grouped by predicate (scope) in the… |
| [title](title.html) | the title of the resource |
| [unsatisfiable\_class\_count](unsatisfiable_class_count.html) | Number of unsatisfiable classes in the ontology or subset |
| [untyped\_entity\_count](untyped_entity_count.html) | Number of entities whose type could not be determined in the ontology or subs… |
| [version](version.html) | the version of the resource |
| [version\_info](version_info.html) | the version info of the resource |
| [was\_associated\_with](was_associated_with.html) | the agent that was associated with the activity |
| [was\_generated\_by](was_generated_by.html) | The process that generated the report |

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
