<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/ontobee.html -->

# Ontobee Adapter[](#ontobee-adapter "Link to this heading")

## Documentation[](#documentation "Link to this heading")

*class* oaklib.implementations.ontobee.ontobee\_implementation.OntobeeImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *sparql\_wrapper: <module 'SPARQLWrapper' from '/home/runner/work/ontology-access-kit/ontology-access-kit/.venv/lib/python3.14/site-packages/SPARQLWrapper/\_\_init\_\_.py'> = None*, *graph: ~rdflib.graph.Graph = None*, *\_list\_of\_named\_graphs: ~typing.List[str] = None*, *\_subset\_uris: ~typing.Dict[str*, *~typing.List[str]] = None*, *max\_concurrent\_queries: int = 4*)[[source]](../../_modules/oaklib/implementations/ontobee/ontobee_implementation.html#OntobeeImplementation)[](#oaklib.implementations.ontobee.ontobee_implementation.OntobeeImplementation "Link to this definition")
:   An OAK adapter that standardizes access to the Ontobee sparql endpoint.

    Ontobee is the default linked data server for most OBO Foundry library ontologies.
    Ontobee has also been used for many non-OBO ontologies.

    To access this use the `ontobee:` [Input Selector](../../glossary.html#term-Input-Selector):

    * `ontobee:` - the default ontobee endpoint
    * `ontobee:uberon` - the uberon subgraph on ontobee

    This adapter implements:

    * [Basic Ontology Interface](../interfaces/basic.html#basic-ontology-interface)
    * [Search Interface](../interfaces/search.html#search-interface)
    * [Mapping Provider Interface](../interfaces/mapping-provider.html#mapping-provider-interface)
    * [OboGraph Interface](../interfaces/obograph.html#obograph-interface)

    Note

    To see the full range of methods implemented, see the documentation for the interfaces above.

    An OntobeeImplementation can be initialized directly:

    ```
    >>> from oaklib.implementations import OntobeeImplementation
    >>> oi = OntobeeImplementation()

    ```

    The default ontobee endpoint will be assumed

    Alternatively, use a selector:

    ```
    >>> from oaklib import get_adapter
    >>> oi = get_adapter("ontobee:")

    ```

    Or to access a specific ontology, such as the Vaccine Ontology:

    ```
    >>> oi = get_adapter("ontobee:vo")

    ```

    After that you can use any of the methods that OntoBee implements; e.g.

    ```
    >>> from oaklib.datamodels.vocabulary import IS_A
    >>> # uncomment to test
    >>> # for a in oi.ancestors("UBERON:0002398", predicates=[IS_A]):
    >>> #    print(a)

    ```

    ### Command Line[](#command-line "Link to this heading")

    ```
    $ runoak -i ontobee:uberon ancestors -p i UBERON:0002398

    ```

    ### Notes[](#notes "Link to this heading")

    This is a specialization the sparql implementation to
    allow access for ontologies on the [Ontobee](https://www.ontobee.org/) linked data server.

    See: <https://www.ontobee.org/>
