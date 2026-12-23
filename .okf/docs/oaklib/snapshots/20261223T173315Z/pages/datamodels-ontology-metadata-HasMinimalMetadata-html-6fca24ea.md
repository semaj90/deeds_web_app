<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/HasMinimalMetadata.html -->

# Class: HasMinimalMetadata[](#class-hasminimalmetadata "Link to this heading")

*Absolute minimum metadata model*

URI: [omoschema:HasMinimalMetadata](https://w3id.org/oak/ontology-metadata/HasMinimalMetadata)

classDiagram
class HasMinimalMetadata
click HasMinimalMetadata href "../HasMinimalMetadata"
AnnotationPropertyMixin <|-- HasMinimalMetadata
click AnnotationPropertyMixin href "../AnnotationPropertyMixin"
HasMinimalMetadata <|-- Term
click Term href "../Term"
HasMinimalMetadata : definition
HasMinimalMetadata : label

## Inheritance[](#inheritance "Link to this heading")

* [AnnotationPropertyMixin](AnnotationPropertyMixin.html)

  + **HasMinimalMetadata**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [label](label.html) | 0..1   [LabelType](LabelType.html) |  | direct |
| [definition](definition.html) | \*   [NarrativeText](NarrativeText.html) |  | direct |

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
| self | omoschema:HasMinimalMetadata |
| native | omoschema:HasMinimalMetadata |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: HasMinimalMetadata
description: Absolute minimum metadata model
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: AnnotationPropertyMixin
mixin: true
slots:
- label
- definition

```
</details>

### Induced

<details>
```yaml
name: HasMinimalMetadata
description: Absolute minimum metadata model
from_schema: https://w3id.org/oak/ontology-metadata
is_a: AnnotationPropertyMixin
mixin: true
attributes:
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
    owner: HasMinimalMetadata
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
    owner: HasMinimalMetadata
    domain_of:
    - HasMinimalMetadata
    range: narrative text
    multivalued: true


```
