<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/obograph/index.html -->

# Obographs Datamodel[](#obographs-datamodel "Link to this heading")

A data model for graph-oriented representations of ontologies. Each ontology is represented as a Graph, and multiple ontologies can be connected together in a GraphDocument.
The principle elements of a Graph are Node objects and Edge objects. A Node represents an arbitrary ontology element, including but not limited to the core terms in the ontology. Edges represent simple relationships between Nodes. Nodes and Edges can both have Meta objects attached, providing additional metedata.
Not everything in an ontology can be represented as nodes and edges. More complex axioms have specialized structures such as DomainRangeAxiom objects and LogicalDefinitionAxiom.

URI: https://github.com/geneontology/obographs

Name: obographs\_datamodel

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [Axiom](Axiom.html) | A generic grouping for any OWL axiom or group of axioms that is not captured by existing constructs in this standard. |
|  |  |
| [DisjointClassExpressionsAxiom](DisjointClassExpressionsAxiom.html) | An axiom that defines a set of classes or class expressions as being mutually disjoint. Formally, there exists no instance that instantiates more that one of the union of classIds and classExpressions. |
| [DomainRangeAxiom](DomainRangeAxiom.html) | This groups potentially multiple axioms that constrain the usage of a property depending on some combination of domain and range. |
| [EquivalentNodesSet](EquivalentNodesSet.html) | A clique of nodes that are all mutually equivalent |
| [LogicalDefinitionAxiom](LogicalDefinitionAxiom.html) | An axiom that defines a class in terms of a genus or set of genus classes and a set of differentia |
| [PropertyChainAxiom](PropertyChainAxiom.html) | An axiom that represents an OWL property chain, e.g. R <- R1 o … o Rn |
| [Edge](Edge.html) | An edge is a simple typed relationship between two nodes. When mapping to OWL, an edge represents either (a) s SubClassOf o (b) s SubClassOf p some o (c) s p o (where s and o are individuals) (d) s SubPropertyOf o (e) s EquivalentTo o (f) s type o |
| [ExistentialRestrictionExpression](ExistentialRestrictionExpression.html) | An existential restriction (OWL some values from) expression |
| [Graph](Graph.html) | A graph is a collection of nodes and edges and other axioms that represents a single ontology. |
| [GraphDocument](GraphDocument.html) | A graph document is a collection of graphs together with a set of prefixes that apply across all of them |
| [Meta](Meta.html) | A collection of annotations on an entity or ontology or edge or axiom. Metadata typically does not affect the logical interpretation of the container but provides useful information to humans or machines. |
| [Node](Node.html) | A node is a class, property, or other entity in an ontology |
| [PrefixDeclaration](PrefixDeclaration.html) | A mapping between an individual prefix (e.g. GO) and a namespace (e.g. http://purl.obolibrary.org/obo/GO\_) |
| [PropertyValue](PropertyValue.html) | A generic grouping for the different kinds of key-value associations on object. Minimally, a property value has a predicate and a value. It can also have a list of xrefs indicating provenance, as well as a metadata object. |
| [BasicPropertyValue](BasicPropertyValue.html) | A property value that represents an assertion about an entity that is not a definition, synonym, or xref |
| [DefinitionPropertyValue](DefinitionPropertyValue.html) | A property value that represents an assertion about the textual definition of an entity |
| [SynonymPropertyValue](SynonymPropertyValue.html) | A property value that represents an assertion about a synonym of an entity |
| [XrefPropertyValue](XrefPropertyValue.html) | A property value that represents an assertion about an external reference to an entity |
| [SubsetDefinition](SubsetDefinition.html) | None |
| [SynonymTypeDefinition](SynonymTypeDefinition.html) | None |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [allValuesFromEdges](allValuesFromEdges.html) | A list of edges that represent subclasses of universal restrictions |
| [basicPropertyValues](basicPropertyValues.html) | A list of open-ended property values that does not correspond to those predef… |
| [chainPredicateIds](chainPredicateIds.html) | A list of identifiers of predicates that form the precedent clause of a prope… |
| [classExpressions](classExpressions.html) | The set of class expressions that are mutually disjoint |
| [classIds](classIds.html) | The set of named classes that are mutually disjoint |
| [comments](comments.html) | A list of comments about the entity |
| [definedClassId](definedClassId.html) | The class that is defined by this axiom |
| [definition](definition.html) | A definition of an entity |
| [deprecated](deprecated.html) |  |
| [disjointClassExpressionsAxioms](disjointClassExpressionsAxioms.html) | A list of logical disjointness axioms that specify that a class or class expr… |
| [domainClassIds](domainClassIds.html) |  |
| [domainRangeAxioms](domainRangeAxioms.html) | A list of axioms that define the domain and range of a property |
| [edges](edges.html) | All edges present in a graph |
| [equivalentNodesSets](equivalentNodesSets.html) | A list of sets of nodes that form equivalence cliques |
| [fillerId](fillerId.html) | in an OWL restriction expression, the filler is the object of the restriction |
| [genusIds](genusIds.html) | The set of classes that are the genus of the defined class |
| [graphs](graphs.html) | A list of all graphs (ontologies) in an ontology document |
| [id](id.html) | The unique identifier of the entity |
| [isExact](isExact.html) |  |
| [lang](lang.html) | the language of a property value |
| [lbl](lbl.html) | the human-readable label of a node |
| [logicalDefinitionAxioms](logicalDefinitionAxioms.html) | A list of logical definition axioms that define the meaning of a class in ter… |
| [meta](meta.html) | A collection of metadata about either an ontology (graph), an entity, or an a… |
| [namespace](namespace.html) | The namespace associated with a prefix in a prefix declaration |
| [nodeIds](nodeIds.html) |  |
| [nodes](nodes.html) | All nodes present in a graph |
| [obj](obj.html) | the object of an edge |
| [pred](pred.html) | the predicate of an edge |
| [predicateId](predicateId.html) |  |
| [prefix](prefix.html) | The prefix of a prefix declaration |
| [prefixes](prefixes.html) | A collection of mappings between prefixes and namespaces, used to map CURIEs … |
| [propertyChainAxioms](propertyChainAxioms.html) | A list of axioms that define an OWL property chain |
| [propertyId](propertyId.html) | in an OWL restriction expression, this is the predicate |
| [propertyType](propertyType.html) |  |
| [rangeClassIds](rangeClassIds.html) |  |
| [representativeNodeId](representativeNodeId.html) | The identifier of a node that represents the class in an OWL equivalence cliq… |
| [restrictions](restrictions.html) | The set of restrictions that are the differentiating features of the defined … |
| [sub](sub.html) | the subject of an edge |
| [subsetDefinitions](subsetDefinitions.html) |  |
| [subsets](subsets.html) | A list of subsets to which this entity belongs |
| [synonyms](synonyms.html) | A list of synonym property value assertions for an entity |
| [synonymType](synonymType.html) | This standard follows oboInOwl in allowing an open ended list of synonym type… |
| [synonymTypeDefinitions](synonymTypeDefinitions.html) |  |
| [type](type.html) |  |
| [unionEquivalentTo](unionEquivalentTo.html) | If present, this equates to an OWL DisjointUnion expression |
| [unionEquivalentToExpression](unionEquivalentToExpression.html) | if present, this class expression is equivalent ot the (disjoint) union of th… |
| [val](val.html) | the value of a property |
| [valType](valType.html) | the datatype of a property value |
| [version](version.html) |  |
| [xrefs](xrefs.html) | A list of cross references to other entities represented in other ontologies,… |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [NodeTypeEnum](NodeTypeEnum.html) | The main type of a node |
| [PropertyTypeEnum](PropertyTypeEnum.html) | The node subtype for property nodes |
| [ScopeEnum](ScopeEnum.html) | A vocabulary of terms that can be used to “scope” a synonym |

## Types[](#types "Link to this heading")

| Type | Description |
| --- | --- |
| [Boolean](Boolean.html) | A binary (true or false) value |
| [Curie](Curie.html) | a compact URI |
| [Date](Date.html) | a date (year, month and day) in an idealized calendar |
| [DateOrDatetime](DateOrDatetime.html) | Either a date or a datetime |
| [Datetime](Datetime.html) | The combination of a date and time |
| [Decimal](Decimal.html) | A real number with arbitrary precision that conforms to the xsd:decimal speci… |
| [Double](Double.html) | A real number that conforms to the xsd:double specification |
| [Float](Float.html) | A real number that conforms to the xsd:float specification |
| [Integer](Integer.html) | An integer |
| [Jsonpath](Jsonpath.html) | A string encoding a JSON Path |
| [Jsonpointer](Jsonpointer.html) | A string encoding a JSON Pointer |
| [Ncname](Ncname.html) | Prefix part of CURIE |
| [Nodeidentifier](Nodeidentifier.html) | A URI, CURIE or BNODE that represents a node in a model |
| [Objectidentifier](Objectidentifier.html) | A URI or CURIE that represents an object in the model |
| [OboIdentifierString](OboIdentifierString.html) | A string that represents an OBO identifier |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [SynonymTypeIdentifierString](SynonymTypeIdentifierString.html) | A string that represents a synonym type |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |
| [XrefString](XrefString.html) | A string that is a cross reference to another entity represented in another o… |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
