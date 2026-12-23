<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/PropertyExpression.html -->

# Class: PropertyExpression[](#class-propertyexpression "Link to this heading")

URI: [omoschema:PropertyExpression](https://w3id.org/oak/ontology-metadata/PropertyExpression)

classDiagram
class PropertyExpression
click PropertyExpression href "../PropertyExpression"
Expression <|-- PropertyExpression
click Expression href "../Expression"
PropertyExpression <|-- ObjectProperty
click ObjectProperty href "../ObjectProperty"
PropertyExpression : disjointWith

## Inheritance[](#inheritance "Link to this heading")

* [Expression](Expression.html)

  + **PropertyExpression**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [disjointWith](disjointWith.html) | \*   [String](String.html) |  | direct |

## Mixin Usage[](#mixin-usage "Link to this heading")

| mixed into | description |
| --- | --- |
| [ObjectProperty](ObjectProperty.html) | A property that connects two objects in logical axioms |

## Usages[](#usages "Link to this heading")

| used by | used in | type | used |
| --- | --- | --- | --- |
| [Restriction](Restriction.html) | [onProperty](onProperty.html) | range | [PropertyExpression](#) |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:PropertyExpression |
| native | omoschema:PropertyExpression |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: PropertyExpression
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: Expression
mixin: true
slots:
- disjointWith

```
</details>

### Induced

<details>
```yaml
name: PropertyExpression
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
    owner: PropertyExpression
    domain_of:
    - ClassExpression
    - PropertyExpression
    range: string
    multivalued: true


```
