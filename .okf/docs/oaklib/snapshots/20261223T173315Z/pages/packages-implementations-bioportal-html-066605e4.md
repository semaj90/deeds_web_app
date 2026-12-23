<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/bioportal.html -->

# Bioportal Adapter[](#bioportal-adapter "Link to this heading")

The Bioportal adapter uses [ontoportal-client](https://github.com/cthoyt/ontoportal-client) to connect to
any OntoPortal endpoint.

Warning

Highly incomplete!

So far this only implements:

* [Search Interface](../interfaces/search.html#search-interface)
* [Text Annotator Interface](../interfaces/text-annotator.html#text-annotator-interface)
* [Mapping Provider Interface](../interfaces/mapping-provider.html#mapping-provider-interface)

## API Keys[](#api-keys "Link to this heading")

First you will need to go to [BioPortal](https://bioportal.bioontology.org/) and get an API key, if you don’t already have one.

You will then need to set it:

```
runoak set-apikey bioportal YOUR-API-KEY

```

This stores it in an OS-dependent folder

## Command Line Examples[](#command-line-examples "Link to this heading")

Use the `bioportal` selector:

```
runoak -i bioportal: COMMAND [COMMAND-ARGUMENTS-AND-OPTIONS]

```

Currently ontology sub-selectors are not supported

### Search[](#search "Link to this heading")

```
runoak -i bioportal: search tentacle

```

Note that bioportal implements relevance-ranked search, so if you search with a multiword term like “octopus brain”,
after first returning any exact matches it will return matches to “octopus” and “brain”.

### Mappings[](#mappings "Link to this heading")

```
runoak -i bioportal: term-mappings UBERON:0002101  -O sssom -o my-mappings.sssom.tsv

```

Currently mappings may be missing some crucial metadata

## Code[](#code "Link to this heading")
