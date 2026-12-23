<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/index.html -->

# Ontology Metadata Ontology Schema[](#ontology-metadata-ontology-schema "Link to this heading")

Schema for ontology metadata

URI: https://w3id.org/oak/ontology-metadata

Name: Ontology-Metadata

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [Annotation](Annotation.html) | A reified property-object pair |
| [AnnotationPropertyMixin](AnnotationPropertyMixin.html) | Groups all annotation property bundles |
| [HasCategory](HasCategory.html) | None |
| [HasLifeCycle](HasLifeCycle.html) | None |
| [HasMappings](HasMappings.html) | None |
| [HasMinimalMetadata](HasMinimalMetadata.html) | Absolute minimum metadata model |
| [HasProvenance](HasProvenance.html) | None |
| [HasSynonyms](HasSynonyms.html) | a mixin for a class whose members can have synonyms |
| [HasUserInformation](HasUserInformation.html) | None |
| [Anonymous](Anonymous.html) | Abstract root class for all anonymous (non-named; lacking an identifier) expressions |
| [AnonymousClassExpression](AnonymousClassExpression.html) | None |
| [Restriction](Restriction.html) | None |
| [Any](Any.html) | None |
| [Axiom](Axiom.html) | A logical or non-logical statement |
| [Expression](Expression.html) | None |
| [ClassExpression](ClassExpression.html) | None |
| [PropertyExpression](PropertyExpression.html) | None |
| [NotObsoleteAspect](NotObsoleteAspect.html) | Auto-classifies anything that is not obsolete |
| [ObsoleteAspect](ObsoleteAspect.html) | Auto-classifies anything that is obsolete |
| [Thing](Thing.html) | None |
| [NamedObject](NamedObject.html) | Anything with an IRI |
| [Ontology](Ontology.html) | An OWL ontology |
| [Term](Term.html) | A NamedThing that includes classes, properties, but not ontologies |
| [Class](Class.html) | None |
| [NamedIndividual](NamedIndividual.html) | An instance that has a IRI |
| [Agent](Agent.html) | None |
| [HomoSapiens](HomoSapiens.html) | An individual human being |
| [Image](Image.html) | None |
| [Property](Property.html) | None |
| [AnnotationProperty](AnnotationProperty.html) | A property used in non-logical axioms |
| [Subset](Subset.html) | A collection of terms grouped for some purpose |
| [ObjectProperty](ObjectProperty.html) | A property that connects two objects in logical axioms |
| [TransitiveProperty](TransitiveProperty.html) | An ObjectProperty with the property of transitivity |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [allValuesFrom](allValuesFrom.html) |  |
| [alternative\_term](alternative_term.html) |  |
| [annotatedProperty](annotatedProperty.html) |  |
| [annotatedSource](annotatedSource.html) |  |
| [annotatedTarget](annotatedTarget.html) |  |
| [annotations](annotations.html) |  |
| [broadMatch](broadMatch.html) |  |
| [cardinality](cardinality.html) |  |
| [category](category.html) |  |
| [changeNote](changeNote.html) |  |
| [closeMatch](closeMatch.html) |  |
| [comment](comment.html) |  |
| [complementOf](complementOf.html) |  |
| [conformsTo](conformsTo.html) |  |
| [consider](consider.html) |  |
| [contributor](contributor.html) |  |
| [core\_property](core_property.html) | abstract grouping of core properties |
| [created](created.html) | when the term came into being |
| [created\_by](created_by.html) |  |
| [creation\_date](creation_date.html) |  |
| [creator](creator.html) |  |
| [curator\_note](curator_note.html) |  |
| [database\_cross\_reference](database_cross_reference.html) |  |
| [date](date.html) | when the term was updated |
| [date\_retrieved](date_retrieved.html) |  |
| [defaultLanguage](defaultLanguage.html) |  |
| [definition](definition.html) |  |
| [definition\_source](definition_source.html) |  |
| [depicted\_by](depicted_by.html) |  |
| [deprecated](deprecated.html) |  |
| [disconnected\_from](disconnected_from.html) |  |
| [disjointWith](disjointWith.html) |  |
| [distinctMembers](distinctMembers.html) |  |
| [domain](domain.html) |  |
| [editor\_note](editor_note.html) |  |
| [editor\_preferred\_term](editor_preferred_term.html) |  |
| [equivalentClass](equivalentClass.html) |  |
| [equivalentProperty](equivalentProperty.html) |  |
| [evidence](evidence.html) |  |
| [exactMatch](exactMatch.html) |  |
| [example\_of\_usage](example_of_usage.html) |  |
| [excluded\_axiom](excluded_axiom.html) |  |
| [excluded\_from\_QC\_check](excluded_from_QC_check.html) |  |
| [excluded\_subClassOf](excluded_subClassOf.html) |  |
| [excluded\_synonym](excluded_synonym.html) |  |
| [external\_ontology](external_ontology.html) |  |
| [has\_alternative\_id](has_alternative_id.html) | Relates a live term to a deprecated ID that was merged in |
| [has\_axiom\_label](has_axiom_label.html) |  |
| [has\_broad\_synonym](has_broad_synonym.html) |  |
| [has\_curation\_status](has_curation_status.html) |  |
| [has\_exact\_synonym](has_exact_synonym.html) |  |
| [has\_narrow\_synonym](has_narrow_synonym.html) |  |
| [has\_obo\_namespace](has_obo_namespace.html) |  |
| [has\_obsolescence\_reason](has_obsolescence_reason.html) |  |
| [has\_ontology\_root\_term](has_ontology_root_term.html) |  |
| [has\_rank](has_rank.html) |  |
| [has\_related\_synonym](has_related_synonym.html) |  |
| [has\_synonym\_type](has_synonym_type.html) |  |
| [hasValue](hasValue.html) |  |
| [id](id.html) | this maps to the URI in RDF |
| [IEDB\_alternative\_term](IEDB_alternative_term.html) |  |
| [image](image.html) |  |
| [imported\_from](imported_from.html) |  |
| [imports](imports.html) |  |
| [in\_subset](in_subset.html) | Maps an ontology element to a subset it belongs to |
| [informative\_property](informative_property.html) |  |
| [intersectionOf](intersectionOf.html) |  |
| [inverseOf](inverseOf.html) |  |
| [is\_a\_defining\_property\_chain\_axiom](is_a_defining_property_chain_axiom.html) |  |
| [is\_a\_defining\_property\_chain\_axiom\_where\_second\_argument\_is\_reflexive](is_a_defining_property_chain_axiom_where_second_argument_is_reflexive.html) |  |
| [is\_class\_level](is_class_level.html) |  |
| [is\_cyclic](is_cyclic.html) |  |
| [is\_inferred](is_inferred.html) |  |
| [is\_metadata\_tag](is_metadata_tag.html) |  |
| [is\_transitive](is_transitive.html) |  |
| [ISA\_alternative\_term](ISA_alternative_term.html) |  |
| [isDefinedBy](isDefinedBy.html) |  |
| [label](label.html) |  |
| [language](language.html) |  |
| [license](license.html) |  |
| [logical\_predicate](logical_predicate.html) |  |
| [match](match.html) |  |
| [match\_aspect](match_aspect.html) |  |
| [maxQualifiedCardinality](maxQualifiedCardinality.html) |  |
| [members](members.html) |  |
| [minCardinality](minCardinality.html) |  |
| [minQualifiedCardinality](minQualifiedCardinality.html) |  |
| [narrowMatch](narrowMatch.html) |  |
| [NCIT\_definition\_source](NCIT_definition_source.html) |  |
| [NCIT\_term\_source](NCIT_term_source.html) |  |
| [NCIT\_term\_type](NCIT_term_type.html) |  |
| [never\_in\_taxon](never_in_taxon.html) |  |
| [notes](notes.html) |  |
| [object](object.html) |  |
| [OBO\_foundry\_unique\_label](OBO_foundry_unique_label.html) |  |
| [oboInOwl\_id](oboInOwl_id.html) |  |
| [oboInOwl\_ontology](oboInOwl_ontology.html) |  |
| [obsoletion\_related\_property](obsoletion_related_property.html) | Grouping class for all properties related to lifecycle |
| [onClass](onClass.html) |  |
| [oneOf](oneOf.html) |  |
| [onProperty](onProperty.html) |  |
| [ontology\_term\_requester](ontology_term_requester.html) |  |
| [page](page.html) |  |
| [predicate](predicate.html) |  |
| [propertyChainAxiom](propertyChainAxiom.html) |  |
| [provenance\_property](provenance_property.html) |  |
| [qualifiedCardinality](qualifiedCardinality.html) |  |
| [range](range.html) |  |
| [reification\_predicate](reification_predicate.html) |  |
| [sameAs](sameAs.html) |  |
| [seeAlso](seeAlso.html) |  |
| [shortcut\_annotation\_property](shortcut_annotation_property.html) |  |
| [shorthand](shorthand.html) |  |
| [should\_conform\_to](should_conform_to.html) |  |
| [someValuesFrom](someValuesFrom.html) |  |
| [source](source.html) |  |
| [subClassOf](subClassOf.html) |  |
| [synonym](synonym.html) |  |
| [temporal\_interpretation](temporal_interpretation.html) |  |
| [term\_editor](term_editor.html) |  |
| [term\_replaced\_by](term_replaced_by.html) |  |
| [term\_tracker\_item](term_tracker_item.html) |  |
| [title](title.html) |  |
| [type](type.html) |  |
| [unionOf](unionOf.html) |  |
| [url](url.html) |  |
| [version\_property](version_property.html) |  |
| [versionInfo](versionInfo.html) |  |
| [versionIRI](versionIRI.html) |  |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [DefinitionConstraintComponent](DefinitionConstraintComponent.html) | An extension of SHACL constraint component for constraining definitions |

## Types[](#types "Link to this heading")

| Type | Description |
| --- | --- |
| [Boolean](Boolean.html) | A binary (true or false) value |
| [Curie](Curie.html) | a compact URI |
| [CURIELiteral](CURIELiteral.html) | A string representation of a CURIE |
| [Date](Date.html) | a date (year, month and day) in an idealized calendar |
| [DateOrDatetime](DateOrDatetime.html) | Either a date or a datetime |
| [Datetime](Datetime.html) | The combination of a date and time |
| [Decimal](Decimal.html) | A real number with arbitrary precision that conforms to the xsd:decimal speci… |
| [Double](Double.html) | A real number that conforms to the xsd:double specification |
| [Float](Float.html) | A real number that conforms to the xsd:float specification |
| [Integer](Integer.html) | An integer |
| [IriType](IriType.html) | An IRI |
| [Jsonpath](Jsonpath.html) | A string encoding a JSON Path |
| [Jsonpointer](Jsonpointer.html) | A string encoding a JSON Pointer |
| [LabelType](LabelType.html) | A string that provides a human-readable name for an entity |
| [NarrativeText](NarrativeText.html) | A string that provides a human-readable description of something |
| [Ncname](Ncname.html) | Prefix part of CURIE |
| [Nodeidentifier](Nodeidentifier.html) | A URI, CURIE or BNODE that represents a node in a model |
| [Objectidentifier](Objectidentifier.html) | A URI or CURIE that represents an object in the model |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [TidyString](TidyString.html) |  |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |
| [URLLiteral](URLLiteral.html) | A URL representation of a CURIE |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
| [AllotropePermittedProfile](AllotropePermittedProfile.html) |  |
| [AllotropeRequiredProfile](AllotropeRequiredProfile.html) |  |
| [GoPermittedProfile](GoPermittedProfile.html) |  |
| [GoRecommendedProfile](GoRecommendedProfile.html) |  |
| [GoRequiredProfile](GoRequiredProfile.html) |  |
| [ObiPermittedProfile](ObiPermittedProfile.html) |  |
| [ObiRequiredProfile](ObiRequiredProfile.html) |  |
