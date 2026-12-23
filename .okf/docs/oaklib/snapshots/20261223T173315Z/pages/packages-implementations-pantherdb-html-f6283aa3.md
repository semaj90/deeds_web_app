<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/pantherdb.html -->

# PantherDB Adapter[](#pantherdb-adapter "Link to this heading")

## Command Line Examples[](#command-line-examples "Link to this heading")

Use the `pantherdb` selector, with an optional NCBI Taxon local ID.

### Annotation[](#annotation "Link to this heading")

```
runoak -i pantherdb:9606 associations -Q subject UniProtKB:P04217 --no-autolabel

```

### Enrichment[](#enrichment "Link to this heading")

```
runoak -i pantherdb:9606 enrichment -U my-gene-ids.txt

```

### Mapping[](#mapping "Link to this heading")

```
runoak -i pantherdb:9606 mappings UniProtKB:P04217

```

## Code[](#code "Link to this heading")

*class* oaklib.implementations.pantherdb.pantherdb\_implementation.PantherDBImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *\_association\_index: ~oaklib.utilities.associations.association\_index.AssociationIndex = None*, *normalizers: ~typing.List[~oaklib.interfaces.association\_provider\_interface.EntityNormalizer] = <factory>*, *\_requests\_session: ~requests\_cache.session.CachedSession = None*, *taxon\_id: int | None = None*, *use\_protein\_ids: bool = True*)[[source]](../../_modules/oaklib/implementations/pantherdb/pantherdb_implementation.html#PantherDBImplementation)[](#oaklib.implementations.pantherdb.pantherdb_implementation.PantherDBImplementation "Link to this definition")
:   PantherDB implementation for OAK.

    This implementation provides access to PantherDB data and services.

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter("pantherdb:9606")
    >>> for assoc in adapter.associations(["UniProtKB:P04217"]):
    ...     print(assoc.object)

    ...
    GO:0005576
    ...

    ```

    In general this Adapter needs to be instantiated with a taxon\_id,
    which is the NCBI Taxon ID for the species of interest.

    If your input IDs are all HGNC gene IDs, this is inferred automatically.

    Note that currently the PantherDB API doesn’t distinguish between HGNC and NCBIGene IDs.
    Although you as the client will pass in CURIEs, only the numeric part is used, so matches
    may be more permissive than expected.
