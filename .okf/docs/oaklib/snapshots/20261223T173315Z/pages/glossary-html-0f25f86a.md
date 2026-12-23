<!-- source: https://incatools.github.io/ontology-access-kit/glossary.html -->

# Glossary[](#glossary "Link to this heading")

This section contains a glossary of the terms used in the OAK documentation
and API, as well as terms used more broadly by different ontology communities.

For a deeper dive into some of these concepts, see the [The OAK Guide](guide/index.html#guide).

Ontology[](#term-Ontology "Link to this term")
:   A flexible concept loosely encompassing any collection of [Ontology Elements](#term-Ontology-Element) and statements or relationships connecting them.

    * See also [Basics](intro/tutorial01.html#basics) in the Guide.

Ontology Element[](#term-Ontology-Element "Link to this term")
:   A discrete part of an [Ontology](#term-Ontology), with a unique persistent identifier. The most important elements are [Terms](#term-Term), but
    other elements can include various metadata artefacts like [Annotation Properties](#term-AnnotationProperty)
    or [Subsets](#term-Subset)

Term[](#term-Term "Link to this term")
:   A core element in an ontology, typically a [Class](#term-Class), but sometimes used to include Instances
    or [Relationship Types](#term-Relationship-Type), depending on context. Note that in some contexts,
    the term “term” means something like a [Label](#term-Label) or [Synonym](#term-Synonym), but here we follow standard usage
    and use “term” to refer to the main elements in an ontology.

Entity[](#term-Entity "Link to this term")
:   See [Term](#term-Term)

Concept[](#term-Concept "Link to this term")
:   See [Term](#term-Term)

Class[](#term-Class "Link to this term")
:   An [Ontology Element](#term-Ontology-Element) that formally represents something that can be instantiated.
    For example, the class “heart” represented in the Uberon ontology by the [CURIE](#term-CURIE)
    `UBERON:0000948`. In most bio-ontologies, term “Class” is often synonymous with [Terms](#term-Term).

Identifier[](#term-Identifier "Link to this term")
:   An identifier is a string that serves to uniquely identify some kind of entity such as an [Ontology Element](#term-Ontology-Element).
    In Semantic Web and Linked Data technologies, identifiers are always IRIs, although
    they may be shortened to [CURIEs](#term-CURIE) within individual documents.

    * See also [Identifying entities: CURIEs and URIs](guide/curies-and-uris.html#curies-and-uris) in the Guide.

CURIE[](#term-CURIE "Link to this term")
:   A [CURIE](#term-CURIE) is a compact [URI](#term-URI). For example, `CL:0000001` is the CURIE for
    the root [Class](#term-Class) in the Cell Ontology (which has the Prefix `CL`).

    * See also [Identifying entities: CURIEs and URIs](guide/curies-and-uris.html#curies-and-uris) in the Guide.

URI[](#term-URI "Link to this term")
:   A Uniform Resource Indicator, a generalization of URL. Most people think of URLs as being solely for addresses for web pages (or APIs) but in semantic web technologies, URLs can serve as actual identifiers for entities like ontology terms.
    Data models like [OWL](#term-OWL) and [RDF](#term-RDF) use URIs as [identifiers](#term-Identifier). In OAK, URIs are mapped to [CURIEs](#term-CURIE).

    * See also [Identifying entities: CURIEs and URIs](guide/curies-and-uris.html#curies-and-uris) in the Guide.

Label[](#term-Label "Link to this term")
:   Usually refers to a human-readable label corresponding to the `rdfs:label` [predicate](#term-Predicate). Labels are typically unique
    per ontology. In [OBO Format](#term-OBO-Format) and in the bio-ontology literature, labels are sometimes called [Names](#term-Name).
    Sometimes in the machine learning literature, and in databases such as Neo4J, “label” actually refers to a [Category](#term-Category).
    In the context of OAK, [Label](#term-Label) is used to refer to the `rdfs:label` [Predicate](#term-Predicate), or
    sometimes `skos:prefLabel`.

    * See also [Primary Labels](guide/primary-labels.html#primary-labels) in the Guide.

Name[](#term-Name "Link to this term")
:   Usually synonymous with [Label](#term-Label), but in the formal logic and OWL community, “Name” sometimes denotes an [Identifier](#term-Identifier)

    * See also [Primary Labels](guide/primary-labels.html#primary-labels) in the Guide.
    * See also [Identifying entities: CURIEs and URIs](guide/curies-and-uris.html#curies-and-uris) in the Guide.

Alias[](#term-Alias "Link to this term")
:   An alternative label, name, or synonym for a [Term](#term-Term). The alias may be identical or close in meaning.
    Different ontologies use different properties
    for representing aliases, with or without metadata. Some ontologies might use a single property like
    `skos:altLabel`, others may adopt the richer OMO [Synonym](#term-Synonym) model which allows different synonym
    predicates, as well as metadata about the synonym (who proposed it, what publications support it, etc).

    * See also [Aliases and Synonyms](guide/aliases.html#aliases) in the Guide.

Synonym[](#term-Synonym "Link to this term")
:   This is an alias for [Alias](#term-Alias). Note that some people use the term “synonym” to mean an alternative
    string that is strictly substitutable, but other ontologies, including many OBO ontologies use the term
    more loosely, and discriminate between exact, related, broad, and narrow synonyms.

Category[](#term-Category "Link to this term")
:   The term [Category](#term-Category) is frequently ambiguous. In the context of OAK it refers to a high-level grouping
    [Class](#term-Class) that may come from an upper ontology like COB or a schema language like
    Biolink or schema.org.

Annotation[](#term-Annotation "Link to this term")
:   The term [Annotation](#term-Annotation) is frequently ambiguous. It can refer to:
    :   * [Text Annotation](#term-Text-Annotation)
        * [OWL Annotation](#term-OWL-Annotation)
        * [Association](#term-Association)

Association[](#term-Association "Link to this term")
:   In the context of OAK, an [Association](#term-Association) is a statement that connects some kind of named entity (such as
    a gene, a person, a sample, or a disease) to an [Ontology Element](#term-Ontology-Element). In the context of many bio-ontologies like
    the [Gene Ontology](#term-Gene-Ontology) or Human Phenotype Ontology, Associations are usually called
    “annotations”. Associations can be seen as special cases of [Edges](#term-Edge), but it is often convenient to
    treat them differently (for example, associations frequently have additional metadata and evidence,
    and often have nuanced semantics that different from standard ontology edges).
    Despite the differences, we still use the same terminology for associations as for [Edges](#term-Edge).
    The [Subject](#term-Subject) of an association is the named entity, which the association is about; it could be
    a gene, a person, a sample, a document, a disease, or any number of things. It could potentially be represented
    by a node in an ontology, but it is more typically a databased entity.
    The [Object](#term-Object) is the ontology term that is used as a descriptor for the subject.
    (Confusingly, in some formats, the “database object” actually refers to the *subject* of the association).

    * See also [Associations and Curated Annotations](guide/associations.html#associations) in the Guide.

Text Annotation[](#term-Text-Annotation "Link to this term")
:   The process of annotating spans of texts within a text document with references to ontology terms, or the result of this
    process. This is frequently done automatically. The [Bioportal](#term-Bioportal) implementation provides text annotation services.
    More advanced annotation services will be available through AI plugins in OAK in the future.

Mapping[](#term-Mapping "Link to this term")
:   The term [Mapping](#term-Mapping) is often used differently by different communities. In the context of OAK
    it means a pairwise association between two [Ontology Elements](#term-Ontology-Element), where those
    elements are conceptually similar or close in meaning. OAK adheres closely to the [SSSOM](#term-SSSOM) data model.
    Note that OAK treats mappings as distinct from ontology [Associations](#term-Association) or
    [Edges](#term-Edge), due to different use cases for each of these structures. However, there are
    commonalities, and we use the terms [Subject](#term-Subject), [Object](#term-Object), and [Predicate](#term-Predicate) in the same way
    for each of these structures.

    * See also [Mappings](packages/implementations/bioportal.html#mappings) in the OAK Guide.

SSSOM[](#term-SSSOM "Link to this term")
:   Simple Standard for Sharing Ontological Mappings. SSSOM is the primary [Datamodel](#term-Datamodel) in OAK for passing around [Mappings](#term-Mapping).

    * See also [Mappings](packages/implementations/bioportal.html#mappings) in the Guide.

Graph[](#term-Graph "Link to this term")
:   Formally a graph is a data structure consisting of [Nodes](#term-Node) and [Edges](#term-Edge). There are different forms of graphs, but for the purposes of OAK,
    an ontology graph has all [Terms](#term-Term) as nodes, and relationships connecting terms (is-a, part-of) as edges.
    Note the concept of an ontology graph and an [RDF](#term-RDF) graph do not necessarily fully align - RDF graphs of OWL ontologies
    employ numerous blank nodes that obscure the ontology structure. See [Ontology Graph Projection](#term-Ontology-Graph-Projection).

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Edge[](#term-Edge "Link to this term")
:   See [Relationship](#term-Relationship)

Relationship[](#term-Relationship "Link to this term")
:   A [Relationship](#term-Relationship) is a type connection between two ontology elements. The first element is called the [Subject](#term-Subject),
    and the second one the [Object](#term-Object), with the type of connection being the [Predicate](#term-Predicate).
    Sometimes Relationships are equated with [Triples](#term-Triple) in [RDF](#term-RDF) but this can be confusing, because some relationships
    map to *multiple* triples when following the OWL RDF serialization. An example is the relationship “finger part-of hand”,
    which in OWL is represented using a Existential Restriction that maps to 4 triples.

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Triple[](#term-Triple "Link to this term")
:   The term “triple” is generally only used in the context of the [RDF](#term-RDF) data model. A triple is a
    simple statement consisting of a [Subject](#term-Subject), [Predicate](#term-Predicate), and [Object](#term-Object).
    The concept of triple is closely related to, but not identical to, the concept of [Relationship](#term-Relationship).

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Node[](#term-Node "Link to this term")
:   A [Node](#term-Node) (aka Vertex) is one of the two main elements that make up a [Graph](#term-Graph).
    The other element is an [Edge](#term-Edge). The nodes in a graph typically represent [Classes](#term-Class)
    but this depends on the [Ontology Graph Projection](#term-Ontology-Graph-Projection). The nodes of a graph might also
    be [Instances](#term-Named-Individual) or [Relationship Types](#term-Predicate), or metadata
    elements such as [Subset](#term-Subset) definitions.

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Subject[](#term-Subject "Link to this term")
:   The subject of a [Relationship](#term-Relationship) or [Association](#term-Association) is the first element.
    The subject is always a [Node](#term-Node).
    Note that the same node can be the Subject of one edge, and the [Object](#term-Object) of another edge.
    For example, the node for “Scoliosis” in the Human Phenotype Ontology is the subject of the SubClassOf
    edge whose object is “Abnormality of the vertebral column”; it may also be the object of
    a gene-phenotype association edge.

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Object[](#term-Object "Link to this term")
:   The term “Object” is highly overloaded. In a general programming context,
    it refers to an instance of a (programmatic) class. But typically in the OAK
    context, it refers to the second element in a [Relationship](#term-Relationship) or [Association](#term-Association).
    It is the counterpart to [Subject](#term-Subject).

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Relationship Type[](#term-Relationship-Type "Link to this term")
:   See [Predicate](#term-Predicate)

Predicate[](#term-Predicate "Link to this term")
:   An [Ontology element](#term-Ontology-Element) that represents the type of a [Relationship](#term-Relationship).
    Typically corresponds to an [ObjectProperty](#term-ObjectProperty) in [OWL](#term-OWL), but this is not always true;
    in particular, the is-a relationship type is a builtin construct `SubClassOf` in OWL
    Examples:

    > * IS\_A (rdfs:subClassOf)
    > * [Part Of](#term-Part-Of) (BFO:0000050)

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

IS\_A:[](#term-IS_A "Link to this term")
:   The is-a relationship type. This is a builtin construct in [OWL](#term-OWL) and is not
    represented as an [Ontology Element](#term-Ontology-Element). In OAK, the IS\_A relationship type is
    represented as a [Predicate](#term-Predicate) with the IRI `owl:subClassOf`.

Part Of[](#term-Part-Of "Link to this term")
:   The [Part Of](#term-Part-Of) relationship type. This is one of the most important relationship types
    in many ontologies such as GO, Uberon, and others.
    In OAK, the [Part Of](#term-Part-Of) relationship type is
    represented as a [Predicate](#term-Predicate) with the [CURIE](#term-CURIE) `BFO:0000050`.

Ancestor[](#term-Ancestor "Link to this term")
:   The [Ancestor](#term-Ancestor) of an entity is the set of all entities that are reachable by following
    all Relationship`s, from :term:`subject or [object](#term-Object). Ancestor traversal is frequently
    parameterized by a set of [Predicates](#term-Predicate). The concept of [Ancestor](#term-Ancestor) and
    graph traversal is closely related to the concept of Entailment in [OWL](#term-OWL).

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Descendant[](#term-Descendant "Link to this term")
:   The converse of [Ancestor](#term-Ancestor).

Closure[](#term-Closure "Link to this term")
:   In the context of ontologies and OAK “closure” refers to the closure of a predicate, i.e. the
    [Ancestor](#term-Ancestor) of all entities that are reachable by following the predicate or predicates.

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Subject Closure[](#term-Subject-Closure "Link to this term")
:   The [Subject Closure](#term-Subject-Closure) of an edge is the set of all entities that are reachable by following
    the [Subject](#term-Subject) of the edge or association, over a specified set of predicates
    (called the Subject Closure Predicates).
    For example, in a disease
    phenotype association, if the disease is “Mucopolysaccharidosis type I”, then the subject closure would
    include “Mucopolysaccharidosis”, “Lysosomal Storage Disease”, “Disease”. In cases where the subject
    is a database entity rather than an ontology term, the subject closure may trivially be a singleton
    containing only the subject.

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.
    * See also [Associations and Curated Annotations](guide/associations.html#associations) in the Guide.

Object Closure[](#term-Object-Closure "Link to this term")
:   The [Object Closure](#term-Object-Closure) of an edge is the set of all entities that are reachable by following
    the [Object](#term-Object) of the edge or association, over a specified set of predicates
    (called the Object Closure Predicates).
    For example, in a disease
    to phenotype association, if the phenotype is “Abnormality of the vertebral column”, then the object closure would
    include “Abnormality of the vertebral column”, “Abnormality of the musculoskeletal system”, etc.

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.
    * See also [Associations and Curated Annotations](guide/associations.html#associations) in the Guide.

MRCA[](#term-MRCA "Link to this term")
:   The [Most Recent Common Ancestor](#term-MRCA) of a set of entities is the most specific entity that
    is an ancestor of all entities in the set. See [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs)

Ontology Graph Projection[](#term-Ontology-Graph-Projection "Link to this term")
:   The mapping between an ontology as represented in some formalism such as [OWL](#term-OWL) ontology onto a [Graph](#term-Graph).
    This is a non-trivial process, because OWL ontologies are not natively represented as graphs, instead they are
    represented as collections of Axioms.
    The most common projection is the [RDF](#term-RDF) mapping, but this results in a structure that is
    not well suited to graph operations due to the use of Blank Nodes to represent OWL
    expressions.
    OAK makes use of a simple projection where common constructs such as OWL existential axioms are mapped
    to [Edges](#term-Edge), similar to [Relation Graph](#term-Relation-Graph). OAK also projects some axiom types that are
    not yet projected in relation graph, such as those between individuals.

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Relation Graph[](#term-Relation-Graph "Link to this term")
:   Relation Graph is both a tool and a [Ontology Graph Projection](#term-Ontology-Graph-Projection).
    Relation Graph is used behind the scenes in both [Ubergraph](#term-Ubergraph) and in [Semantic SQL](#term-Semantic-SQL).
    For the tool, see [INCATools/relation-graph](https://github.com/INCATools/relation-graph).

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Ontology Format[](#term-Ontology-Format "Link to this term")
:   A syntax for serializing an [Ontology](#term-Ontology) as text. Examples include OWL Functional Syntax,
    various [RDF](#term-RDF) formats such as Turtle, or [OBO Format](#term-OBO-Format).
    In OAK we take a broad view of the term “Ontology”, and also include things
    such as RDF serializations of [SKOS](#term-SKOS).

    * See also [Basics](intro/tutorial01.html#basics) in the Guide.
    * See also [OWL Formats](https://oboacademy.github.io/obook/explanation/owl-format-variants/) in the OBook.

OWL[](#term-OWL "Link to this term")
:   An ontology language that uses constructs from Description Logic. OWL is not itself an ontology format, it can be serialized
    through different [Ontology Formats](#term-Ontology-Format) such as [Functional Syntax](#term-Functional-Syntax), and it can be mapped to [RDF](#term-RDF) and serialized via an RDF format.

    * See also [OWL Formats](https://oboacademy.github.io/obook/explanation/owl-format-variants/) in the OBook.

RDF[](#term-RDF "Link to this term")
:   A [Datamodel](#term-Datamodel) consisting of simple [Subject](#term-Subject) [Predicate](#term-Predicate) [Object](#term-Object) Triples organized into an RDF [Graph](#term-Graph)

    * See also [OWL Formats](https://oboacademy.github.io/obook/explanation/owl-format-variants/) in the OBook.

FunOWL[](#term-FunOWL "Link to this term")
:   FunOWL is a Python Ontology Library that provides a simple API for working with OWL ontologies
    conceptualized using the native OWL OWL Functional Syntax representation.

    * See <https://github.com/Harold-Solbrig/FunOWL>

Functional Syntax[](#term-Functional-Syntax "Link to this term")
:   A syntax / [Ontology Format](#term-Ontology-Format) that directly expresses the [OWL](#term-OWL) data model.

    * See also [OWL Formats](https://oboacademy.github.io/obook/explanation/owl-format-variants/) in the OBook.

OBO Format[](#term-OBO-Format "Link to this term")
:   An [Ontology Format](#term-Ontology-Format) designed for easy viewing, direct editing, and readable diffs. It is popular in bioinformatics,
    but not widely used or known outside the genomics sphere. OBO is mapped to OWL, but only expresses a subset, and provides some OWL
    abstractions in a more easy to understand fashion.

    * See: <https://owlcollab.github.io/oboformat/doc/obo-syntax.html>
    * See also [OWL Formats](https://oboacademy.github.io/obook/explanation/owl-format-variants/) in the OBook.

Pronto[](#term-Pronto "Link to this term")
:   An Ontology Library for parsing [OBO Format](#term-OBO-Format) with some support for [OWL](#term-OWL) files.
    OAK provides a wrapper around Pronto via the [Pronto / OBO Files Adapter](packages/implementations/pronto.html#pronto-implementation).

    * See: <https://github.com/althonos/pronto>

OBO Graphs[](#term-OBO-Graphs "Link to this term")
:   A JSON-based serialization [Ontology Format](#term-Ontology-Format) and also a [Datamodel](#term-Datamodel) for representing Ontology Graphs.
    OBO Graphs are designed to be an abstraction that is more suited to data science tasks than
    [OWL](#term-OWL) or [RDF](#term-RDF), and utilizes a different [Ontology Graph Projection](#term-Ontology-Graph-Projection) than RDF.

Input Selector[](#term-Input-Selector "Link to this term")
:   A syntax that provides a shorthand for selecting an Adapter to communicate with an ontology. These may
    be command line based or for a remote endpoint. The syntax is typically `<selector>:<path>`
    but if a path is specified, a default adapter will be used.

    * See [Ontology Adapter Selectors](packages/selectors.html#selectors).

OWL Annotation[](#term-OWL-Annotation "Link to this term")
:   In the context of [OWL](#term-OWL), the term [Annotation](#term-Annotation) means a piece of metadata that does not have a strict logical
    interpretation. Annotations can be on entities, for example, [Label](#term-Label) annotations, or annotations can be on Axioms.

    * See [Section 8.1 in the OWL primer](https://www.w3.org/TR/owl2-primer/#Annotating_Axioms_and_Entities)

Named Individual[](#term-Named-Individual "Link to this term")
:   An [Ontology Element](#term-Ontology-Element) that represents an instance of a class. For example, the instance “John” or “John’s heart”.
    Note that instances are not commonly directly represented in bio-ontologies, but may be more common
    in other domains.

    * See [Section 4.1 in the OWL primer](https://www.w3.org/TR/owl2-primer/#Classes_and_Instances)

Property[](#term-Property "Link to this term")
:   An [Ontology Element](#term-Ontology-Element) that represents an attribute or a characteristic of an element.
    In [OWL](#term-OWL), properties are divided into disjoint categories:

    > * [ObjectProperty](#term-ObjectProperty)
    > * [AnnotationProperty](#term-AnnotationProperty)
    > * [DatatypeProperty](#term-DatatypeProperty)

ObjectProperty[](#term-ObjectProperty "Link to this term")
:   In OWL, an [ObjectProperty](#term-ObjectProperty) is a [Property](#term-Property) that connects two [Named Individuals](#term-Named-Individual).
    Object Properties are also used in [Class](#term-Class) Axioms, to express generalizations about
    how instances of those classes are necessarily related.

    * See [Section 4.4 in the OWL primer](https://www.w3.org/TR/owl2-primer/#Object_Properties)

AnnotationProperty[](#term-AnnotationProperty "Link to this term")
:   In OWL, an [AnnotationProperty](#term-AnnotationProperty) is a [Property](#term-Property) that connects an [Ontology Element](#term-Ontology-Element) to
    another element for the purposes of assigning metadata. Annotation Properties are “logically
    silent”. In OAK interfaces, we typically use the term Metadata property when
    referring to annotation properties.

DatatypeProperty[](#term-DatatypeProperty "Link to this term")
:   In OWL, a [DatatypeProperty](#term-DatatypeProperty) is a [Property](#term-Property) that connects an [Ontology Element](#term-Ontology-Element) to
    a Literal. Datatype properties are not widely used in most bio-ontologies,
    and currently OAK has limited support for working with them.

Definition[](#term-Definition "Link to this term")
:   The term “definition” usually means a textual definition that provides clear, operational, necessary and sufficient
    conditions for a [Term](#term-Term). A [Logical Definition](#term-Logical-Definition) refers to a definition that is written in some
    formal computable language such as FOL or [OWL](#term-OWL).

Logical Definition[](#term-Logical-Definition "Link to this term")
:   A [Logical Definition](#term-Logical-Definition) is a particular kind of Axiom that is used to provide a
    definition of a term that is *computable*.

    * See [Logical Definitions](guide/logical-definitions.html#logical-definitions).

Subset[](#term-Subset "Link to this term")
:   An [Ontology Element](#term-Ontology-Element) that represents a named collection of elements, typically grouped for some purpose.
    Subsets are commonly used in ontologies like the [Gene Ontology](#term-Gene-Ontology).

Reasoner[](#term-Reasoner "Link to this term")
:   An ontology tool that will perform inference over an ontology to yield new *axioms* (e.g. new [Edges](#term-Edge)) or
    to determine if an ontology is logically Coherent.

    * See [Reasoning](https://oboacademy.github.io/obook/reference/reasoning/) in the OBook.
    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Reasoning[](#term-Reasoning "Link to this term")
:   See [Reasoner](#term-Reasoner) and [Entailed](#term-Entailed)

Bioportal[](#term-Bioportal "Link to this term")
:   An Ontology Repository that is a comprehensive collection of multiple biologically relevant ontologies.
    Bioportal exposes an API endpoint, that is utilized by the OAK [Bioportal Adapter](packages/implementations/bioportal.html#bioportal-implementation).

    * See <https://bioportal.bioontology.org/>
    * See [Bioportal Adapter](packages/implementations/bioportal.html#bioportal-implementation).

OntoPortal[](#term-OntoPortal "Link to this term")
:   A framework for Ontology Repositories that is used by [Bioportal](#term-Bioportal),
    as well as AgroPortal, EcoPortal, etc.
    - See [Bioportal Adapter](packages/implementations/bioportal.html#bioportal-implementation).

Asserted[](#term-Asserted "Link to this term")
:   An Axiom or [Edge](#term-Edge) that is directly asserted in an ontology,
    as opposed to being [Entailed](#term-Entailed). Note that asserted edges or axioms usually
    correspond to Direct (one-hop) edges, but this isn’t always the case.

    * See [Reasoning](https://oboacademy.github.io/obook/reference/reasoning/) in the OBook.

Entailed[](#term-Entailed "Link to this term")
:   An Axiom or [Edge](#term-Edge) that is is inferred by a [Reasoner](#term-Reasoner).
    Note that all asserted edges or axioms are also entailed. Note also that sometimes
    entailed axioms can include trivial [Tautologies](#term-Tautology).

    * See [Reasoning](https://oboacademy.github.io/obook/reference/reasoning/) in the OBook.
    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Graph Traversal[](#term-Graph-Traversal "Link to this term")
:   A strategy for walking [graphs](#term-Graph), such as from a start node to all
    ancestors or descendants. In some cases, graph traversal can be used in place of
    [Reasoning](#term-Reasoning). See the section on [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the OAK guide.

    * See also [Relationships and Graphs](guide/relationships-and-graphs.html#relationships-and-graphs) in the Guide.

Reflexive[](#term-Reflexive "Link to this term")
:   A [Edge](#term-Edge) or Axiom that connects an [Ontology Element](#term-Ontology-Element) to itself.
    These are trivially true ([Tautology](#term-Tautology)), but in general these are included by
    default in operations involving [Reasoning](#term-Reasoning) and [Graph Traversal](#term-Graph-Traversal).
    See also the [`RO guide to reflexivity<https://oborel.github.io/obo-relations/reflexivity/>`\_](#id7).

Tautology[](#term-Tautology "Link to this term")
:   A Axiom or [Edge](#term-Edge) that is trivially true.

OLS[](#term-OLS "Link to this term")
:   Ontology Lookup Service. An Ontology Repository that is a curated collection of multiple biologically relevant ontologies,
    many from OBO.
    OLS exposes an API endpoint, that is utilized by the OAK OLS [Implementation](#term-Implementation)

    * See <https://www.ebi.ac.uk/ols/index>
    * See [Ontology Lookup Service (OLS) Adapter](packages/implementations/ols.html#ols-implementation).

Triplestore[](#term-Triplestore "Link to this term")
:   A [Graph](#term-Graph) database that stores [Triples](#term-Triple) in a [RDF](#term-RDF) [Graph](#term-Graph). Triplestores are used to
    store [Ontology](#term-Ontology) data, and to provide [SPARQL](#term-SPARQL) querying over the data.

SPARQL[](#term-SPARQL "Link to this term")
:   A Query Language for querying [RDF](#term-RDF) [Graphs](#term-Graph). SPARQL is the standard query language for
    [Triplestores](#term-Triplestore). SPARQL queries are typically executed against a remote SPARQL Endpoint
    but they can also be executed against a local RDF file.
    OAK typically abstracts away from languages like SPARQL, but it is possible to pass-through
    SPARQL.

SQL[](#term-SQL "Link to this term")
:   A Query Language for querying relational databases. While the use of [SPARQL](#term-SPARQL) is more common in
    for ontologies, one of the most performant OAK [Implementations](#term-Implementation) is a [Semantic SQL](#term-Semantic-SQL) database.

Ubergraph[](#term-Ubergraph "Link to this term")
:   A:term:Triplestore and a Ontology Repository that allows for [SPARQL](#term-SPARQL) querying of integrated OBO ontologies.
    Accessible via [Ubergraph Adapter](packages/implementations/ubergraph.html#ubergraph-implementation).
    Ubergraph includes inferred [Relation Graph](#term-Relation-Graph) edges as triples.

    * See <https://github.com/INCATools/ubergraph>
    * See [Ubergraph Adapter](packages/implementations/ubergraph.html#ubergraph-implementation).

Ontobee[](#term-Ontobee "Link to this term")
:   A [Triplestore](#term-Triplestore) and a Ontology Repository that allows for [SPARQL](#term-SPARQL) querying of integrated OBO ontologies.
    Accessible via [Ontobee Adapter](packages/implementations/ontobee.html#ontobee-implementation).

    * See <http://www.ontobee.org/>
    * See [Ontobee Adapter](packages/implementations/ontobee.html#ontobee-implementation).

Semantic SQL[](#term-Semantic-SQL "Link to this term")
:   Semantic SQL is a proposed standardized schema for representing any RDF/OWL ontology, plus a set of tools for building
    a database conforming to this schema from RDF/OWL files.

    * See [Semantic-SQL](https://github.com/INCATools/semantic-sql)

SKOS[](#term-SKOS "Link to this term")
:   Simple Knowledge Organization System (SKOS) is a lightweight vocabulary and data model for representing
    terminologies and ontologies. It has some high level similarities to [OWL](#term-OWL), in that it organizes
    knowledge using units such as [Concepts](#term-Concept), together with relationships between them, but
    there are a number of differences and the systems are partly complementary.
    In the bio-ontology community and many other communities, OWL is
    predominantly used, but OWL ontologies are frequently augmented with SKOS in order to represent things
    like mappings and term metadata.

Gene Ontology[](#term-Gene-Ontology "Link to this term")
:   Aka GO. A widely used ontology for bioinformatics and molecular biology. Many of the ontologies in OBO have
    adopted many of the conventions of the GO.

Diff[](#term-Diff "Link to this term")
:   A representation of an individual difference between two [Ontologies](#term-Ontology).

    * See [Differ Interface](packages/interfaces/differ.html#differ-interface).

Patch[](#term-Patch "Link to this term")
:   A representation of a set of [Diffs](#term-Diff) that are intended to be applied.

    * See [Patcher Interface](packages/interfaces/patcher.html#patcher-interface).

KGCL[](#term-KGCL "Link to this term")
:   Knowledge Graph Change Language (KGCL) is a [Datamodel](#term-Datamodel) for communicating desired changes (aka [Patch](#term-Patch)) to an ontology.
    It can also be used to communicate [Diffs](#term-Diff) between two ontologies. See [KGCL docs](https://github.com/INCATools/kgcl).

    * See [Patcher Interface](packages/interfaces/patcher.html#patcher-interface).

Semantic Similarity[](#term-Semantic-Similarity "Link to this term")
:   A means of measuring similarity between either pairs of ontology concepts, or between entities annotated using ontology
    concepts. There is a wide variety of different methods for calculating semantic similarity, for example Jaccard Similarity
    and [Information Content](#term-Information-Content) based measures.

Information Content[](#term-Information-Content "Link to this term")
:   A measure of how informative an ontology concept is; broader concepts are less informative as they encompass many things,
    whereas more specific concepts are more unique. This is usually measured as `-log2(Pr(term))`. The method of calculating
    the probability varies, depending on which predicates are taken into account (for many ontologies, it makes sense to
    use part-of as well as is-a), and whether the probability is the probability of observing a descendant term, or of an
    entity annotated using that term.

Iterator[](#term-Iterator "Link to this term")
:   A programming language construct used frequently in OAK - it allows for passing of results from API calls without fetching
    everything in advance. See <https://realpython.com/python-iterators-iterables/>.

Interface[](#term-Interface "Link to this term")
:   A programmatic abstraction that allows us to focus on *what* something should do rather than *how* it is done.
    Contrast with Interface. The *how* is managed by an [Implementation](#term-Implementation).

    * See [Interfaces](packages/interfaces/index.html#interfaces).

Implementation[](#term-Implementation "Link to this term")
:   Also known as Adapter. Typically the details of implementation should not
    be exposed, and developers of applications that use OAK should always Code to the Interface.
    For example, the method to query for all [Relationships](#term-Relationship) from a term should
    have the same meaning regardless of whether the adapter *implementing* the interface is a remote
    triplestore like [Ubergraph](#term-Ubergraph), a [Semantic SQL](#term-Semantic-SQL) adapter, or a local [OBO Graphs](#term-OBO-Graphs) file.
    See the list of [all implementations](packages/implementations/index.html#implementations)

    * See [Implementations](packages/implementations/index.html#implementations).

Datamodel[](#term-Datamodel "Link to this term")
:   Aka schema. OAK follows a pluralistic worldview, and includes many different
    datamodels for different purposes. Examples include:

    > * The [KGCL](#term-KGCL) data model, for representing [Diffs](#term-Diff)
    > * The [OBO Graphs](#term-OBO-Graphs) data model, for representing ontologies through simple [Ontology Graph Projections](#term-Ontology-Graph-Projection)
    > * A data model for representing [Text Annotation](#term-Text-Annotation) results
    > * The [SSSOM](#term-SSSOM) data model, for representing [Mappings](#term-Mapping)
    > * A data model for representing [Semantic Similarity](#term-Semantic-Similarity) results

    * See [Datamodels](packages/interfaces/search.html#datamodels).

OntoGPT[](#term-OntoGPT "Link to this term")
:   A framework built on OAK that combines ontologies and Large Language Models.

    * See <https://github.com/monarch-initiative/ontogpt/>
