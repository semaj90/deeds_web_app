<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/taxon-constraints/index.html -->

# Taxon Constraints Reporting Datamodel[](#taxon-constraints-reporting-datamodel "Link to this heading")

A datamodel for representing inferred and asserted taxon constraints.

URI: https://w3id.org/oak/taxon\_constraints

Name: taxon-constraints

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [TaxonConstraint](TaxonConstraint.html) | An individual taxon constraint |
| [Term](Term.html) | An ontology term. In this model this is either the SubjectTerm of a taxon constraint, or an actual taxon |
| [PredicateTerm](PredicateTerm.html) | A term that represents a relationship type |
| [SubjectTerm](SubjectTerm.html) | A term that is the subject of a taxon constraint. Typically comes from ontologies like GO, UBERON, CL, … |
| [Taxon](Taxon.html) | A term that represents a taxonomic group, may be at species level of a higher level |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [asserted](asserted.html) | holds if the constraint is asserted in the source ontology, rather than infer… |
| [candidate](candidate.html) | true if this is a proposed candidate constraint |
| [comments](comments.html) |  |
| [contradicted\_by](contradicted_by.html) | If the taxon constraint conflicts with another, then this is the set of taxo… |
| [description](description.html) | A description of the term |
| [evolutionary](evolutionary.html) | holds if the constraint is an evolutionary statement |
| [id](id.html) | the OBO CURIE for the term |
| [label](label.html) | the human readable name or label of the term |
| [never\_in](never_in.html) | Points to a taxon constraint that states the SubjectTerm is NEVER found in a … |
| [only\_in](only_in.html) | Points to a taxon constraint that states the SubjectTerm is ONLY found in a t… |
| [predicate](predicate.html) | The relationship type for the constraint (e |
| [predicates](predicates.html) | The predicates that connect the subject term to the via\_terms |
| [present\_in](present_in.html) | The term MAY be in the specified taxon, or a descendant of that taxon |
| [present\_in\_ancestor\_of](present_in_ancestor_of.html) |  |
| [redundant](redundant.html) | True if this is redundant within the set of constraints of the same type (nev… |
| [redundant\_with](redundant_with.html) | If the taxon constraint is redundant, then this is the set of taxon constrain… |
| [redundant\_with\_only\_in](redundant_with_only_in.html) | True for never in constraints that are subsumed by an only in |
| [sources](sources.html) |  |
| [subject](subject.html) | The term to which the constraint applies |
| [taxon](taxon.html) | The taxon which this constraint is about |
| [unsatisfiable](unsatisfiable.html) | If true then some combination of taxon constraints plus ontology lead to cont… |
| [via\_terms](via_terms.html) | For inferred taxon constraints, this is the term or terms that have the taxon… |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [ConfigurationOption](ConfigurationOption.html) |  |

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
