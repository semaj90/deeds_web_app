<!-- source: https://incatools.github.io/ontology-access-kit/faq/ontologies.html -->

# FAQ: Ontologies[](#faq-ontologies "Link to this heading")

## What is an ontology?[](#what-is-an-ontology "Link to this heading")

See the section [Basics](../intro/tutorial01.html#basics) in the [The OAK Guide](../guide/index.html#guide).

## Do we need ontologies now we have ChatGPT?[](#do-we-need-ontologies-now-we-have-chatgpt "Link to this heading")

Large Language Models (LLMs) fine-tuned on instruction tasks display impressive abilities to work
with knowledge using a purely natural language interface. However, at this time, LLMs lack any
grounding for the answers they provide, something ontologies are very good at.

The OAK developers are very interested in the fusion of LLM research and knowledge-based ontology
research. See our [OntoGPT](../glossary.html#term-OntoGPT) project for examples.

## What is OWL?[](#what-is-owl "Link to this heading")

OWL (Web Ontology Language) is a data model for expressing ontologies, oriented around
set-theoretic logical Axioms.

See [OWL](../glossary.html#term-OWL).

## What is OBO Format?[](#what-is-obo-format "Link to this heading")

OBO Format is a simple format for expressing a subset of OWL in a way that is easily
read and produced.

See [OBO Format](../glossary.html#term-OBO-Format).

## What is OBO[](#what-is-obo "Link to this heading")

OBO (Open Bio Ontologies) is a repository of ontologies intending to conform to common
standards.

Note

OBO does not require OBO Format.

## What’s a synonym and how do I access them?[](#what-s-a-synonym-and-how-do-i-access-them "Link to this heading")

See the section [Aliases and Synonyms](../guide/aliases.html#aliases) in the OAK guide.

You can query for synonyms on the command line:

```
runoak -i sqlite:obo:cl aliases "T cell"

```

Ancestor statistics[](#id2 "Link to this table")

| curie | pred | alias |
| --- | --- | --- |
| CL:0000084 | rdfs:label | T cell |
| CL:0000084 | oio:hasExactSynonym | T lymphocyte |
| CL:0000084 | oio:hasExactSynonym | T-cell |
| CL:0000084 | oio:hasExactSynonym | T-lymphocyte |
| CL:0000084 | oio:hasRelatedSynonym | immature T cell |
| CL:0000084 | oio:hasRelatedSynonym | mature T cell |
