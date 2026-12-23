<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/Anonymous.html -->

# Class: Anonymous[](#class-anonymous "Link to this heading")

*Abstract root class for all anonymous (non-named; lacking an identifier) expressions*

* **NOTE**: this is an abstract class and should not be instantiated directly

URI: [omoschema:Anonymous](https://w3id.org/oak/ontology-metadata/Anonymous)

classDiagram
class Anonymous
click Anonymous href "../Anonymous"
Anonymous <|-- AnonymousClassExpression
click AnonymousClassExpression href "../AnonymousClassExpression"

## Inheritance[](#inheritance "Link to this heading")

* **Anonymous**

  + [AnonymousClassExpression](AnonymousClassExpression.html)

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:Anonymous |
| native | omoschema:Anonymous |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: Anonymous
description: Abstract root class for all anonymous (non-named; lacking an identifier)
expressions
from\_schema: https://w3id.org/oak/ontology-metadata
abstract: true

```
</details>

### Induced

<details>
```yaml
name: Anonymous
description: Abstract root class for all anonymous (non-named; lacking an identifier)
  expressions
from_schema: https://w3id.org/oak/ontology-metadata
abstract: true


```
