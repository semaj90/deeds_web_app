<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/NotObsoleteAspect.html -->

# Class: NotObsoleteAspect[](#class-notobsoleteaspect "Link to this heading")

*Auto-classifies anything that is not obsolete*

URI: [omoschema:NotObsoleteAspect](https://w3id.org/oak/ontology-metadata/NotObsoleteAspect)

classDiagram
class NotObsoleteAspect
click NotObsoleteAspect href "../NotObsoleteAspect"

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |

## Mixin Usage[](#mixin-usage "Link to this heading")

| mixed into | description |
| --- | --- |

## Usages[](#usages "Link to this heading")

| used by | used in | type | used |
| --- | --- | --- | --- |
| [HasLifeCycle](HasLifeCycle.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [Term](Term.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [Class](Class.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [Property](Property.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [AnnotationProperty](AnnotationProperty.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [ObjectProperty](ObjectProperty.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [TransitiveProperty](TransitiveProperty.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [NamedIndividual](NamedIndividual.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [HomoSapiens](HomoSapiens.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [Agent](Agent.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [Image](Image.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |
| [Subset](Subset.html) | [has\_alternative\_id](has_alternative_id.html) | domain | [NotObsoleteAspect](#) |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | omoschema:NotObsoleteAspect |
| native | omoschema:NotObsoleteAspect |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: NotObsoleteAspect
description: Auto-classifies anything that is not obsolete
from\_schema: https://w3id.org/oak/ontology-metadata
mixin: true
rules:
- postconditions:
none\_of:
- slot\_conditions:
label:
name: label
pattern: ^obsolete
classification\_rules:
- slot\_conditions:
none\_of:
name: none\_of
deprecated: JsonObj(equals\_expression='true')

```
</details>

### Induced

<details>
```yaml
name: NotObsoleteAspect
description: Auto-classifies anything that is not obsolete
from_schema: https://w3id.org/oak/ontology-metadata
mixin: true
rules:
- postconditions:
    none_of:
    - slot_conditions:
        label:
          name: label
          pattern: ^obsolete
classification_rules:
- slot_conditions:
    none_of:
      name: none_of
      deprecated: JsonObj(equals_expression='true')


```
