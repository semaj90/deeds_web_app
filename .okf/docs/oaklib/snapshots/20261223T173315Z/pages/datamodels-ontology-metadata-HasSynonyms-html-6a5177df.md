<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/HasSynonyms.html -->

# Class: HasSynonyms[](#class-hassynonyms "Link to this heading")

*a mixin for a class whose members can have synonyms*

URI: [omoschema:HasSynonyms](https://w3id.org/oak/ontology-metadata/HasSynonyms)

classDiagram
class HasSynonyms
click HasSynonyms href "../HasSynonyms"
AnnotationPropertyMixin <|-- HasSynonyms
click AnnotationPropertyMixin href "../AnnotationPropertyMixin"
HasSynonyms <|-- Term
click Term href "../Term"
HasSynonyms : alternative\_term
HasSynonyms : editor\_preferred\_term
HasSynonyms : has\_broad\_synonym
HasSynonyms : has\_exact\_synonym
HasSynonyms : has\_narrow\_synonym
HasSynonyms : has\_related\_synonym
HasSynonyms : IEDB\_alternative\_term
HasSynonyms : ISA\_alternative\_term
HasSynonyms : OBO\_foundry\_unique\_label

## Inheritance[](#inheritance "Link to this heading")

* [AnnotationPropertyMixin](AnnotationPropertyMixin.html)

  + **HasSynonyms**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [has\_exact\_synonym](has_exact_synonym.html) | \*   [LabelType](LabelType.html) |  | direct |
| [has\_narrow\_synonym](has_narrow_synonym.html) | \*   [LabelType](LabelType.html) |  | direct |
| [has\_broad\_synonym](has_broad_synonym.html) | \*   [LabelType](LabelType.html) |  | direct |
| [has\_related\_synonym](has_related_synonym.html) | \*   [LabelType](LabelType.html) |  | direct |
| [alternative\_term](alternative_term.html) | \*   [String](String.html) |  | direct |
| [ISA\_alternative\_term](ISA_alternative_term.html) | \*   [String](String.html) |  | direct |
| [IEDB\_alternative\_term](IEDB_alternative_term.html) | \*   [String](String.html) |  | direct |
| [editor\_preferred\_term](editor_preferred_term.html) | \*   [String](String.html) |  | direct |
| [OBO\_foundry\_unique\_label](OBO_foundry_unique_label.html) | \*   [String](String.html) |  | direct |

## Mixin Usage[](#mixin-usage "Link to this heading")

| mixed into | description |
| --- | --- |
| [Term](Term.html) | A NamedThing that includes classes, properties, but not ontologies |

## Comments[](#comments "Link to this heading")

* the GO-style synonym model has four distinct scopes, with additional types as annotation axioms
* the OBI synonym model is to use alternative\_term, or potentially a subproperty

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:HasSynonyms |
| native | omoschema:HasSynonyms |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: HasSynonyms
description: a mixin for a class whose members can have synonyms
comments:
- the GO-style synonym model has four distinct scopes, with additional types as annotation
axioms
- the OBI synonym model is to use alternative\_term, or potentially a subproperty
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: AnnotationPropertyMixin
mixin: true
slots:
- has\_exact\_synonym
- has\_narrow\_synonym
- has\_broad\_synonym
- has\_related\_synonym
- alternative\_term
- ISA\_alternative\_term
- IEDB\_alternative\_term
- editor\_preferred\_term
- OBO\_foundry\_unique\_label

```
</details>

### Induced

<details>
```yaml
name: HasSynonyms
description: a mixin for a class whose members can have synonyms
comments:
- the GO-style synonym model has four distinct scopes, with additional types as annotation
  axioms
- the OBI synonym model is to use alternative_term, or potentially a subproperty
from_schema: https://w3id.org/oak/ontology-metadata
is_a: AnnotationPropertyMixin
mixin: true
attributes:
  has_exact_synonym:
    name: has_exact_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: synonym
    slot_uri: oio:hasExactSynonym
    alias: has_exact_synonym
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    - Axiom
    disjoint_with:
    - label
    range: label type
    multivalued: true
  has_narrow_synonym:
    name: has_narrow_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: synonym
    slot_uri: oio:hasNarrowSynonym
    alias: has_narrow_synonym
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    range: label type
    multivalued: true
  has_broad_synonym:
    name: has_broad_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: synonym
    slot_uri: oio:hasBroadSynonym
    alias: has_broad_synonym
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    range: label type
    multivalued: true
  has_related_synonym:
    name: has_related_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    slot_uri: oio:hasRelatedSynonym
    alias: has_related_synonym
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    range: label type
    multivalued: true
  alternative_term:
    name: alternative_term
    in_subset:
    - allotrope permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - skos:altLabel
    rank: 1000
    slot_uri: IAO:0000118
    alias: alternative_term
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  ISA_alternative_term:
    name: ISA_alternative_term
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: alternative_term
    slot_uri: OBI:0001847
    alias: ISA_alternative_term
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  IEDB_alternative_term:
    name: IEDB_alternative_term
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: alternative_term
    slot_uri: OBI:9991118
    alias: IEDB_alternative_term
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  editor_preferred_term:
    name: editor_preferred_term
    in_subset:
    - obi permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: alternative_term
    slot_uri: IAO:0000111
    alias: editor_preferred_term
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true
  OBO_foundry_unique_label:
    name: OBO_foundry_unique_label
    todos:
    - add uniquekey
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: alternative_term
    slot_uri: IAO:0000589
    alias: OBO_foundry_unique_label
    owner: HasSynonyms
    domain_of:
    - HasSynonyms
    range: string
    multivalued: true


```
