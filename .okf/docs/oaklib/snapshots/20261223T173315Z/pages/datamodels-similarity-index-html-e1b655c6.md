<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/similarity/index.html -->

# Semantic Similarity[](#semantic-similarity "Link to this heading")

A datamodel for representing semantic similarity between terms or lists of terms.

URI: https://w3id.org/oak/similarity

Name: similarity

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [BestMatch](BestMatch.html) | None |
| [InformationContentMethod](InformationContentMethod.html) | Describes how information content (IC) scores were computed. IC scores are only comparable if they were computed using the same method. If absent, IC scores are assumed to be log2 bits computed by OAK using the ontology as the corpus. |
| [PairwiseSimilarity](PairwiseSimilarity.html) | Abstract grouping for representing individual pairwise similarities |
| [TermPairwiseSimilarity](TermPairwiseSimilarity.html) | A simple pairwise similarity between two atomic concepts/terms |
| [TermSetPairwiseSimilarity](TermSetPairwiseSimilarity.html) | A simple pairwise similarity between two sets of concepts/terms |
| [TermInfo](TermInfo.html) | None |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [ancestor\_id](ancestor_id.html) | the most recent common ancestor of the two compared entities |
| [ancestor\_information\_content](ancestor_information_content.html) | The IC of the object |
| [ancestor\_label](ancestor_label.html) | the name or label of the ancestor concept |
| [ancestor\_source](ancestor_source.html) |  |
| [average\_score](average_score.html) |  |
| [background\_count](background_count.html) | The number of items (terms or annotated entities) in the background set, i |
| [best\_score](best_score.html) |  |
| [closure\_predicates](closure_predicates.html) | The predicates used to compute the reflexive transitive closure when determin… |
| [corpus](corpus.html) | The corpus used to determine term frequencies |
| [cosine\_similarity](cosine_similarity.html) | the dot product of two node embeddings divided by the product of their length… |
| [dice\_similarity](dice_similarity.html) |  |
| [id](id.html) |  |
| [information\_content](information_content.html) | The IC is the negative log of the probability of the concept |
| [information\_content\_method](information_content_method.html) | How the information content scores in this object were computed |
| [intersection\_count](intersection_count.html) |  |
| [jaccard\_similarity](jaccard_similarity.html) | The number of concepts in the intersection divided by the number in the union |
| [label](label.html) |  |
| [match\_source](match_source.html) |  |
| [match\_source\_label](match_source_label.html) |  |
| [match\_subsumer](match_subsumer.html) |  |
| [match\_subsumer\_label](match_subsumer_label.html) |  |
| [match\_target](match_target.html) | the entity matches |
| [match\_target\_label](match_target_label.html) |  |
| [metric](metric.html) |  |
| [object\_best\_matches](object_best_matches.html) |  |
| [object\_id](object_id.html) | The second of the two entities being compared |
| [object\_information\_content](object_information_content.html) | The IC of the object |
| [object\_label](object_label.html) | the label or name for the second entity |
| [object\_source](object_source.html) | the source for the second entity |
| [object\_termset](object_termset.html) |  |
| [overlap\_coefficient](overlap_coefficient.html) |  |
| [phenodigm\_score](phenodigm_score.html) | the geometric mean of the jaccard similarity and the information content |
| [scale](scale.html) | The scale or units of the IC scores |
| [score](score.html) | Abstract base slot for different kinds of scores |
| [similarity](similarity.html) |  |
| [source](source.html) | The system or resource that computed the scores, e |
| [subject\_best\_matches](subject_best_matches.html) |  |
| [subject\_id](subject_id.html) | The first of the two entities being compared |
| [subject\_information\_content](subject_information_content.html) | The IC of the subject |
| [subject\_label](subject_label.html) | the label or name for the first entity |
| [subject\_source](subject_source.html) | the source for the first entity |
| [subject\_termset](subject_termset.html) |  |
| [subsumed\_by\_score](subsumed_by_score.html) |  |
| [subsumes\_score](subsumes_score.html) |  |
| [union\_count](union_count.html) |  |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [InformationContentCorpusEnum](InformationContentCorpusEnum.html) |  |
| [InformationContentScaleEnum](InformationContentScaleEnum.html) |  |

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
| [ItemCount](ItemCount.html) |  |
| [Jsonpath](Jsonpath.html) | A string encoding a JSON Path |
| [Jsonpointer](Jsonpointer.html) | A string encoding a JSON Pointer |
| [Ncname](Ncname.html) | Prefix part of CURIE |
| [NegativeLogValue](NegativeLogValue.html) |  |
| [Nodeidentifier](Nodeidentifier.html) | A URI, CURIE or BNODE that represents a node in a model |
| [NonNegativeFloat](NonNegativeFloat.html) |  |
| [Objectidentifier](Objectidentifier.html) | A URI or CURIE that represents an object in the model |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |
| [ZeroToOne](ZeroToOne.html) |  |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
