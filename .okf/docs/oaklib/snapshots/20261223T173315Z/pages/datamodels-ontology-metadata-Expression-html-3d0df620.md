<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/Expression.html -->

# Class: Expression[](#class-expression "Link to this heading")

URI: [omoschema:Expression](https://w3id.org/oak/ontology-metadata/Expression)

classDiagram
class Expression
click Expression href "../Expression"
Expression <|-- ClassExpression
click ClassExpression href "../ClassExpression"
Expression <|-- PropertyExpression
click PropertyExpression href "../PropertyExpression"

## Inheritance[](#inheritance "Link to this heading")

* **Expression**

  + [ClassExpression](ClassExpression.html)
  + [PropertyExpression](PropertyExpression.html)

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |

## Mixin Usage[](#mixin-usage "Link to this heading")

| mixed into | description |
| --- | --- |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:Expression |
| native | omoschema:Expression |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: Expression
from\_schema: https://w3id.org/oak/ontology-metadata
mixin: true

```
</details>

### Induced

<details>
```yaml
name: Expression
from_schema: https://w3id.org/oak/ontology-metadata
mixin: true


```
