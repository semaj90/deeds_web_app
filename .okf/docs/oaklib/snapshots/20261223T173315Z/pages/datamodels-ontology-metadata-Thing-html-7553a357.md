<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/Thing.html -->

# Class: Thing[](#class-thing "Link to this heading")

* **NOTE**: this is an abstract class and should not be instantiated directly

URI: [owl:Thing](http://www.w3.org/2002/07/owl#Thing)

classDiagram
class Thing
click Thing href "../Thing"
Thing <|-- NamedObject
click NamedObject href "../NamedObject"
Thing : type

## Inheritance[](#inheritance "Link to this heading")

* **Thing**

  + [NamedObject](NamedObject.html)

## Slots[](#slots "Link to this heading")

| Name | Cardinality and Range | Description | Inheritance |
| --- | --- | --- | --- |
| [type](type.html) | \*   [Uriorcurie](Uriorcurie.html) |  | direct |

## Usages[](#usages "Link to this heading")

| used by | used in | type | used |
| --- | --- | --- | --- |
| [HasMappings](HasMappings.html) | [broadMatch](broadMatch.html) | range | [Thing](#) |
| [HasMappings](HasMappings.html) | [closeMatch](closeMatch.html) | range | [Thing](#) |
| [HasMappings](HasMappings.html) | [exactMatch](exactMatch.html) | range | [Thing](#) |
| [HasMappings](HasMappings.html) | [narrowMatch](narrowMatch.html) | range | [Thing](#) |
| [HasLifeCycle](HasLifeCycle.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [HasLifeCycle](HasLifeCycle.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [HasCategory](HasCategory.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [HasUserInformation](HasUserInformation.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [HasUserInformation](HasUserInformation.html) | [image](image.html) | range | [Thing](#) |
| [Ontology](Ontology.html) | [license](license.html) | range | [Thing](#) |
| [Term](Term.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [Term](Term.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [Term](Term.html) | [broadMatch](broadMatch.html) | range | [Thing](#) |
| [Term](Term.html) | [closeMatch](closeMatch.html) | range | [Thing](#) |
| [Term](Term.html) | [exactMatch](exactMatch.html) | range | [Thing](#) |
| [Term](Term.html) | [narrowMatch](narrowMatch.html) | range | [Thing](#) |
| [Term](Term.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [Term](Term.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [Term](Term.html) | [image](image.html) | range | [Thing](#) |
| [Class](Class.html) | [has\_rank](has_rank.html) | range | [Thing](#) |
| [Class](Class.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [Class](Class.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [Class](Class.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [Class](Class.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [Class](Class.html) | [image](image.html) | range | [Thing](#) |
| [Property](Property.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [Property](Property.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [Property](Property.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [Property](Property.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [Property](Property.html) | [image](image.html) | range | [Thing](#) |
| [AnnotationProperty](AnnotationProperty.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [AnnotationProperty](AnnotationProperty.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [AnnotationProperty](AnnotationProperty.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [AnnotationProperty](AnnotationProperty.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [AnnotationProperty](AnnotationProperty.html) | [image](image.html) | range | [Thing](#) |
| [ObjectProperty](ObjectProperty.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [ObjectProperty](ObjectProperty.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [ObjectProperty](ObjectProperty.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [ObjectProperty](ObjectProperty.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [ObjectProperty](ObjectProperty.html) | [image](image.html) | range | [Thing](#) |
| [TransitiveProperty](TransitiveProperty.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [TransitiveProperty](TransitiveProperty.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [TransitiveProperty](TransitiveProperty.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [TransitiveProperty](TransitiveProperty.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [TransitiveProperty](TransitiveProperty.html) | [image](image.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [broadMatch](broadMatch.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [closeMatch](closeMatch.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [exactMatch](exactMatch.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [narrowMatch](narrowMatch.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [NamedIndividual](NamedIndividual.html) | [image](image.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [broadMatch](broadMatch.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [closeMatch](closeMatch.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [exactMatch](exactMatch.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [narrowMatch](narrowMatch.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [HomoSapiens](HomoSapiens.html) | [image](image.html) | range | [Thing](#) |
| [Agent](Agent.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [Agent](Agent.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [Agent](Agent.html) | [broadMatch](broadMatch.html) | range | [Thing](#) |
| [Agent](Agent.html) | [closeMatch](closeMatch.html) | range | [Thing](#) |
| [Agent](Agent.html) | [exactMatch](exactMatch.html) | range | [Thing](#) |
| [Agent](Agent.html) | [narrowMatch](narrowMatch.html) | range | [Thing](#) |
| [Agent](Agent.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [Agent](Agent.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [Agent](Agent.html) | [image](image.html) | range | [Thing](#) |
| [Image](Image.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [Image](Image.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [Image](Image.html) | [broadMatch](broadMatch.html) | range | [Thing](#) |
| [Image](Image.html) | [closeMatch](closeMatch.html) | range | [Thing](#) |
| [Image](Image.html) | [exactMatch](exactMatch.html) | range | [Thing](#) |
| [Image](Image.html) | [narrowMatch](narrowMatch.html) | range | [Thing](#) |
| [Image](Image.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [Image](Image.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [Image](Image.html) | [image](image.html) | range | [Thing](#) |
| [Axiom](Axiom.html) | [has\_axiom\_label](has_axiom_label.html) | range | [Thing](#) |
| [Axiom](Axiom.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [Subset](Subset.html) | [excluded\_from\_QC\_check](excluded_from_QC_check.html) | range | [Thing](#) |
| [Subset](Subset.html) | [should\_conform\_to](should_conform_to.html) | range | [Thing](#) |
| [Subset](Subset.html) | [conformsTo](conformsTo.html) | range | [Thing](#) |
| [Subset](Subset.html) | [seeAlso](seeAlso.html) | range | [Thing](#) |
| [Subset](Subset.html) | [image](image.html) | range | [Thing](#) |

## Identifier and Mapping Information[](#identifier-and-mapping-information "Link to this heading")

### Schema Source[](#schema-source "Link to this heading")

* from schema: https://w3id.org/oak/ontology-metadata

## Mappings[](#mappings "Link to this heading")

| Mapping Type | Mapped Value |
| --- | --- |
| self | owl:Thing |
| native | omoschema:Thing |

## LinkML Source[](#linkml-source "Link to this heading")

### Direct[](#direct "Link to this heading")

```yaml
name: Thing
from\_schema: https://w3id.org/oak/ontology-metadata
abstract: true
slots:
- type
class\_uri: owl:Thing

```
</details>

### Induced

<details>
```yaml
name: Thing
from_schema: https://w3id.org/oak/ontology-metadata
abstract: true
attributes:
  type:
    name: type
    from_schema: https://w3id.org/oak/ontology-metadata
    rank: 1000
    is_a: logical_predicate
    slot_uri: rdf:type
    designates_type: true
    alias: type
    owner: Thing
    domain_of:
    - Thing
    range: uriorcurie
    multivalued: true
class_uri: owl:Thing


```
