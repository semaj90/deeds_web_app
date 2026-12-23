<!-- source: https://incatools.github.io/ontology-access-kit/faq/general.html -->

# FAQ: General[](#faq-general "Link to this heading")

## What is OAK?[](#what-is-oak "Link to this heading")

OAK is for both technical and non-technical users of ontologies. Non-technical users can use the [CLI](../howtos/fhir-conversions.html#cli) to
query ontologies in a variety of ways. Technical users can write Python code that uses the OAK library to
perform ontology-related tasks, ranging from basic lookup, search, graph traversals, validation, data annotation,
mapping, and OWL processing.

## Are there any tutorials for OAK?[](#are-there-any-tutorials-for-oak "Link to this heading")

Yes! There are a few sources:

* The main [Tutorial](../intro/index.html#tutorial) on this site
* The OBO Academy OAK command line tutorial (<https://doi.org/10.5281/zenodo.7708963>)
* The Monarch OAK tutorial for Python developers ([Video](https://www.youtube.com/watch?v=nVTWazO_Gu0))

## Are there runnable examples of how to use OAK?[](#are-there-runnable-examples-of-how-to-use-oak "Link to this heading")

There are three main sources of examples:

* notebooks
* Python “docstrings” that are present throughout the [OAK Library Documentation](../packages/index.html#packages) documentation
* Unit tests, in the tests folder of the GitHub repo.

## I am familiar with both Python and Ontologies. Where should I start?[](#i-am-familiar-with-both-python-and-ontologies-where-should-i-start "Link to this heading")

See the list of all methods in all interfaces, in the package documentation:

* [Interfaces](../packages/interfaces/index.html#interfaces)

## I find ontologies confusing. Is there a general guide to help me?[](#i-find-ontologies-confusing-is-there-a-general-guide-to-help-me "Link to this heading")

Yes! See the [The OAK Guide](../guide/index.html#guide).

## Why is it called OAK?[](#why-is-it-called-oak "Link to this heading")

OAK stands for the Ontology Access Kit. The name was chosen to mirror a companion
package, the Ontology Development Kit (ODK), and also as a homage to Oakland, where
some of the OAK developers are based.

## How do I install OAK?[](#how-do-i-install-oak "Link to this heading")

See [Part 1: Getting Started](../intro/tutorial01.html#tutorial01) of the tutorial.

## Can I use OAK if I don’t know Python?[](#can-i-use-oak-if-i-don-t-know-python "Link to this heading")

OAK provides a fully-featured command line interface. See [Part 1: Getting Started](../intro/tutorial01.html#tutorial01) of the tutorial.

Once you have installed OAK (see above), you can use the command `runoak` to run any of
a large number of subcommands.

To get a full list, see:

```
runoak --help

```

Typically you use OAK in combination with an ontology from some source, specified with a selector,
for example:

```
runoak -i sqlite:obo:hp COMMAND OPTIONS... ARGUMENTS...

```

## Can I contribute to OAK?[](#can-i-contribute-to-oak "Link to this heading")

Please consult the [CONTRIBUTING.md](https://github.com/INCATools/ontology-access-kit/blob/main/.github/CONTRIBUTING.md) guide

## Is OAK just for bio-ontologies?[](#is-oak-just-for-bio-ontologies "Link to this heading")

No, OAK can be used for any ontology, provided certain minimal conventions are followed:

* the ontology should be available in a standard format like OWL (OR: should be available in a portal such as an [OntoPortal](../glossary.html#term-OntoPortal) portal)
* if the ontology uses non-standard properties for [Annotations](../glossary.html#term-Annotation), a mapping should be provided

## Can OAK access ontologies in ontology portals such as MatPortal or BioPortal?[](#can-oak-access-ontologies-in-ontology-portals-such-as-matportal-or-bioportal "Link to this heading")

Yes, OAK has a number of Adapters that can “talk to” a remote endpoint provided that
endpoint speaks a standard API such as the [OntoPortal](../glossary.html#term-OntoPortal) alliance API or the [OLS](../glossary.html#term-OLS) API.

See:

* [Bioportal Adapter](../packages/implementations/bioportal.html#bioportal-implementation)
* [Ontology Lookup Service (OLS) Adapter](../packages/implementations/ols.html#ols-implementation)

Note that not all OAK operations are supported for all endpoints. Some would be too expensive to do via
API calls.

Endpoints such as the [BioPortal](../glossary.html#term-Bioportal) API or the OLS excel in particular at tasks
such as [Text Annotation](../glossary.html#term-Text-Annotation), where it is possible to run a text against a large bank
of ontologies without having to download any locally.

For example, on the command line:

```
runoak -i bioportal: annotate "the quick brown fox"

```

## Can OAK access ontologies in triplestores such as OntoBee or Ubergraph?[](#can-oak-access-ontologies-in-triplestores-such-as-ontobee-or-ubergraph "Link to this heading")

Yes, see:

* [Ubergraph Adapter](../packages/implementations/ubergraph.html#ubergraph-implementation)
* [Ontobee Adapter](../packages/implementations/ontobee.html#ontobee-implementation)

Note that different triplestores will have different selections of ontologies loaded,
and the loads may not be synchronized, so results may differ.

Additionally, each triplestore has different capabilities (e.g. full text search), and may store
ontologies differently. For example, [Ubergraph](../glossary.html#term-Ubergraph) stores the full [Relation Graph](../glossary.html#term-Relation-Graph)
closure, which is particularly convenient for OAK graph operations. Some graph operations
involving ancestry over arbitrary sets of [predicates](../glossary.html#term-Predicate) may not be possible on
other triplestores.

## Can OAK access local files?[](#can-oak-access-local-files "Link to this heading")

Yes. The main use case for OAK is accessing an ontology or ontologies serialized in some standard
format and stored locally on disk.

## Can OAK access OBO Format files?[](#can-oak-access-obo-format-files "Link to this heading")

Yes. There are currently two adapters for working with OBO Format:

* [Pronto / OBO Files Adapter](../packages/implementations/pronto.html#pronto-implementation)
* simpleobo\_implementation

Currently pronto is the default. It is fast and implements the complete OBO Format specification.
However, it can be very rigorous in enforcing syntactic rules, and as a result some
ontologies will not load.

## Does OAK support all of OWL?[](#does-oak-support-all-of-owl "Link to this heading")

Currently supporting all of [OWL](../glossary.html#term-OWL) is out of scope for OAK. However, this should not
be a major blocker for most intended uses of OAK, as an application library.

The main application of OWL is for constructing and maintaining ontologies - after an
ontology is released, only a small subset of OWL constructs are typically used (e.g
SubClassOf, SomeValuesFrom, Annotations).

There are a variety of ways of consuming OWL in OAK

* The recommended way is to use [SQL Database Adapter](../packages/implementations/sqldb.html#sql-implementation), which works off of RDF/OWL compiled to sqlite3
* You can also use [FunOwl Adapter](../packages/implementations/funowl.html#funowl-implementation); the selector name is historical,
  but the adapter is now backed by `py-horned-owl` and is the default for local
  `.owl`, `.ofn`, `.omn`, and `.owx` paths
* You can use a local or remote OWL ontologies serialized as RDF via the sparql\_implementation
* Using a tool like ROBOT to convert an OWL ontology to a serialization like [OBO Format](../glossary.html#term-OBO-Format)

Note that in future it is likely that OAK will support a wider range of OWL constructs

## Does OAK support reasoning?[](#does-oak-support-reasoning "Link to this heading")

Currently OAK does not have access to [Reasoning](../glossary.html#term-Reasoning). But note that this is often not a limitation.

* OAK has the ability to traverse [ancestors](../glossary.html#term-Ancestor) and [descendants](../glossary.html#term-Descendant)
* [SQL Database Adapter](../packages/implementations/sqldb.html#sql-implementation) has transitive reasoning performed in advance, calculating the [Relation Graph](../glossary.html#term-Relation-Graph) closure

There is an experimental [ROBOT plugin](https://github.com/INCATools/oakx-robot) that can be used
to interface with an OWL reasoner via ROBOT.

We also have plans to interface with Rust reasoners such as [Whelk](https://github.com/INCATools/whelk.rs).

## Can I use OAK to do graph queries over ontologies?[](#can-i-use-oak-to-do-graph-queries-over-ontologies "Link to this heading")

On the command line you can use the commands `ancestors`, `tree`, `viz`, all of which are
variants of fetching and displaying ancestors.

## Can I use OAK to do lexical search?[](#can-i-use-oak-to-do-lexical-search "Link to this heading")

Yes. See [Search Syntax](../search-syntax.html#search-syntax)

## Can I use OAK as a text annotator?[](#can-i-use-oak-as-a-text-annotator "Link to this heading")

Yes. See the [Text Annotator Interface](../packages/interfaces/text-annotator.html#text-annotator-interface).
