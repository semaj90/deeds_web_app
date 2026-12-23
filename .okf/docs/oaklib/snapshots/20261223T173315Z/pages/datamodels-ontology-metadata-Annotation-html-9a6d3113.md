<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/Annotation.html -->

# Class: Annotation[](#class-annotation "Link to this heading")

*A reified property-object pair*

URI: [omoschema:Annotation](https://w3id.org/oak/ontology-metadata/Annotation)

classDiagram
class Annotation
click Annotation href "../Annotation"
Annotation : object
Annotation : predicate

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [predicate](predicate.html) | 0..1   [String](String.html) |  | direct |
| [object](object.html) | 0..1   [String](String.html) |  | direct |

## Usages[](#usages "Link to this heading")

| used by | used in | type | used |
| --- | --- | --- | --- |
| [Axiom](Axiom.html) | [annotations](annotations.html) | range | [Annotation](#) |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:Annotation |
| native | omoschema:Annotation |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: Annotation
description: A reified property-object pair
from\_schema: https://w3id.org/oak/ontology-metadata
attributes:
predicate:
name: predicate
from\_schema: https://w3id.org/oak/ontology-metadata
domain\_of:
- Annotation
relational\_role: PREDICATE
object:
name: object
from\_schema: https://w3id.org/oak/ontology-metadata
domain\_of:
- Annotation
relational\_role: OBJECT
represents\_relationship: true

```
</details>

### Induced

<details>
```yaml
name: Annotation
description: A reified property-object pair
from_schema: https://w3id.org/oak/ontology-metadata
attributes:
  predicate:
    name: predicate
    from_schema: https://w3id.org/oak/ontology-metadata
    alias: predicate
    owner: Annotation
    domain_of:
    - Annotation
    relational_role: PREDICATE
    range: string
  object:
    name: object
    from_schema: https://w3id.org/oak/ontology-metadata
    alias: object
    owner: Annotation
    domain_of:
    - Annotation
    relational_role: OBJECT
    range: string
represents_relationship: true


```
