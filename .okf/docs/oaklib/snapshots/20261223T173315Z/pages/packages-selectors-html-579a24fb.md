<!-- source: https://incatools.github.io/ontology-access-kit/packages/selectors.html -->

# Ontology Adapter Selectors[](#ontology-adapter-selectors "Link to this heading")

In the command line interface and in Python code, *descriptors* can be used as a shorthand way to refer to either a local or remote ontology, plus
a method for parsing/querying it. The OntologyResource that is returned can be used
to instantiate an implementation. The descriptors can also be used in the [CLI](../howtos/fhir-conversions.html#cli)

Note

Ontologies are available in a sometimes bewildering range of formats. One thing that constantly
trips people up is the distinction between ontology *language* and *serialization*. OWL is an ontology
language, *not* a syntax. OWL has its own syntaxes such as Manchester Syntax, OWL-XML and Functional Syntax’ – additionally
it can be \*mapped\* to RDF, which is its \*own\* datamodel/language, with its \*own\* serializations (:term:`Turtle,
RDF/XML (NOT the same as OWL-XML), JSON-LD, …). Confusing, huh? We are doing our best in this library
to simplify things for you the user, please be patient!

## Syntax[](#syntax "Link to this heading")

A descriptor is EITHER:

> * prefixed with a *scheme* OR
> * is a [\*](#id1)path (in which case the scheme is inferred)

## Examples[](#examples "Link to this heading")

Examples of scheme-less descriptors, implicit implementation:

* `tests/input/go-nucleus.obo` - local [OBO Format](../glossary.html#term-OBO-Format) file loaded with pronto
* `tests/input/go-nucleus.json` - local [OBO Graphs](../glossary.html#term-OBO-Graphs) json format file loaded with pronto
* `tests/input/go-nucleus.owl` - local OWL file loaded with the horned-owl-backed [FunOwl Adapter](implementations/funowl.html#funowl-implementation)
* `tests/input/go-nucleus.ofn` - local [Functional Syntax](../glossary.html#term-Functional-Syntax) OWL file loaded with the horned-owl-backed [FunOwl Adapter](implementations/funowl.html#funowl-implementation)
* `tests/input/go-nucleus.omn` - local Manchester OWL file loaded with the horned-owl-backed [FunOwl Adapter](implementations/funowl.html#funowl-implementation)
* `tests/input/go-nucleus.owx` - local OWL/XML file loaded with the horned-owl-backed [FunOwl Adapter](implementations/funowl.html#funowl-implementation)
* `tests/input/go-nucleus.owl.ttl` - local OWL Turtle file (loaded with rdflib at the moment, may change)
* `tests/input/go-nucleus.db` - local sqlite3 db loaded with SqlImplementation
* `http://purl.obolibrary.org/obo/pato.obo` - NOT IMPLEMENTED; download locally for now
* `http://purl.obolibrary.org/obo/pato.owl` - NOT IMPLEMENTED; download locally for now

Examples of explicit schemes:

* `sparql:tests/input/go-nucleus.owl.ttl` - local OWL file in turtle serialization
* `sparql:tests/input/go-nucleus.owl` - local OWL file (RDF/XML assumed unless explicit format option passed)
* `pronto:tests/input/go-nucleus.obo` - local [OBO Format](../glossary.html#term-OBO-Format) file loaded with pronto
* `pronto:tests/input/go-nucleus.json` - local [OBO Graphs](../glossary.html#term-OBO-Graphs) json format file loaded with pronto
* `pronto:tests/input/go-nucleus.owl` - local OWL rdf/xml format file (loaded with pronto at the moment may change)
* `owl:tests/input/go-nucleus.owl` - local OWL file loaded with the horned-owl-backed OWL object model
* `funowl:tests/input/go-nucleus.owl` - backward-compatible alias for the horned-owl-backed OWL object model
* `funowl:tests/input/go-nucleus.ofn` - local [Functional Syntax](../glossary.html#term-Functional-Syntax) OWL file loaded with the horned-owl-backed OWL object model
* `pronto:tests/input/go-nucleus.db` - local sqlite3 db loaded with SqlImplementation
* `prontolib:pato.obo` - remote [OBO Format](../glossary.html#term-OBO-Format) file loaded from OBO Library with pronto
* `prontolib:pato.owl` - remote owl format file loaded from OBO Library with pronto
* `sqlite:tests/input/go-nucleus.db` - local SQLite file
* `sqlite:tests/input/go-nucleus.owl` - convert OWL to SQLite and query using sql\_implementation
* `sqlite:obo:go` - pre-made SQLite from [Semantic SQL](../glossary.html#term-Semantic-SQL) registry
* `bioportal:` all of bioportal
* `bioportal:pato` pato in bioportal
* `ontobee:` all of ontobee
* `ontobee:pato` pato in ontobee
* `ols:` all of OLS
* `ols:pato` pato in OLS (NOT IMPLEMENTED)
* `ubergraph:` all of OLS
* `ubergraph:pato` pato in ubergraph

See [CLI](../howtos/fhir-conversions.html#cli) for more examples

## Schemes[](#schemes "Link to this heading")

### pronto[](#pronto "Link to this heading")

Implementation: [Pronto / OBO Files Adapter](implementations/pronto.html#pronto-implementation)

The slug is a path to a file on disk. Must be in obo or owl or json

### prontolib[](#prontolib "Link to this heading")

Implementation: [Pronto / OBO Files Adapter](implementations/pronto.html#pronto-implementation)

The slug is the name of the resource on obo, e.g. pato.obo, cl.owl

### sqlite[](#sqlite "Link to this heading")

Implementation: [SQL Database Adapter](implementations/sqldb.html#sql-implementation)

The slug is the path to the sqlite .db file on local disk

### obosqlite[](#obosqlite "Link to this heading")

Implementation: [SQL Database Adapter](implementations/sqldb.html#sql-implementation)

The slug is the name of the ontology, e.g ‘hp’, ‘uberon’

TODO: download from s3

### ontobee[](#ontobee "Link to this heading")

Implementation: [Ontobee Adapter](implementations/ontobee.html#ontobee-implementation)

Currently the slug is ignored

### ols[](#ols "Link to this heading")

Implementation: [Ontology Lookup Service (OLS) Adapter](implementations/ols.html#ols-implementation)

Currently the slug is ignored

### bioportal[](#bioportal "Link to this heading")

Implementation: [Bioportal Adapter](implementations/bioportal.html#bioportal-implementation)

Currently the slug is ignored

### owl and funowl[](#owl-and-funowl "Link to this heading")

Implementation: [FunOwl Adapter](implementations/funowl.html#funowl-implementation)

The `owl:` selector loads local OWL files with the py-horned-owl-backed OWL
object model. The older `funowl:` selector name is retained as a
backward-compatible alias. Plain local paths ending in `.owl`, `.ofn`, `.omn`, or
`.owx` also resolve to this implementation by default; use an explicit scheme
such as `sqlite:` or `sparql:` to force a different backend.

## Functions[](#functions "Link to this heading")

oaklib.selector.get\_adapter(*descriptor: str | Path | InputSpecification*, *format: str = None*, *implements: Type[T] | None = None*, *\*\*kwargs*) → T[[source]](../_modules/oaklib/selector.html#get_adapter)[](#oaklib.selector.get_adapter "Link to this definition")
:   Gets an adapter (implementation) for a given descriptor.

    OAK allows for multiple different *adapters* (aka *implementations*);
    for example, SQLImplementation and BioPortalImplementation.

    This function allows you to get an adapter for a given descriptor.
    A descriptor combines a *scheme* followed by a colon symbol, and then
    optionally additional information that specifies how to access a particular
    resource or ontology within that scheme.

    ### Example:[](#example "Link to this heading")

    If you omit the scheme then OAK will try to guess the scheme based on the
    suffix of the descriptor

    If you want to pass extra information through to the implementation
    class, you can do so with keyword arguments:

    param descriptor:
    :   The input specification, path to a YAML describing an input specification,
        or a shorthand string for instantiating an ontology interface

    param format:
    :   file format/syntax, e.g obo, turtle

    param kwargs:
    :   Keyword arguments to pass through to the implementation class

    return:
    :   An instantiated interface

oaklib.selector.add\_associations(*adapter: [AssociationProviderInterface](interfaces/association-provider.html#oaklib.interfaces.association_provider_interface.AssociationProviderInterface "oaklib.interfaces.association_provider_interface.AssociationProviderInterface")*, *descriptor: str*, *format: str = None*, *normalizers: List[Normalizer] | None = None*, *primary\_knowledge\_source: str | None = None*, *aggregator\_knowledge\_source: str | None = None*) → None[[source]](../_modules/oaklib/selector.html#add_associations)[](#oaklib.selector.add_associations "Link to this definition")
:   Adds associations to an adapter.

    Parameters:
    :   * **adapter**
        * **descriptor**
        * **format**
        * **normalizers**

    Returns:

oaklib.selector.get\_implementation\_from\_shorthand(*descriptor: str*, *format: str = None*) → [BasicOntologyInterface](interfaces/basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")[[source]](../_modules/oaklib/selector.html#get_implementation_from_shorthand)[](#oaklib.selector.get_implementation_from_shorthand "Link to this definition")
:   Gets an adapter (implementation) for a given descriptor.

    Parameters:
    :   * **descriptor**
        * **format**

    Returns:

    Deprecated since version 0.5.0: Use get\_adapter instead

oaklib.selector.get\_implementation\_class\_from\_scheme(*scheme: str*) → Type[OntologyInterface][[source]](../_modules/oaklib/selector.html#get_implementation_class_from_scheme)[](#oaklib.selector.get_implementation_class_from_scheme "Link to this definition")
:   Given a selector schema (e.g. sqlite, ubergraph, pronto, etc.) return the adapter class.

    Parameters:
    :   **scheme**

    Returns:
    :   adapter (implementation) class that implements the OntologyInterface

oaklib.selector.get\_resource\_from\_shorthand(*descriptor: str*, *format: str = None*, *import\_depth: int | None = None*) → OntologyResource[[source]](../_modules/oaklib/selector.html#get_resource_from_shorthand)[](#oaklib.selector.get_resource_from_shorthand "Link to this definition")
:   Maps from a shorthand descriptor to an OntologyResource.

    Parameters:
    :   * **descriptor**
        * **format** – file format/syntax, e.g obo, turtle
        * **import\_depth** – maximum import depth to traverse

    Returns:
