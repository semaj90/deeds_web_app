<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/sqldb.html -->

# SQL Database Adapter[](#sql-database-adapter "Link to this heading")

This wraps either a local or remote SQL Database

The schema is assumed to follow:

* [Semantic-SQL](https://github.com/incatools/semantic-sql)

This uses the rdftab library to build an RDF-level statements table, on which numerous SQL Views
are layered, providing higher level access

## Initialization[](#initialization "Link to this heading")

If you omit a scheme and specify a filesystem path ending with `.db` then the SqlDatabase implementation is selected, with
sqlite as a sub-scheme.

You can explicitly specify a sqlite database via a selector `sqlite:path/to/sqlitefile.db`

## Code[](#code "Link to this heading")

*class* oaklib.implementations.sqldb.sql\_implementation.SqlImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] = None*, *functional\_writer: ~typing.Any = None*, *\_association\_index: ~oaklib.utilities.associations.association\_index.AssociationIndex = None*, *normalizers: ~typing.List[~oaklib.interfaces.association\_provider\_interface.EntityNormalizer] = <factory>*, *engine: ~typing.Any = None*, *\_session: ~typing.Any = None*, *\_connection: ~typing.Any = None*, *\_ontology\_metadata\_model: ~linkml\_runtime.utils.schemaview.SchemaView = None*, *\_information\_content\_cache: ~typing.Dict[~typing.Tuple*, *float] = None*, *\_relationships\_by\_subject\_index: ~typing.Dict[str*, *~typing.List[~typing.Tuple[str*, *str*, *str]]] = None*, *max\_items\_for\_in\_clause: int = <factory>*, *can\_store\_associations: bool = False*)[[source]](../../_modules/oaklib/implementations/sqldb/sql_implementation.html#SqlImplementation)[](#oaklib.implementations.sqldb.sql_implementation.SqlImplementation "Link to this definition")
:   A `OntologyInterface` implementation that wraps a SQL Relational Database.

    Currently this must be a SQLite database. PostgreSQL support is planned.

    To connect, either use SqlImplementation directly:

    ```
    >>> from oaklib.implementations.sqldb.sql_implementation import SqlImplementation
    >>> from oaklib.resource import OntologyResource
    >>> adapter = SqlImplementation(OntologyResource("tests/input/go-nucleus.db"))

    ```

    or

    ```
    >>> from oaklib import get_adapter
    >>> adapter = get_adapter("sqlite:tests/input/go-nucleus.db")

    ```

    you can also load from the semantic-sql repository:

    ```
    >>> adapter = get_adapter("sqlite:obo:obi")

    ```

    The schema is assumed to follow the [semantic-sql](https://github.com/incatools/semantic-sql) schema.

    This uses SQLAlchemy ORM Models:

    * `Statements`
    * `Edge`

    ### See Also[](#see-also "Link to this heading")

    * [Tutorial](https://incatools.github.io/ontology-access-kit/intro/tutorial07.html)
    * [SQL Implementation](https://incatools.github.io/ontology-access-kit/implementations/sqldb.html)

    *classmethod* create(*resource: OntologyResource*) → OntologyInterface[](#oaklib.implementations.sqldb.sql_implementation.SqlImplementation.create "Link to this definition")
    :   Creates a new ontology interface from a resource

        Parameters:
        :   **resource**

        Returns:

## SQL Alchemy ORM Model[](#sql-alchemy-orm-model "Link to this heading")

We use the SQLA Models from the [semantic-sql](https://github.com/incatools/semantic-sql) project.

This is under-the-hood and users of oaklib don’t need to know the details. However, if you ever need to
craft a custom complex query this can provide a useful way to do this.

*class* semsql.sqla.semsql.Statements(*\*\*kwargs*)[[source]](../../_modules/semsql/sqla/semsql.html#Statements)[](#semsql.sqla.semsql.Statements "Link to this definition")
:   Represents an RDF triple

*class* semsql.sqla.semsql.Edge(*\*\*kwargs*)[[source]](../../_modules/semsql/sqla/semsql.html#Edge)[](#semsql.sqla.semsql.Edge "Link to this definition")
:   A relation graph edge that connects two entities by a predicate. Note an edge is distinct from a statement, in that an axiom such as A SubClassOf R some B is represented as multiple statements, but is a single relation graph edge

*class* semsql.sqla.semsql.EntailedEdge(*\*\*kwargs*)[[source]](../../_modules/semsql/sqla/semsql.html#EntailedEdge)[](#semsql.sqla.semsql.EntailedEdge "Link to this definition")
:   A relation graph edge that is inferred
