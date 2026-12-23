<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/HasMappings.html -->

# Class: HasMappings[](#class-hasmappings "Link to this heading")

URI: [omoschema:HasMappings](https://w3id.org/oak/ontology-metadata/HasMappings)

classDiagram
class HasMappings
click HasMappings href "../HasMappings"
AnnotationPropertyMixin <|-- HasMappings
click AnnotationPropertyMixin href "../AnnotationPropertyMixin"
HasMappings <|-- Term
click Term href "../Term"
HasMappings : broadMatch
HasMappings --> "\*" Thing : broadMatch
click Thing href "../Thing"
HasMappings : closeMatch
HasMappings --> "\*" Thing : closeMatch
click Thing href "../Thing"
HasMappings : database\_cross\_reference
HasMappings : exactMatch
HasMappings --> "\*" Thing : exactMatch
click Thing href "../Thing"
HasMappings : narrowMatch
HasMappings --> "\*" Thing : narrowMatch
click Thing href "../Thing"

## Inheritance[](#inheritance "Link to this heading")

* [AnnotationPropertyMixin](AnnotationPropertyMixin.html)

  + **HasMappings**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [broadMatch](broadMatch.html) | \*   [Thing](Thing.html) |  | direct |
| [closeMatch](closeMatch.html) | \*   [Thing](Thing.html) |  | direct |
| [exactMatch](exactMatch.html) | \*   [Thing](Thing.html) |  | direct |
| [narrowMatch](narrowMatch.html) | \*   [Thing](Thing.html) |  | direct |
| [database\_cross\_reference](database_cross_reference.html) | \*   [CURIELiteral](CURIELiteral.html) |  | direct |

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
| self | omoschema:HasMappings |
| native | omoschema:HasMappings |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: HasMappings
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: AnnotationPropertyMixin
mixin: true
slots:
- broadMatch
- closeMatch
- exactMatch
- narrowMatch
- database\_cross\_reference

```
</details>

### Induced

<details>
```yaml
name: HasMappings
from_schema: https://w3id.org/oak/ontology-metadata
is_a: AnnotationPropertyMixin
mixin: true
attributes:
  broadMatch:
    name: broadMatch
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: match
    slot_uri: skos:broadMatch
    alias: broadMatch
    owner: HasMappings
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
    owner: HasMappings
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
    owner: HasMappings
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
    owner: HasMappings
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
    owner: HasMappings
    domain_of:
    - HasMappings
    - Axiom
    range: CURIELiteral
    multivalued: true


```
