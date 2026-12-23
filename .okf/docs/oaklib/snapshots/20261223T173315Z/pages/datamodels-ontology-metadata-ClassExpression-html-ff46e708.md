<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/ClassExpression.html -->

# Class: ClassExpression[](#class-classexpression "Link to this heading")

URI: [omoschema:ClassExpression](https://w3id.org/oak/ontology-metadata/ClassExpression)

classDiagram
class ClassExpression
click ClassExpression href "../ClassExpression"
Expression <|-- ClassExpression
click Expression href "../Expression"
ClassExpression <|-- Class
click Class href "../Class"
ClassExpression <|-- Restriction
click Restriction href "../Restriction"
ClassExpression : cardinality
ClassExpression : complementOf
ClassExpression : disjointWith
ClassExpression : equivalentClass
ClassExpression --> "\*" ClassExpression : equivalentClass
click ClassExpression href "../ClassExpression"
ClassExpression : intersectionOf
ClassExpression --> "0..1" ClassExpression : intersectionOf
click ClassExpression href "../ClassExpression"
ClassExpression : oneOf
ClassExpression --> "0..1" ClassExpression : oneOf
click ClassExpression href "../ClassExpression"
ClassExpression : subClassOf
ClassExpression --> "\*" ClassExpression : subClassOf
click ClassExpression href "../ClassExpression"
ClassExpression : unionOf

## Inheritance[](#inheritance "Link to this heading")

* [Expression](Expression.html)

  + **ClassExpression**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [disjointWith](disjointWith.html) | \*   [String](String.html) |  | direct |
| [equivalentClass](equivalentClass.html) | \*   [ClassExpression](#) |  | direct |
| [intersectionOf](intersectionOf.html) | 0..1   [ClassExpression](#) |  | direct |
| [subClassOf](subClassOf.html) | \*   [ClassExpression](#) |  | direct |
| [cardinality](cardinality.html) | 0..1   [String](String.html) |  | direct |
| [complementOf](complementOf.html) | 0..1   [String](String.html) |  | direct |
| [oneOf](oneOf.html) | 0..1   [ClassExpression](#) |  | direct |
| [unionOf](unionOf.html) | 0..1   [String](String.html) |  | direct |

## Mixin Usage[](#mixin-usage "Link to this heading")

| mixed into | description |
| --- | --- |
| [Class](Class.html) |  |
| [Restriction](Restriction.html) |  |

## Usages[](#usages "Link to this heading")

| used by | used in | type | used |
| --- | --- | --- | --- |
| [Class](Class.html) | [equivalentClass](equivalentClass.html) | range | [ClassExpression](#) |
| [Class](Class.html) | [intersectionOf](intersectionOf.html) | range | [ClassExpression](#) |
| [Class](Class.html) | [oneOf](oneOf.html) | range | [ClassExpression](#) |
| [Restriction](Restriction.html) | [equivalentClass](equivalentClass.html) | range | [ClassExpression](#) |
| [Restriction](Restriction.html) | [intersectionOf](intersectionOf.html) | range | [ClassExpression](#) |
| [Restriction](Restriction.html) | [subClassOf](subClassOf.html) | range | [ClassExpression](#) |
| [Restriction](Restriction.html) | [oneOf](oneOf.html) | range | [ClassExpression](#) |
| [ClassExpression](#) | [equivalentClass](equivalentClass.html) | range | [ClassExpression](#) |
| [ClassExpression](#) | [intersectionOf](intersectionOf.html) | range | [ClassExpression](#) |
| [ClassExpression](#) | [subClassOf](subClassOf.html) | range | [ClassExpression](#) |
| [ClassExpression](#) | [oneOf](oneOf.html) | range | [ClassExpression](#) |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:ClassExpression |
| native | omoschema:ClassExpression |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: ClassExpression
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: Expression
mixin: true
slots:
- disjointWith
- equivalentClass
- intersectionOf
- subClassOf
- cardinality
- complementOf
- oneOf
- unionOf

```
</details>

### Induced

<details>
```yaml
name: ClassExpression
from_schema: https://w3id.org/oak/ontology-metadata
is_a: Expression
mixin: true
attributes:
  disjointWith:
    name: disjointWith
    todos:
    - restrict range
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: owl:disjointWith
    alias: disjointWith
    owner: ClassExpression
    domain_of:
    - ClassExpression
    - PropertyExpression
    range: string
    multivalued: true
  equivalentClass:
    name: equivalentClass
    todos:
    - restrict range
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    mixins:
    - match_aspect
    slot_uri: owl:equivalentClass
    alias: equivalentClass
    owner: ClassExpression
    domain_of:
    - ClassExpression
    range: ClassExpression
    multivalued: true
  intersectionOf:
    name: intersectionOf
    todos:
    - restrict range
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: owl:intersectionOf
    alias: intersectionOf
    owner: ClassExpression
    domain_of:
    - ClassExpression
    range: ClassExpression
  subClassOf:
    name: subClassOf
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: rdfs:subClassOf
    alias: subClassOf
    owner: ClassExpression
    domain_of:
    - ClassExpression
    range: ClassExpression
    multivalued: true
  cardinality:
    name: cardinality
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: owl:cardinality
    alias: cardinality
    owner: ClassExpression
    domain_of:
    - ClassExpression
    range: string
  complementOf:
    name: complementOf
    todos:
    - restrict range
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: owl:complementOf
    alias: complementOf
    owner: ClassExpression
    domain_of:
    - ClassExpression
    range: string
  oneOf:
    name: oneOf
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: owl:oneOf
    alias: oneOf
    owner: ClassExpression
    domain_of:
    - ClassExpression
    range: ClassExpression
  unionOf:
    name: unionOf
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: owl:unionOf
    alias: unionOf
    owner: ClassExpression
    domain_of:
    - ClassExpression
    range: string


```
