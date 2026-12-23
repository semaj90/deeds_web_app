<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/class-enrichment/index.html -->

# Class Enrichment Datamodel[](#class-enrichment-datamodel "Link to this heading")

A datamodel for representing the results of class enrichment on gene sets

URI: https://w3id.org/oak/class-enrichment

Name: class-enrichment

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [ClassEnrichmentConfiguration](ClassEnrichmentConfiguration.html) | configuration for search |
| [ClassEnrichmentResult](ClassEnrichmentResult.html) | A single enrichment result |
| [ClassEnrichmentResultSet](ClassEnrichmentResultSet.html) | A collection of enrichemt results |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [ancestor\_of\_more\_informative\_result](ancestor_of_more_informative_result.html) | This term is more general than a previously reported result |
| [background\_count](background_count.html) | The background count |
| [background\_total](background_total.html) | The background total |
| [class\_id](class_id.html) | The class id |
| [class\_label](class_label.html) | The class label |
| [descendant\_of\_more\_informative\_result](descendant_of_more_informative_result.html) | This term is more specific than a previously reported result |
| [direction](direction.html) | The direction of the enrichment |
| [false\_discovery\_rate](false_discovery_rate.html) | The false discovery rate |
| [fold\_enrichment](fold_enrichment.html) | The fold enrichment |
| [p\_value](p_value.html) | The p-value |
| [p\_value\_adjusted](p_value_adjusted.html) | The adjusted p-value |
| [p\_value\_cutoff](p_value_cutoff.html) | p-value cutoff for enrichment |
| [probability](probability.html) | The probability, as estimated by model-based approaches |
| [rank](rank.html) | The rank of this result |
| [results](results.html) | The enrichment results |
| [sample\_count](sample_count.html) | The number of entities in the sample with this class |
| [sample\_total](sample_total.html) | The total number of entities in the sample |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [SortFieldEnum](SortFieldEnum.html) | The field to sort by |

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
