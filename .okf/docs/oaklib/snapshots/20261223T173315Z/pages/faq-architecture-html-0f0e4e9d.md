<!-- source: https://incatools.github.io/ontology-access-kit/faq/architecture.html -->

# FAQ: Architecture and Design[](#faq-architecture-and-design "Link to this heading")

## What is an interface?[](#what-is-an-interface "Link to this heading")

OAK is designed so that application developers can focus on *coding to an interface* without
worrying about the details of the implementation.

For example, the following code will talk to the SQLite backend for CL to find all IS\_A
descendants of “neuron”, and show them alongside their labels:

```
>>> from oaklib import get_adapter
>>> from oaklib.datamodels.vocabulary import IS_A
>>> adapter = get_adapter("sqlite:obo:cl")
>>> for d in adapter.descendants("CL:0000540", predicates=[IS_A]):
...     print(d, adapter.label(d))

...
CL:0011103 sympathetic neuron
...

```

In this case, the developer does not need to know anything about the underlying implementation.
It could be SQL or a flat file.

In this case, the `ancestors` and `label` methods are both part of the basic\_ontology\_imerface

The actual implementation when `sqlite:obo:cl` is used as an input selector is the [SQL Database Adapter](../packages/implementations/sqldb.html#sql-implementation),
but the application developer doesn’t need to know this.

## What is a Data Model?[](#what-is-a-data-model "Link to this heading")

A Datamodel is a way of structuring data for a particular domain. OAK takes a pluralistic
approach, and supports many different data models for different tasks. These are often coupled
with interfaces:

* [Basic Ontology Interface](../packages/interfaces/basic.html#basic-ontology-interface) avoids data models and yields simple structures like lists of tuples
* [Text Annotator Interface](../packages/interfaces/text-annotator.html#text-annotator-interface) uses the <https://w3id.org/oak/text-annotator> data model
* [Mapping Provider Interface](../packages/interfaces/mapping-provider.html#mapping-provider-interface) uses the [SSSOM](../glossary.html#term-SSSOM) data model
* [Class Enrichment Calculation Interface](../packages/interfaces/class-enrichment.html#class-enrichment-calculation-interface) uses the <https://w3id.org/oak/class-enrichment> data model
* [Patcher Interface](../packages/interfaces/patcher.html#patcher-interface) uses the [KGCL](../glossary.html#term-KGCL) data model
* [Association Provider Interface](../packages/interfaces/association-provider.html#association-provider-interface) uses the <https://w3id.org/oak/association> data model
* [Validator Interface](../packages/interfaces/validator.html#validator-interface) uses the <https://w3id.org/oak/validation>
* …

When used within Python, an object oriented structure is followed, where the different
attributes of the data model are accessed via `.` notation.

For example, [Mapping Provider Interface](../packages/interfaces/mapping-provider.html#mapping-provider-interface) provides a method `sssom_mappings` which
yields [Mapping](../glossary.html#term-Mapping) objects conforming to the SSSOM data model. A mapping object has fields like
`subject_id`:

```
>>> from oaklib import get_adapter
>>> adapter = get_adapter("tests/input/go-nucleus.obo")
>>> for mapping in adapter.sssom_mappings(["GO:0005886"], source="Wikipedia"):
...     print(mapping.subject_id, mapping.object_id)
GO:0005886 Wikipedia:Cell_membrane

```

OAK uses a mixture of native an external data models.

Native data models have the OAK w3id namespace - for example, <https://w3id.org/oak/class-enrichment>.

## What is an iterator and why does OAK use them so much?[](#what-is-an-iterator-and-why-does-oak-use-them-so-much "Link to this heading")

OAK uses iterators in place of lists in a lot of places, in order to make the
code more scalable and more amenable to streaming.

See [Iterator](../glossary.html#term-Iterator).
