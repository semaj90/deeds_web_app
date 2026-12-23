<!-- source: https://incatools.github.io/ontology-access-kit/guide/mappings.html -->

# Mappings and Cross-References[](#mappings-and-cross-references "Link to this heading")

[Mappings](../glossary.html#term-Mapping) are a way of connecting the same or similar concepts in different ontologies.
Historically, mappings have been handled very differently depending on the ontology or community:

* for [OBO Format](../glossary.html#term-OBO-Format) ontologies, the `xref` tag is used, which corresponds to `oboInOwl:hasDbXref`
* for many Linked Data resources, `owl:sameAs` is used
* for some ontologies, `owl:equivalentClass` Axioms are used
* in other cases, [SKOS](../glossary.html#term-SKOS) triples may be used
* sometimes mappings are distributed as simple CSV files, outside the ontology

In addition to the basic vocabulary used, the [Data Models](../glossary.html#term-Datamodel) for mappings differs a lot.

## SSSOM[](#sssom "Link to this heading")

The [Simple Standard for Sharing Ontological Mappings](https://w3id.org/sssom) (SSSOM) is a standard
for ontology mappings. It provides both a standard TSV/CSV format, and a standard way of encoding mappings in ontologies.

OAK uses SSSOM as its primary data model for mappings, except in the [Basic Ontology Interface](../packages/interfaces/basic.html#basic-ontology-interface) where
mappings are represented as simple lists of mapped CURIEs, without any metadata.

The [Mapping Provider Interface](../packages/interfaces/mapping-provider.html#mapping-provider-interface) provides a way to access mappings using the richer SSSOM model.

## Mappings in OAK[](#mappings-in-oak "Link to this heading")

To see all mappings for a concept or concept, you can use the mappings command.

See the [Notebook example on mappings](https://github.com/INCATools/ontology-access-kit/blob/main/docs/examples/Commands/Mappings.ipynb).

```
$ runoak -i sqlite:obo:uberon mappings UBERON:0000955
...
---
subject_id: UBERON:0000955
predicate_id: oio:hasDbXref
object_id: ZFA:0000008
mapping_justification: semapv:UnspecifiedMatching
subject_label: brain
subject_source: UBERON
object_source: ZFA
---
...

```

This will return YAML conforming to SSSOM by default. Like all OAK
commands, this also allows for other output formats.

To get this as SSSOM TSV:

```
$ runoak -i sqlite:obo:uberon mappings UBERON:0000955 --output-type sssom

```

uberon sssom mappings[](#id2 "Link to this table")

| subject\_id | subject\_label | predicate\_id | object\_id | mapping\_justification | subject\_source | object\_source |
| --- | --- | --- | --- | --- | --- | --- |
| UBERON:0000955 | brain | oio:hasDbXref | HBA:4005 | semapv:UnspecifiedMatching | UBERON | HBA |
| UBERON:0000955 | brain | oio:hasDbXref | MA:0000168 | semapv:UnspecifiedMatching | UBERON | MA |
| UBERON:0000955 | brain | oio:hasDbXref | MAT:0000098 | semapv:UnspecifiedMatching | UBERON | MAT |

Under the hood, OAK will query using standard mapping predicates, including
those from [SKOS](../glossary.html#term-SKOS) and OboInOwl.

Using the Python interface, there are two levels in which to access mappings.

* The [Basic Ontology Interface](../packages/interfaces/basic.html#basic-ontology-interface) provides a simple interface that exposes mappings as simple tuples
* The [Mapping Provider Interface](../packages/interfaces/mapping-provider.html#mapping-provider-interface) provides access to the full SSSOM model

### In Python[](#in-python "Link to this heading")

```
>>> from oaklib import get_adapter
>>> adapter = get_adapter("sqlite:obo:uberon")
>>> for m in adapter.sssom_mappings("UBERON:0000955"):
...    print(m.subject_id, m.object_id, m.predicate_id)

...
UBERON:0000955 CALOHA:TS-0095 oio:hasDbXref
UBERON:0000955 DHBA:10155 oio:hasDbXref
UBERON:0000955 EFO:0000302 oio:hasDbXref
...

```

## Directionality of mappings[](#directionality-of-mappings "Link to this heading")

While mappings are often thought of as bidirectional, this is not quite true in practice:

* Some mapping predicates such as `skos:broadMatch` and `skos:narrowMatch` are inherently directed, with the meaining inverted in the opposite direction
* Many mappings are only be asserted in one ontology, and may be “invisible” when queried from the mapped ontology

At the time of writing, most ontologies bundle mappings that are uncommitted oio:hasDbXref.

Additionally, most mappings are only asserted in one direction. This can be very confusing for
users of ontologies, as they often need special “insider knowledge” about which ontologies
provide which mappings.

We saw above that if we query the Uberon ontology for mappings for the Uberon concept “brain” (UBERON:0000955),
we get mappings to ZFA, because these mappings are bundled with Uberon.

OAK is smart enough to allow querying from either direction; e.g. if we query Uberon for a ZFA ID:

```
$ runoak -i sqlite:obo:uberon mappings ZFA:0000008
...
---
subject_id: UBERON:0000955
predicate_id: oio:hasDbXref
object_id: ZFA:0000008
mapping_justification: semapv:UnspecifiedMatching
subject_label: brain
subject_source: UBERON
object_source: ZFA
---
...

```

This is the exact same mapping – it doesn’t matter if we query for ZFA:0000008 or UBERON:0000955.

But note if we query *in the ZFA ontology* for the Uberon term we don’t get it. This returns no results:

```
$ runoak -i sqlite:obo:zfa mappings UBERON:0000955

```

If we query for the ZFA ID we see the complete set of ZFA mappings for that term:

```
$ runoak -i sqlite:obo:zfa mappings ZFA:0000008
...
subject_id: ZFA:0000008
predicate_id: oio:hasDbXref
object_id: TAO:0000008
mapping_justification: semapv:UnspecifiedMatching
subject_label: brain
subject_source: ZFA
object_source: TAO
...

```

So ZFA bundles mappings to TAO, but not UBERON.

At the time of writing, ZFA *does* bundle mappings to CL:

```
$ runoak -i sqlite:obo:zfa mappings CL:0000540
...
predicate_id: oio:hasDbXref
mapping_justification: semapv:UnspecifiedMatching
subject_id: ZFA:0009248
subject_label: neuron
object_id: CL:0000540
subject_source: ZFA
object_source: CL
...

```

In the future, OAK may have easier ways to query a union of ontologies, and OBO ontologies may
redistribute reciprocal mappings, but for now it helps to know how each ontology handles mappings to
use these effectively.

## Support for SSSOM[](#support-for-sssom "Link to this heading")

Currently SSSOM is supported as an *export* format, and as an internal datamodel, but not as an *import* format. Currently the only
way to access mappings is if they are bundled with the ontology. Note that bundled mappings typically lack
a lot the rich metadata that is distributed with SSSOM.

For working directly with SSSOM files you can use the
[SSSOM Python library](https://github.com/mapping-commons/sssom-py).

## Generating Mappings[](#generating-mappings "Link to this heading")

OAK also includes a functionality for *generating* mappings, via the lexmatch command.

See the [Lexmatch tutorial](https://oboacademy.github.io/obook/tutorial/lexmatch-tutorial/) on OBO Academy.

## Further reading[](#further-reading "Link to this heading")

* [Mappings in SSSOM](https://oboacademy.github.io/obook/tutorial/sssom-manual/)
* [Lexmatch tutorial](https://oboacademy.github.io/obook/tutorial/lexmatch-tutorial/)
* [Mapping Provider Interface](../packages/interfaces/mapping-provider.html#mapping-provider-interface)
