<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/funowl.html -->

# FunOwl Adapter[](#funowl-adapter "Link to this heading")

The `owl:` selector loads local OWL files with the py-horned-owl-backed OWL
object model. The older `funowl:` selector and class name are retained for
backward compatibility, but the implementation is now built on
[py-horned-owl](https://github.com/ontology-tools/py-horned-owl) rather than
the old `funowl` package. Plain local `.owl`, `.ofn`, `.omn`, and
`.owx` paths resolve here by default unless you choose an explicit scheme such
as `sqlite:` or `sparql:`.

*class* oaklib.implementations.funowl.funowl\_implementation.FunOwlImplementation(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*, *functional\_writer: ~typing.Any = None*, *ontology\_document: PyIndexedOntology | None = None*)[[source]](../../_modules/oaklib/implementations/funowl/funowl_implementation.html#FunOwlImplementation)[](#oaklib.implementations.funowl.funowl_implementation.FunOwlImplementation "Link to this definition")
:   An experimental partial implementation of [OwlInterface](../../intro/tutorial06.html#owlinterface)

    This adapter keeps the historical `funowl` selector and class name for
    backward compatibility, but it now uses py-horned-owl as the OWL parser and
    object model.
