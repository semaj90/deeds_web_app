<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/HasProvenance.html -->

# Class: HasProvenance[](#class-hasprovenance "Link to this heading")

URI: [omoschema:HasProvenance](https://w3id.org/oak/ontology-metadata/HasProvenance)

classDiagram
class HasProvenance
click HasProvenance href "../HasProvenance"
AnnotationPropertyMixin <|-- HasProvenance
click AnnotationPropertyMixin href "../AnnotationPropertyMixin"
HasProvenance <|-- Term
click Term href "../Term"
HasProvenance : contributor
HasProvenance --> "\*" Agent : contributor
click Agent href "../Agent"
HasProvenance : created
HasProvenance : created\_by
HasProvenance : creation\_date
HasProvenance : creator
HasProvenance --> "\*" Agent : creator
click Agent href "../Agent"
HasProvenance : date
HasProvenance : definition\_source
HasProvenance : editor\_note
HasProvenance : imported\_from
HasProvenance --> "\*" NamedIndividual : imported\_from
click NamedIndividual href "../NamedIndividual"
HasProvenance : isDefinedBy
HasProvenance --> "0..1" Ontology : isDefinedBy
click Ontology href "../Ontology"
HasProvenance : ontology\_term\_requester
HasProvenance : term\_editor
HasProvenance : term\_tracker\_item

## Inheritance[](#inheritance "Link to this heading")

* [AnnotationPropertyMixin](AnnotationPropertyMixin.html)

  + **HasProvenance**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [created\_by](created_by.html) | 0..1   [String](String.html) |  | direct |
| [creation\_date](creation_date.html) | \*   [String](String.html) |  | direct |
| [contributor](contributor.html) | \*   [Agent](Agent.html) |  | direct |
| [creator](creator.html) | \*   [Agent](Agent.html) |  | direct |
| [created](created.html) | 0..1   [String](String.html) | when the term came into being | direct |
| [date](date.html) | \*   [String](String.html) | when the term was updated | direct |
| [isDefinedBy](isDefinedBy.html) | 0..1   [Ontology](Ontology.html) |  | direct |
| [editor\_note](editor_note.html) | \*   [NarrativeText](NarrativeText.html) |  | direct |
| [term\_editor](term_editor.html) | \*   [String](String.html) |  | direct |
| [definition\_source](definition_source.html) | \*   [String](String.html) |  | direct |
| [ontology\_term\_requester](ontology_term_requester.html) | 0..1   [String](String.html) |  | direct |
| [imported\_from](imported_from.html) | \*   [NamedIndividual](NamedIndividual.html) |  | direct |
| [term\_tracker\_item](term_tracker_item.html) | \*   [String](String.html) |  | direct |

## Mixin Usage[](#mixin-usage "Link to this heading")

| mixed into | description |
| --- | --- |
| [Term](Term.html) | A NamedThing that includes classes, properties, but not ontologies |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:HasProvenance |
| native | omoschema:HasProvenance |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: HasProvenance
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: AnnotationPropertyMixin
mixin: true
slots:
- created\_by
- creation\_date
- contributor
- creator
- created
- date
- isDefinedBy
- editor\_note
- term\_editor
- definition\_source
- ontology\_term\_requester
- imported\_from
- term\_tracker\_item

```
</details>

### Induced

<details>
```yaml
name: HasProvenance
from_schema: https://w3id.org/oak/ontology-metadata
is_a: AnnotationPropertyMixin
mixin: true
attributes:
  created_by:
    name: created_by
    deprecated: proposed obsoleted by OMO group 2022-04-12
    from_schema: https://w3id.org/oak/ontology-metadata
    deprecated_element_has_exact_replacement: creator
    rank: 1000
    is_a: provenance_property
    slot_uri: oio:created_by
    alias: created_by
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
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
    owner: HasProvenance
    domain_of:
    - HasProvenance
    range: string
    multivalued: true


```
