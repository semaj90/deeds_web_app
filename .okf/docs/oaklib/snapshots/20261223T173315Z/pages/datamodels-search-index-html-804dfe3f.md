<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/search/index.html -->

# search datamodel[](#search-datamodel "Link to this heading")

A datamodel for representing a search configuration and results.

This is intended to provide a unified layer over both:

* (a) how searches are *parameterized*
* (b) the structure of search *results*.

The scope is any kind of service that provides search over *named entities*, including ontology concepts. It is not intended to cover generic
search results, e.g. google search, although parts could be generalized for this purpose.

URI: https://w3id.org/oak/search-datamodel

Name: search-datamodel

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [ComplexQuery](ComplexQuery.html) | None |
| [PathExpression](PathExpression.html) | A path query |
| [SearchBaseConfiguration](SearchBaseConfiguration.html) | A user-specified configuration that determines how a particular search operation works |
| [SearchResult](SearchResult.html) | An individual search result |
| [SearchResultSet](SearchResultSet.html) | None |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [all\_of](all_of.html) |  |
| [any\_of](any_of.html) |  |
| [atom](atom.html) |  |
| [categories](categories.html) | categories that should be matched |
| [configuration](configuration.html) |  |
| [cursor](cursor.html) | when the number of search results exceed the limit this can be used to iterat… |
| [force\_case\_insensitive](force_case_insensitive.html) | force case insensitive matching |
| [graph\_predicates](graph_predicates.html) |  |
| [include\_obsoletes\_in\_results](include_obsoletes_in_results.html) |  |
| [is\_complete](is_complete.html) |  |
| [is\_fuzzy](is_fuzzy.html) |  |
| [is\_partial](is_partial.html) | allows matches where the search term is a subset of the full span |
| [limit](limit.html) | the maximum number of search results to be returned in one batch |
| [matches\_full\_search\_term](matches_full_search_term.html) | Does the matched field match the full string |
| [none\_of](none_of.html) |  |
| [object\_id](object_id.html) | The CURIE of the matched term |
| [object\_label](object_label.html) | The label/name of the matched term |
| [object\_match\_field](object_match_field.html) | The field/property in which the match was found |
| [object\_source](object_source.html) | The ontology or other source that contains the matched term |
| [object\_source\_version](object_source_version.html) | Version IRI or version string of the source of the object term |
| [path\_to](path_to.html) |  |
| [properties](properties.html) | determines which properties are searched over |
| [rank](rank.html) | For relevancy-ranked results, this indicates the relevancy, with low numbers … |
| [result\_count](result_count.html) |  |
| [results](results.html) |  |
| [search\_term](search_term.html) |  |
| [search\_terms](search_terms.html) | An individual search term |
| [snippet](snippet.html) | shows how the field was matched |
| [syntax](syntax.html) | Determines how the search term is interpreted |
| [traversal](traversal.html) |  |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [BooleanOperator](BooleanOperator.html) |  |
| [GraphFunction](GraphFunction.html) |  |
| [SearchProperty](SearchProperty.html) | A property that can be searched on |
| [SearchTermSyntax](SearchTermSyntax.html) |  |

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
| [SearchTerm](SearchTerm.html) |  |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
