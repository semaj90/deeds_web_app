<!-- source: https://incatools.github.io/ontology-access-kit/intro/tutorial03.html -->

# Part 3: Triplestore Backends[](#part-3-triplestore-backends "Link to this heading")

Previously we have been working with *local* ontology files in sqlite format, following the [Semantic SQL](../glossary.html#term-Semantic-SQL) schema.
We will now show how OAK can be used to access information in a remote [Triplestore](../glossary.html#term-Triplestore). The same approach can be used to
query local files in any [RDF](../glossary.html#term-RDF) format such as Turtle.

## Triplestore Concepts[](#triplestore-concepts "Link to this heading")

There are a number of triplestores that include ontology content queryable using [SPARQL](../glossary.html#term-SPARQL).

OAK includes built in support for a number of triplestores, including:

* [Ubergraph](../glossary.html#term-Ubergraph), an enriched triplestore containing a core set of biological ontologies
* [Ontobee](../glossary.html#term-Ontobee), a triplestore including all OBO Foundry ontologies
* Wikidata, a triplestore containing a broad set of knowledge encodes as triples
* LOV, (Linked Open Vocabularies), a triplestore containing generic semantic web ontologies and ontology-like schemas

Additionally, **OAK is capable of treating any local RDF file on disk as if it were a triplestore**

All triplestores are fairly standardized in that they all conform to the SPARQL standard. However, triplestores differ in
how they store ontologies, and different ontologies conform to different metadata standards. This means it can be challenging
writing code with uniform behavior across different triplestores. OAK attempts to bridge these differences as far as possible.
OAK interfaces specify the logical operation, and behind the scenes, OAK will emit the most appropriate SPARQL query.

## Ubergraph[](#ubergraph "Link to this heading")

For full documentation, see [Ubergraph Adapter](../packages/implementations/ubergraph.html#ubergraph-implementation)

### Connecting[](#connecting "Link to this heading")

In this example we will use the `ontologies()` method for [Basic Ontology Interface](../packages/interfaces/basic.html#basic-ontology-interface) to list
all ontologies the adapter knows about.

```
>>> from oaklib import get_adapter
>>> adapter = get_adapter("ubergraph:")
>>> for ont in adapter.ontologies():
...     print(ont)

...
bspo.owl
chebi.owl
...

```

### Basic Operations[](#basic-operations "Link to this heading")

```
>>> term_id = "UBERON:0002544"
>>> print(adapter.label(term_id))
digit
>>> print(adapter.definition(term_id))
A subdivision of the autopod that has as part a...

```

### Relationships[](#relationships "Link to this heading")

We can query for Asserted Relationships:

```
>>> for rel in adapter.relationships([term_id]):
...    print(rel)

...
('UBERON:0002544', 'RO:0002160', 'NCBITaxon:32523')
...
('UBERON:0002544', 'rdfs:subClassOf', 'UBERON:0005881')

```

And also for Entailed Relationships – this time specifying
the predicate IS\_A.

```
>>> from oaklib.datamodels.vocabulary import IS_A
>>> for rel in adapter.relationships([term_id], predicates=[IS_A], include_entailed=True):
...    print(rel)

...
('UBERON:0002544', 'rdfs:subClassOf', 'UBERON:0001062')
...

```
