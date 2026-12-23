<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/dumper.html -->

# Dumper Interface[](#dumper-interface "Link to this heading")

*class* oaklib.interfaces.dumper\_interface.DumperInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/dumper_interface.html#DumperInterface)[](#oaklib.interfaces.dumper_interface.DumperInterface "Link to this definition")
:   An OntologyInterface that is capable of exporting entire contents.

    dump(*path: str = None*, *syntax: str = None*, *enforce\_canonical\_ordering=False*, *\*\*kwargs*)[[source]](../../_modules/oaklib/interfaces/dumper_interface.html#DumperInterface.dump)[](#oaklib.interfaces.dumper_interface.DumperInterface.dump "Link to this definition")
    :   Exports current contents.

        Parameters:
        :   * **path** – Path to file to write to. If None, then write to stdout.
            * **syntax** – Syntax to use. If None, then use the default syntax.
            * **enforce\_canonical\_ordering**
            * **kwargs** – Additional arguments to pass to the dumper

        Returns:
