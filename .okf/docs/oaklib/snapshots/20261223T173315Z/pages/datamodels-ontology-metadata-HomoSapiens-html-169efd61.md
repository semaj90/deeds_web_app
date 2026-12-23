<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/HomoSapiens.html -->

# Class: HomoSapiens[](#class-homosapiens "Link to this heading")

*An individual human being*

URI: [NCBITaxon:9606](http://purl.obolibrary.org/obo/NCBITaxon_9606)

classDiagram
class HomoSapiens
click HomoSapiens href "../HomoSapiens"
NamedIndividual <|-- HomoSapiens
click NamedIndividual href "../NamedIndividual"
HomoSapiens : alternative\_term
HomoSapiens : broadMatch
HomoSapiens --> "\*" Thing : broadMatch
click Thing href "../Thing"
HomoSapiens : category
HomoSapiens : closeMatch
HomoSapiens --> "\*" Thing : closeMatch
click Thing href "../Thing"
HomoSapiens : comment
HomoSapiens : conformsTo
HomoSapiens --> "\*" Thing : conformsTo
click Thing href "../Thing"
HomoSapiens : consider
HomoSapiens --> "\*" Any : consider
click Any href "../Any"
HomoSapiens : contributor
HomoSapiens --> "\*" Agent : contributor
click Agent href "../Agent"
HomoSapiens : created
HomoSapiens : created\_by
HomoSapiens : creation\_date
HomoSapiens : creator
HomoSapiens --> "\*" Agent : creator
click Agent href "../Agent"
HomoSapiens : curator\_note
HomoSapiens : database\_cross\_reference
HomoSapiens : date
HomoSapiens : definition
HomoSapiens : definition\_source
HomoSapiens : depicted\_by
HomoSapiens --> "\*" Image : depicted\_by
click Image href "../Image"
HomoSapiens : deprecated
HomoSapiens : editor\_note
HomoSapiens : editor\_preferred\_term
HomoSapiens : exactMatch
HomoSapiens --> "\*" Thing : exactMatch
click Thing href "../Thing"
HomoSapiens : example\_of\_usage
HomoSapiens : excluded\_from\_QC\_check
HomoSapiens --> "0..1" Thing : excluded\_from\_QC\_check
click Thing href "../Thing"
HomoSapiens : excluded\_subClassOf
HomoSapiens --> "\*" Class : excluded\_subClassOf
click Class href "../Class"
HomoSapiens : excluded\_synonym
HomoSapiens : has\_alternative\_id
HomoSapiens : has\_broad\_synonym
HomoSapiens : has\_curation\_status
HomoSapiens : has\_exact\_synonym
HomoSapiens : has\_narrow\_synonym
HomoSapiens : has\_obo\_namespace
HomoSapiens : has\_obsolescence\_reason
HomoSapiens : has\_related\_synonym
HomoSapiens : id
HomoSapiens : IEDB\_alternative\_term
HomoSapiens : image
HomoSapiens --> "0..1" Thing : image
click Thing href "../Thing"
HomoSapiens : imported\_from
HomoSapiens --> "\*" NamedIndividual : imported\_from
click NamedIndividual href "../NamedIndividual"
HomoSapiens : in\_subset
HomoSapiens --> "\*" Subset : in\_subset
click Subset href "../Subset"
HomoSapiens : ISA\_alternative\_term
HomoSapiens : isDefinedBy
HomoSapiens --> "0..1" Ontology : isDefinedBy
click Ontology href "../Ontology"
HomoSapiens : label
HomoSapiens : narrowMatch
HomoSapiens --> "\*" Thing : narrowMatch
click Thing href "../Thing"
HomoSapiens : OBO\_foundry\_unique\_label
HomoSapiens : ontology\_term\_requester
HomoSapiens : page
HomoSapiens : seeAlso
HomoSapiens --> "\*" Thing : seeAlso
click Thing href "../Thing"
HomoSapiens : should\_conform\_to
HomoSapiens --> "0..1" Thing : should\_conform\_to
click Thing href "../Thing"
HomoSapiens : term\_editor
HomoSapiens : term\_replaced\_by
HomoSapiens --> "0..1" Any : term\_replaced\_by
click Any href "../Any"
HomoSapiens : term\_tracker\_item
HomoSapiens : type

## Inheritance[](#inheritance "Link to this heading")

* [Thing](Thing.html)

  + [NamedObject](NamedObject.html)

    - [Term](Term.html) [ [HasSynonyms](HasSynonyms.html) [HasLifeCycle](HasLifeCycle.html) [HasProvenance](HasProvenance.html) [HasMappings](HasMappings.html) [HasCategory](HasCategory.html) [HasUserInformation](HasUserInformation.html) [HasMinimalMetadata](HasMinimalMetadata.html)]

      * [NamedIndividual](NamedIndividual.html)

        + **HomoSapiens**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [has\_exact\_synonym](has_exact_synonym.html) | \*   [LabelType](LabelType.html) |  | [HasSynonyms](HasSynonyms.html) |
| [has\_narrow\_synonym](has_narrow_synonym.html) | \*   [LabelType](LabelType.html) |  | [HasSynonyms](HasSynonyms.html) |
| [has\_broad\_synonym](has_broad_synonym.html) | \*   [LabelType](LabelType.html) |  | [HasSynonyms](HasSynonyms.html) |
| [has\_related\_synonym](has_related_synonym.html) | \*   [LabelType](LabelType.html) |  | [HasSynonyms](HasSynonyms.html) |
| [alternative\_term](alternative_term.html) | \*   [String](String.html) |  | [HasSynonyms](HasSynonyms.html) |
| [ISA\_alternative\_term](ISA_alternative_term.html) | \*   [String](String.html) |  | [HasSynonyms](HasSynonyms.html) |
| [IEDB\_alternative\_term](IEDB_alternative_term.html) | \*   [String](String.html) |  | [HasSynonyms](HasSynonyms.html) |
| [editor\_preferred\_term](editor_preferred_term.html) | \*   [String](String.html) |  | [HasSynonyms](HasSynonyms.html) |
| [OBO\_foundry\_unique\_label](OBO_foundry_unique_label.html) | \*   [String](String.html) |  | [HasSynonyms](HasSynonyms.html) |
| [deprecated](deprecated.html) | 0..1   [Boolean](Boolean.html) |  | [HasLifeCycle](HasLifeCycle.html) |
| [has\_obsolescence\_reason](has_obsolescence_reason.html) | 0..1   [String](String.html) |  | [HasLifeCycle](HasLifeCycle.html) |
| [term\_replaced\_by](term_replaced_by.html) | 0..1   [Any](Any.html) |  | [HasLifeCycle](HasLifeCycle.html) |
| [consider](consider.html) | \*   [Any](Any.html) |  | [HasLifeCycle](HasLifeCycle.html) |
| [has\_alternative\_id](has_alternative_id.html) | \*   [Uriorcurie](Uriorcurie.html) | Relates a live term to a deprecated ID that was merged in | [HasLifeCycle](HasLifeCycle.html) |
| [excluded\_from\_QC\_check](excluded_from_QC_check.html) | 0..1   [Thing](Thing.html) |  | [HasLifeCycle](HasLifeCycle.html) |
| [excluded\_subClassOf](excluded_subClassOf.html) | \*   [Class](Class.html) |  | [HasLifeCycle](HasLifeCycle.html) |
| [excluded\_synonym](excluded_synonym.html) | \*   [String](String.html) |  | [HasLifeCycle](HasLifeCycle.html) |
| [should\_conform\_to](should_conform_to.html) | 0..1   [Thing](Thing.html) |  | [HasLifeCycle](HasLifeCycle.html) |
| [created\_by](created_by.html) | 0..1   [String](String.html) |  | [HasProvenance](HasProvenance.html) |
| [creation\_date](creation_date.html) | \*   [String](String.html) |  | [HasProvenance](HasProvenance.html) |
| [contributor](contributor.html) | \*   [Agent](Agent.html) |  | [HasProvenance](HasProvenance.html) |
| [creator](creator.html) | \*   [Agent](Agent.html) |  | [HasProvenance](HasProvenance.html) |
| [created](created.html) | 0..1   [String](String.html) | when the term came into being | [HasProvenance](HasProvenance.html) |
| [date](date.html) | \*   [String](String.html) | when the term was updated | [HasProvenance](HasProvenance.html) |
| [isDefinedBy](isDefinedBy.html) | 0..1   [Ontology](Ontology.html) |  | [HasProvenance](HasProvenance.html) |
| [editor\_note](editor_note.html) | \*   [NarrativeText](NarrativeText.html) |  | [HasProvenance](HasProvenance.html) |
| [term\_editor](term_editor.html) | \*   [String](String.html) |  | [HasProvenance](HasProvenance.html) |
| [definition\_source](definition_source.html) | \*   [String](String.html) |  | [HasProvenance](HasProvenance.html) |
| [ontology\_term\_requester](ontology_term_requester.html) | 0..1   [String](String.html) |  | [HasProvenance](HasProvenance.html) |
| [imported\_from](imported_from.html) | \*   [NamedIndividual](NamedIndividual.html) |  | [HasProvenance](HasProvenance.html) |
| [term\_tracker\_item](term_tracker_item.html) | \*   [String](String.html) |  | [HasProvenance](HasProvenance.html) |
| [broadMatch](broadMatch.html) | \*   [Thing](Thing.html) |  | [HasMappings](HasMappings.html) |
| [closeMatch](closeMatch.html) | \*   [Thing](Thing.html) |  | [HasMappings](HasMappings.html) |
| [exactMatch](exactMatch.html) | \*   [Thing](Thing.html) |  | [HasMappings](HasMappings.html) |
| [narrowMatch](narrowMatch.html) | \*   [Thing](Thing.html) |  | [HasMappings](HasMappings.html) |
| [database\_cross\_reference](database_cross_reference.html) | \*   [CURIELiteral](CURIELiteral.html) |  | [HasMappings](HasMappings.html) |
| [has\_obo\_namespace](has_obo_namespace.html) | \*   [String](String.html) |  | [HasCategory](HasCategory.html) |
| [category](category.html) | 0..1   [String](String.html) |  | [HasCategory](HasCategory.html) |
| [in\_subset](in_subset.html) | \*   [Subset](Subset.html) | Maps an ontology element to a subset it belongs to | [HasCategory](HasCategory.html) |
| [conformsTo](conformsTo.html) | \*   [Thing](Thing.html) |  | [HasCategory](HasCategory.html) |
| [comment](comment.html) | \*   [String](String.html) |  | [HasUserInformation](HasUserInformation.html) |
| [seeAlso](seeAlso.html) | \*   [Thing](Thing.html) |  | [HasUserInformation](HasUserInformation.html) |
| [image](image.html) | 0..1   [Thing](Thing.html) |  | [HasUserInformation](HasUserInformation.html) |
| [example\_of\_usage](example_of_usage.html) | \*   [String](String.html) |  | [HasUserInformation](HasUserInformation.html) |
| [curator\_note](curator_note.html) | \*   [String](String.html) |  | [HasUserInformation](HasUserInformation.html) |
| [has\_curation\_status](has_curation_status.html) | 0..1   [String](String.html) |  | [HasUserInformation](HasUserInformation.html) |
| [depicted\_by](depicted_by.html) | \*   [Image](Image.html) |  | [HasUserInformation](HasUserInformation.html) |
| [page](page.html) | \*   [String](String.html) |  | [HasUserInformation](HasUserInformation.html) |
| [label](label.html) | 0..1   [LabelType](LabelType.html) |  | [HasMinimalMetadata](HasMinimalMetadata.html) |
| [definition](definition.html) | \*   [NarrativeText](NarrativeText.html) |  | [HasMinimalMetadata](HasMinimalMetadata.html) |
| [id](id.html) | 1   [Uriorcurie](Uriorcurie.html) | this maps to the URI in RDF | [NamedObject](NamedObject.html) |
| [type](type.html) | \*   [Uriorcurie](Uriorcurie.html) |  | [Thing](Thing.html) |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Valid ID Prefixes[](#valid-id-prefixes "Link to this heading")

Instances of this class *should* have identifiers with one of the following prefixes:

* orcid

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | NCBITaxon:9606 |
| native | omoschema:HomoSapiens |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: HomoSapiens
id\_prefixes:
- orcid
description: An individual human being
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: NamedIndividual
slot\_usage:
id:
name: id
pattern: ^orcid:.\*
class\_uri: NCBITaxon:9606

```
</details>

### Induced

<details>
```yaml
name: HomoSapiens
id_prefixes:
- orcid
description: An individual human being
from_schema: https://w3id.org/oak/ontology-metadata
is_a: NamedIndividual
slot_usage:
  id:
    name: id
    pattern: ^orcid:.*
attributes:
  has_exact_synonym:
    name: has_exact_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: synonym
    slot_uri: oio:hasExactSynonym
    alias: has_exact_synonym
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    - Axiom
    disjoint_with:
    - label
    range: label type
    multivalued: true
  has_narrow_synonym:
    name: has_narrow_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: synonym
    slot_uri: oio:hasNarrowSynonym
    alias: has_narrow_synonym
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    range: label type
    multivalued: true
  has_broad_synonym:
    name: has_broad_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: synonym
    slot_uri: oio:hasBroadSynonym
    alias: has_broad_synonym
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    range: label type
    multivalued: true
  has_related_synonym:
    name: has_related_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    slot_uri: oio:hasRelatedSynonym
    alias: has_related_synonym
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    range: label type
    multivalued: true
  alternative_term:
    name: alternative_term
    in_subset:
    - allotrope permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - skos:altLabel
    rank: 1000
    slot_uri: IAO:0000118
    alias: alternative_term
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  ISA_alternative_term:
    name: ISA_alternative_term
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: alternative_term
    slot_uri: OBI:0001847
    alias: ISA_alternative_term
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  IEDB_alternative_term:
    name: IEDB_alternative_term
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: alternative_term
    slot_uri: OBI:9991118
    alias: IEDB_alternative_term
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  editor_preferred_term:
    name: editor_preferred_term
    in_subset:
    - obi permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: alternative_term
    slot_uri: IAO:0000111
    alias: editor_preferred_term
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  OBO_foundry_unique_label:
    name: OBO_foundry_unique_label
    todos:
    - add uniquekey
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: alternative_term
    slot_uri: IAO:0000589
    alias: OBO_foundry_unique_label
    owner: HomoSapiens
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  deprecated:
    name: deprecated
    in_subset:
    - allotrope permitted profile
    - go permitted profile
    - obi permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    aliases:
    - is obsolete
    rank: 1000
    is_a: obsoletion_related_property
    domain: ObsoleteAspect
    slot_uri: owl:deprecated
    alias: deprecated
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: boolean
  has_obsolescence_reason:
    name: has_obsolescence_reason
    todos:
    - restrict range
    comments:
    - '{''RULE'': ''subject must be deprecated''}'
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: obsoletion_related_property
    domain: ObsoleteAspect
    slot_uri: IAO:0000231
    alias: has_obsolescence_reason
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: string
  term_replaced_by:
    name: term_replaced_by
    comments:
    - '{''RULE'': ''subject must be deprecated''}'
    in_subset:
    - go permitted profile
    - obi permitted profile
    - allotrope permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - dcterms:isReplacedBy
    rank: 1000
    is_a: obsoletion_related_property
    domain: ObsoleteAspect
    slot_uri: IAO:0100001
    alias: term_replaced_by
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: Any
  consider:
    name: consider
    comments:
    - '{''RULE'': ''subject must be deprecated''}'
    in_subset:
    - go permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: obsoletion_related_property
    domain: ObsoleteAspect
    slot_uri: oio:consider
    alias: consider
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: Any
    multivalued: true
  has_alternative_id:
    name: has_alternative_id
    description: Relates a live term to a deprecated ID that was merged in
    deprecated: This is deprecated as it is redundant with the inverse replaced_by
      triple
    comments:
    - '{''RULE'': ''object must NOT be deprecated''}'
    in_subset:
    - go permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    see_also:
    - https://github.com/owlcs/owlapi/issues/317
    rank: 1000
    is_a: obsoletion_related_property
    domain: NotObsoleteAspect
    slot_uri: oio:hasAlternativeId
    alias: has_alternative_id
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: uriorcurie
    multivalued: true
  excluded_from_QC_check:
    name: excluded_from_QC_check
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: excluded_axiom
    alias: excluded_from_QC_check
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: Thing
  excluded_subClassOf:
    name: excluded_subClassOf
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: excluded_axiom
    alias: excluded_subClassOf
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: Class
    multivalued: true
  excluded_synonym:
    name: excluded_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - skos:hiddenSynonym
    rank: 1000
    is_a: excluded_axiom
    alias: excluded_synonym
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: string
    multivalued: true
  should_conform_to:
    name: should_conform_to
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: excluded_axiom
    alias: should_conform_to
    owner: HomoSapiens
    domain_of:
    - HasLifeCycle
    range: Thing
  created_by:
    name: created_by
    deprecated: proposed obsoleted by OMO group 2022-04-12
    from_schema: https://w3id.org/oak/ontology-metadata
    deprecated_element_has_exact_replacement: creator
    rank: 1000
    is_a: provenance_property
    slot_uri: oio:created_by
    alias: created_by
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    - Axiom
    range: string
  creation_date:
    name: creation_date
    deprecated: proposed obsoleted by OMO group 2022-04-12
    todos:
    - restrict range
    from_schema: https://w3id.org/oak/ontology-metadata
    deprecated_element_has_exact_replacement: created
    rank: 1000
    is_a: provenance_property
    slot_uri: oio:creation_date
    alias: creation_date
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: string
    multivalued: true
  contributor:
    name: contributor
    from_schema: https://w3id.org/oak/ontology-metadata
    close_mappings:
    - prov:wasAttributedTo
    rank: 1000
    is_a: provenance_property
    slot_uri: dcterms:contributor
    alias: contributor
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: Agent
    multivalued: true
    structured_pattern:
      syntax: '{orcid_regex}'
      interpolated: true
      partial_match: false
  creator:
    name: creator
    from_schema: https://w3id.org/oak/ontology-metadata
    close_mappings:
    - prov:wasAttributedTo
    rank: 1000
    is_a: provenance_property
    slot_uri: dcterms:creator
    alias: creator
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    - Ontology
    range: Agent
    multivalued: true
    structured_pattern:
      syntax: '{orcid_regex}'
      interpolated: true
      partial_match: false
  created:
    name: created
    description: when the term came into being
    from_schema: https://w3id.org/oak/ontology-metadata
    close_mappings:
    - pav:createdOn
    rank: 1000
    is_a: provenance_property
    slot_uri: dcterms:created
    alias: created
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    - Ontology
    range: string
    multivalued: false
  date:
    name: date
    description: when the term was updated
    from_schema: https://w3id.org/oak/ontology-metadata
    close_mappings:
    - pav:authoredOn
    rank: 1000
    is_a: provenance_property
    slot_uri: dcterms:date
    alias: date
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: string
    multivalued: true
  isDefinedBy:
    name: isDefinedBy
    from_schema: https://w3id.org/oak/ontology-metadata
    close_mappings:
    - pav:importedFrom
    - dcterms:publisher
    rank: 1000
    slot_uri: rdfs:isDefinedBy
    alias: isDefinedBy
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: Ontology
  editor_note:
    name: editor_note
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: provenance_property
    slot_uri: IAO:0000116
    alias: editor_note
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: narrative text
    multivalued: true
  term_editor:
    name: term_editor
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: provenance_property
    slot_uri: IAO:0000117
    alias: term_editor
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: string
    multivalued: true
  definition_source:
    name: definition_source
    todos:
    - restrict range
    in_subset:
    - obi permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: provenance_property
    slot_uri: IAO:0000119
    alias: definition_source
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: string
    multivalued: true
  ontology_term_requester:
    name: ontology_term_requester
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: provenance_property
    slot_uri: IAO:0000234
    alias: ontology_term_requester
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: string
  imported_from:
    name: imported_from
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: provenance_property
    slot_uri: IAO:0000412
    alias: imported_from
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: NamedIndividual
    multivalued: true
  term_tracker_item:
    name: term_tracker_item
    todos:
    - restrict range
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: provenance_property
    slot_uri: IAO:0000233
    alias: term_tracker_item
    owner: HomoSapiens
    domain_of:
    - HasProvenance
    range: string
    multivalued: true
  broadMatch:
    name: broadMatch
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: match
    slot_uri: skos:broadMatch
    alias: broadMatch
    owner: HomoSapiens
    domain_of:
    - HasMappings
    range: Thing
    multivalued: true
  closeMatch:
    name: closeMatch
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: match
    slot_uri: skos:closeMatch
    alias: closeMatch
    owner: HomoSapiens
    domain_of:
    - HasMappings
    range: Thing
    multivalued: true
  exactMatch:
    name: exactMatch
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: match
    slot_uri: skos:exactMatch
    alias: exactMatch
    owner: HomoSapiens
    domain_of:
    - HasMappings
    range: Thing
    multivalued: true
  narrowMatch:
    name: narrowMatch
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: match
    slot_uri: skos:narrowMatch
    alias: narrowMatch
    owner: HomoSapiens
    domain_of:
    - HasMappings
    range: Thing
    multivalued: true
  database_cross_reference:
    name: database_cross_reference
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: match
    slot_uri: oio:hasDbXref
    alias: database_cross_reference
    owner: HomoSapiens
    domain_of:
    - HasMappings
    - Axiom
    range: CURIELiteral
    multivalued: true
  has_obo_namespace:
    name: has_obo_namespace
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    slot_uri: oio:hasOBONamespace
    alias: has_obo_namespace
    owner: HomoSapiens
    domain_of:
    - HasCategory
    range: string
    multivalued: true
  category:
    name: category
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: biolink:category
    alias: category
    owner: HomoSapiens
    domain_of:
    - HasCategory
    range: string
  in_subset:
    name: in_subset
    description: Maps an ontology element to a subset it belongs to
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    slot_uri: oio:inSubset
    alias: in_subset
    owner: HomoSapiens
    domain_of:
    - HasCategory
    range: Subset
    multivalued: true
  conformsTo:
    name: conformsTo
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: dcterms:conformsTo
    alias: conformsTo
    owner: HomoSapiens
    domain_of:
    - HasCategory
    range: Thing
    multivalued: true
  comment:
    name: comment
    comments:
    - in obo format, a term cannot have more than one comment
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: rdfs:comment
    alias: comment
    owner: HomoSapiens
    domain_of:
    - HasUserInformation
    - Ontology
    - Axiom
    range: string
    multivalued: true
  seeAlso:
    name: seeAlso
    todos:
    - restrict range
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    slot_uri: rdfs:seeAlso
    alias: seeAlso
    owner: HomoSapiens
    domain_of:
    - HasUserInformation
    - Axiom
    range: Thing
    multivalued: true
  image:
    name: image
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: sdo:image
    alias: image
    owner: HomoSapiens
    domain_of:
    - HasUserInformation
    range: Thing
  example_of_usage:
    name: example_of_usage
    in_subset:
    - allotrope permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - skos:example
    rank: 1000
    is_a: informative_property
    slot_uri: IAO:0000112
    alias: example_of_usage
    owner: HomoSapiens
    domain_of:
    - HasUserInformation
    range: string
    multivalued: true
  curator_note:
    name: curator_note
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: provenance_property
    slot_uri: IAO:0000232
    alias: curator_note
    owner: HomoSapiens
    domain_of:
    - HasUserInformation
    range: string
    multivalued: true
  has_curation_status:
    name: has_curation_status
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: IAO:0000114
    alias: has_curation_status
    owner: HomoSapiens
    domain_of:
    - HasUserInformation
    range: string
  depicted_by:
    name: depicted_by
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: foaf:depicted_by
    alias: depicted_by
    owner: HomoSapiens
    domain_of:
    - HasUserInformation
    range: Image
    multivalued: true
  page:
    name: page
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: foaf:page
    alias: page
    owner: HomoSapiens
    domain_of:
    - HasUserInformation
    range: string
    multivalued: true
  label:
    name: label
    comments:
    - SHOULD follow OBO label guidelines
    - MUST be unique within an ontology
    - SHOULD be unique across OBO
    in_subset:
    - allotrope required profile
    - go required profile
    - obi required profile
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - skos:prefLabel
    rank: 1000
    is_a: core_property
    slot_uri: rdfs:label
    alias: label
    owner: HomoSapiens
    domain_of:
    - HasMinimalMetadata
    - Axiom
    range: label type
    multivalued: false
  definition:
    name: definition
    comments:
    - SHOULD be in Aristotelian (genus-differentia) form
    in_subset:
    - allotrope required profile
    - go required profile
    - obi required profile
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - skos:definition
    rank: 1000
    is_a: core_property
    slot_uri: IAO:0000115
    alias: definition
    owner: HomoSapiens
    domain_of:
    - HasMinimalMetadata
    range: narrative text
    multivalued: true
  id:
    name: id
    description: this maps to the URI in RDF
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: core_property
    identifier: true
    alias: id
    owner: HomoSapiens
    domain_of:
    - NamedObject
    range: uriorcurie
    required: true
    pattern: ^orcid:.*
  type:
    name: type
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: rdf:type
    designates_type: true
    alias: type
    owner: HomoSapiens
    domain_of:
    - Thing
    range: uriorcurie
    multivalued: true
class_uri: NCBITaxon:9606


```
