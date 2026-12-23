<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/HasUserInformation.html -->

# Class: HasUserInformation[](#class-hasuserinformation "Link to this heading")

URI: [omoschema:HasUserInformation](https://w3id.org/oak/ontology-metadata/HasUserInformation)

classDiagram
class HasUserInformation
click HasUserInformation href "../HasUserInformation"
AnnotationPropertyMixin <|-- HasUserInformation
click AnnotationPropertyMixin href "../AnnotationPropertyMixin"
HasUserInformation <|-- Term
click Term href "../Term"
HasUserInformation : comment
HasUserInformation : curator\_note
HasUserInformation : depicted\_by
HasUserInformation --> "\*" Image : depicted\_by
click Image href "../Image"
HasUserInformation : example\_of\_usage
HasUserInformation : has\_curation\_status
HasUserInformation : image
HasUserInformation --> "0..1" Thing : image
click Thing href "../Thing"
HasUserInformation : page
HasUserInformation : seeAlso
HasUserInformation --> "\*" Thing : seeAlso
click Thing href "../Thing"

## Inheritance[](#inheritance "Link to this heading")

* [AnnotationPropertyMixin](AnnotationPropertyMixin.html)

  + **HasUserInformation**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [comment](comment.html) | \*   [String](String.html) |  | direct |
| [seeAlso](seeAlso.html) | \*   [Thing](Thing.html) |  | direct |
| [image](image.html) | 0..1   [Thing](Thing.html) |  | direct |
| [example\_of\_usage](example_of_usage.html) | \*   [String](String.html) |  | direct |
| [curator\_note](curator_note.html) | \*   [String](String.html) |  | direct |
| [has\_curation\_status](has_curation_status.html) | 0..1   [String](String.html) |  | direct |
| [depicted\_by](depicted_by.html) | \*   [Image](Image.html) |  | direct |
| [page](page.html) | \*   [String](String.html) |  | direct |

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
| self | omoschema:HasUserInformation |
| native | omoschema:HasUserInformation |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: HasUserInformation
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: AnnotationPropertyMixin
mixin: true
slots:
- comment
- seeAlso
- image
- example\_of\_usage
- curator\_note
- has\_curation\_status
- depicted\_by
- page

```
</details>

### Induced

<details>
```yaml
name: HasUserInformation
from_schema: https://w3id.org/oak/ontology-metadata
is_a: AnnotationPropertyMixin
mixin: true
attributes:
  comment:
    name: comment
    comments:
    - in obo format, a term cannot have more than one comment
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: rdfs:comment
    alias: comment
    owner: HasUserInformation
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
    owner: HasUserInformation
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
    owner: HasUserInformation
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
    owner: HasUserInformation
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
    owner: HasUserInformation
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
    owner: HasUserInformation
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
    owner: HasUserInformation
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
    owner: HasUserInformation
    domain_of:
    - HasUserInformation
    range: string
    multivalued: true


```
