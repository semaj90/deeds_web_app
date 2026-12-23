<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/NamedObject.html -->

# Class: NamedObject[](#class-namedobject "Link to this heading")

*Anything with an IRI*

URI: [omoschema:NamedObject](https://w3id.org/oak/ontology-metadata/NamedObject)

classDiagram
class NamedObject
click NamedObject href "../NamedObject"
Thing <|-- NamedObject
click Thing href "../Thing"
NamedObject <|-- Ontology
click Ontology href "../Ontology"
NamedObject <|-- Term
click Term href "../Term"
NamedObject : id
NamedObject : type

## Inheritance[](#inheritance "Link to this heading")

* [Thing](Thing.html)

  + **NamedObject**

    - [Ontology](Ontology.html)
    - [Term](Term.html) [ [HasSynonyms](HasSynonyms.html) [HasLifeCycle](HasLifeCycle.html) [HasProvenance](HasProvenance.html) [HasMappings](HasMappings.html) [HasCategory](HasCategory.html) [HasUserInformation](HasUserInformation.html) [HasMinimalMetadata](HasMinimalMetadata.html)]

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [id](id.html) | 1   [Uriorcurie](Uriorcurie.html) | this maps to the URI in RDF | direct |
| [type](type.html) | \*   [Uriorcurie](Uriorcurie.html) |  | [Thing](Thing.html) |

## Usages[](#usages "Link to this heading")

| used by | used in | type | used |
| --- | --- | --- | --- |
| [Axiom](Axiom.html) | [annotatedSource](annotatedSource.html) | range | [NamedObject](#) |

## Aliases[](#aliases "Link to this heading")

* named entity
* identified object
* IRI

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:NamedObject |
| native | omoschema:NamedObject |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: NamedObject
description: Anything with an IRI
from\_schema: https://w3id.org/oak/ontology-metadata
aliases:
- named entity
- identified object
- IRI
is\_a: Thing
slots:
- id

```
</details>

### Induced

<details>
```yaml
name: NamedObject
description: Anything with an IRI
from_schema: https://w3id.org/oak/ontology-metadata
aliases:
- named entity
- identified object
- IRI
is_a: Thing
attributes:
  id:
    name: id
    description: this maps to the URI in RDF
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: core_property
    identifier: true
    alias: id
    owner: NamedObject
    domain_of:
    - NamedObject
    range: uriorcurie
    required: true
  type:
    name: type
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: rdf:type
    designates_type: true
    alias: type
    owner: NamedObject
    domain_of:
    - Thing
    range: uriorcurie
    multivalued: true


```
