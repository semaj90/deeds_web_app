<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/HasCategory.html -->

# Class: HasCategory[](#class-hascategory "Link to this heading")

URI: [omoschema:HasCategory](https://w3id.org/oak/ontology-metadata/HasCategory)

classDiagram
class HasCategory
click HasCategory href "../HasCategory"
AnnotationPropertyMixin <|-- HasCategory
click AnnotationPropertyMixin href "../AnnotationPropertyMixin"
HasCategory <|-- Term
click Term href "../Term"
HasCategory : category
HasCategory : conformsTo
HasCategory --> "\*" Thing : conformsTo
click Thing href "../Thing"
HasCategory : has\_obo\_namespace
HasCategory : in\_subset
HasCategory --> "\*" Subset : in\_subset
click Subset href "../Subset"

## Inheritance[](#inheritance "Link to this heading")

* [AnnotationPropertyMixin](AnnotationPropertyMixin.html)

  + **HasCategory**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [has\_obo\_namespace](has_obo_namespace.html) | \*   [String](String.html) |  | direct |
| [category](category.html) | 0..1   [String](String.html) |  | direct |
| [in\_subset](in_subset.html) | \*   [Subset](Subset.html) | Maps an ontology element to a subset it belongs to | direct |
| [conformsTo](conformsTo.html) | \*   [Thing](Thing.html) |  | direct |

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
| self | omoschema:HasCategory |
| native | omoschema:HasCategory |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: HasCategory
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: AnnotationPropertyMixin
mixin: true
slots:
- has\_obo\_namespace
- category
- in\_subset
- conformsTo

```
</details>

### Induced

<details>
```yaml
name: HasCategory
from_schema: https://w3id.org/oak/ontology-metadata
is_a: AnnotationPropertyMixin
mixin: true
attributes:
  has_obo_namespace:
    name: has_obo_namespace
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    slot_uri: oio:hasOBONamespace
    alias: has_obo_namespace
    owner: HasCategory
    domain_of:
    - HasCategory
    range: string
    multivalued: true
  category:
    name: category
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: biolink:category
    alias: category
    owner: HasCategory
    domain_of:
    - HasCategory
    range: string
  in_subset:
    name: in_subset
    description: Maps an ontology element to a subset it belongs to
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    slot_uri: oio:inSubset
    alias: in_subset
    owner: HasCategory
    domain_of:
    - HasCategory
    range: Subset
    multivalued: true
  conformsTo:
    name: conformsTo
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: informative_property
    slot_uri: dcterms:conformsTo
    alias: conformsTo
    owner: HasCategory
    domain_of:
    - HasCategory
    range: Thing
    multivalued: true


```
