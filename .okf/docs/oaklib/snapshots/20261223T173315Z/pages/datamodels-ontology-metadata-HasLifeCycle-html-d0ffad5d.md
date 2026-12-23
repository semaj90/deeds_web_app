<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/HasLifeCycle.html -->

# Class: HasLifeCycle[](#class-haslifecycle "Link to this heading")

URI: [omoschema:HasLifeCycle](https://w3id.org/oak/ontology-metadata/HasLifeCycle)

classDiagram
class HasLifeCycle
click HasLifeCycle href "../HasLifeCycle"
AnnotationPropertyMixin <|-- HasLifeCycle
click AnnotationPropertyMixin href "../AnnotationPropertyMixin"
HasLifeCycle <|-- Term
click Term href "../Term"
HasLifeCycle : consider
HasLifeCycle --> "\*" Any : consider
click Any href "../Any"
HasLifeCycle : deprecated
HasLifeCycle : excluded\_from\_QC\_check
HasLifeCycle --> "0..1" Thing : excluded\_from\_QC\_check
click Thing href "../Thing"
HasLifeCycle : excluded\_subClassOf
HasLifeCycle --> "\*" Class : excluded\_subClassOf
click Class href "../Class"
HasLifeCycle : excluded\_synonym
HasLifeCycle : has\_alternative\_id
HasLifeCycle : has\_obsolescence\_reason
HasLifeCycle : should\_conform\_to
HasLifeCycle --> "0..1" Thing : should\_conform\_to
click Thing href "../Thing"
HasLifeCycle : term\_replaced\_by
HasLifeCycle --> "0..1" Any : term\_replaced\_by
click Any href "../Any"

## Inheritance[](#inheritance "Link to this heading")

* [AnnotationPropertyMixin](AnnotationPropertyMixin.html)

  + **HasLifeCycle**

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [deprecated](deprecated.html) | 0..1   [Boolean](Boolean.html) |  | direct |
| [has\_obsolescence\_reason](has_obsolescence_reason.html) | 0..1   [String](String.html) |  | direct |
| [term\_replaced\_by](term_replaced_by.html) | 0..1   [Any](Any.html) |  | direct |
| [consider](consider.html) | \*   [Any](Any.html) |  | direct |
| [has\_alternative\_id](has_alternative_id.html) | \*   [Uriorcurie](Uriorcurie.html) | Relates a live term to a deprecated ID that was merged in | direct |
| [excluded\_from\_QC\_check](excluded_from_QC_check.html) | 0..1   [Thing](Thing.html) |  | direct |
| [excluded\_subClassOf](excluded_subClassOf.html) | \*   [Class](Class.html) |  | direct |
| [excluded\_synonym](excluded_synonym.html) | \*   [String](String.html) |  | direct |
| [should\_conform\_to](should_conform_to.html) | 0..1   [Thing](Thing.html) |  | direct |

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
| self | omoschema:HasLifeCycle |
| native | omoschema:HasLifeCycle |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: HasLifeCycle
from\_schema: https://w3id.org/oak/ontology-metadata
is\_a: AnnotationPropertyMixin
mixin: true
slots:
- deprecated
- has\_obsolescence\_reason
- term\_replaced\_by
- consider
- has\_alternative\_id
- excluded\_from\_QC\_check
- excluded\_subClassOf
- excluded\_synonym
- should\_conform\_to
rules:
- preconditions:
slot\_conditions:
deprecated:
name: deprecated
equals\_expression: 'true'
postconditions:
any\_of:
- slot\_conditions:
term\_replaced\_by:
name: term\_replaced\_by
required: true
- slot\_conditions:
consider:
name: consider
required: true
description: if a term is deprecated it should have either consider or replaced
by
- preconditions:
none\_of:
- slot\_conditions:
deprecated:
name: deprecated
equals\_expression: 'true'
postconditions:
none\_of:
- slot\_conditions:
term\_replaced\_by:
name: term\_replaced\_by
required: true
- slot\_conditions:
consider:
name: consider
required: true
description: if a term is not deprecated it should have neither consider nor replaced
by
- preconditions:
slot\_conditions:
deprecated:
name: deprecated
equals\_expression: 'true'
postconditions:
slot\_conditions:
label:
name: label
pattern: '^obsolete '
description: if a term is deprecated its label should start with the string obsolete

```
</details>

### Induced

<details>
```yaml
name: HasLifeCycle
from_schema: https://w3id.org/oak/ontology-metadata
is_a: AnnotationPropertyMixin
mixin: true
attributes:
  deprecated:
    name: deprecated
    in_subset:
    - allotrope permitted profile
    - go permitted profile
    - obi permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    aliases:
    - is obsolete
    rank: 1000
    is_a: obsoletion_related_property
    domain: ObsoleteAspect
    slot_uri: owl:deprecated
    alias: deprecated
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: boolean
  has_obsolescence_reason:
    name: has_obsolescence_reason
    todos:
    - restrict range
    comments:
    - '{''RULE'': ''subject must be deprecated''}'
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: obsoletion_related_property
    domain: ObsoleteAspect
    slot_uri: IAO:0000231
    alias: has_obsolescence_reason
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: string
  term_replaced_by:
    name: term_replaced_by
    comments:
    - '{''RULE'': ''subject must be deprecated''}'
    in_subset:
    - go permitted profile
    - obi permitted profile
    - allotrope permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - dcterms:isReplacedBy
    rank: 1000
    is_a: obsoletion_related_property
    domain: ObsoleteAspect
    slot_uri: IAO:0100001
    alias: term_replaced_by
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: Any
  consider:
    name: consider
    comments:
    - '{''RULE'': ''subject must be deprecated''}'
    in_subset:
    - go permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: obsoletion_related_property
    domain: ObsoleteAspect
    slot_uri: oio:consider
    alias: consider
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: Any
    multivalued: true
  has_alternative_id:
    name: has_alternative_id
    description: Relates a live term to a deprecated ID that was merged in
    deprecated: This is deprecated as it is redundant with the inverse replaced_by
      triple
    comments:
    - '{''RULE'': ''object must NOT be deprecated''}'
    in_subset:
    - go permitted profile
    from_schema: https://w3id.org/oak/ontology-metadata
    see_also:
    - https://github.com/owlcs/owlapi/issues/317
    rank: 1000
    is_a: obsoletion_related_property
    domain: NotObsoleteAspect
    slot_uri: oio:hasAlternativeId
    alias: has_alternative_id
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: uriorcurie
    multivalued: true
  excluded_from_QC_check:
    name: excluded_from_QC_check
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: excluded_axiom
    alias: excluded_from_QC_check
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: Thing
  excluded_subClassOf:
    name: excluded_subClassOf
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: excluded_axiom
    alias: excluded_subClassOf
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: Class
    multivalued: true
  excluded_synonym:
    name: excluded_synonym
    from_schema: https://w3id.org/oak/ontology-metadata
    exact_mappings:
    - skos:hiddenSynonym
    rank: 1000
    is_a: excluded_axiom
    alias: excluded_synonym
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: string
    multivalued: true
  should_conform_to:
    name: should_conform_to
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: excluded_axiom
    alias: should_conform_to
    owner: HasLifeCycle
    domain_of:
    - HasLifeCycle
    range: Thing
rules:
- preconditions:
    slot_conditions:
      deprecated:
        name: deprecated
        equals_expression: 'true'
  postconditions:
    any_of:
    - slot_conditions:
        term_replaced_by:
          name: term_replaced_by
          required: true
    - slot_conditions:
        consider:
          name: consider
          required: true
  description: if a term is deprecated it should have either consider or replaced
    by
- preconditions:
    none_of:
    - slot_conditions:
        deprecated:
          name: deprecated
          equals_expression: 'true'
  postconditions:
    none_of:
    - slot_conditions:
        term_replaced_by:
          name: term_replaced_by
          required: true
    - slot_conditions:
        consider:
          name: consider
          required: true
  description: if a term is not deprecated it should have neither consider nor replaced
    by
- preconditions:
    slot_conditions:
      deprecated:
        name: deprecated
        equals_expression: 'true'
  postconditions:
    slot_conditions:
      label:
        name: label
        pattern: '^obsolete '
  description: if a term is deprecated its label should start with the string obsolete


```
