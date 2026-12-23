<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/differ.html -->

# Differ Interface[](#differ-interface "Link to this heading")

*class* oaklib.interfaces.differ\_interface.DifferInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/differ_interface.html#DifferInterface)[](#oaklib.interfaces.differ_interface.DifferInterface "Link to this definition")
:   Generates Change objects between one ontology and another.

    This uses the KGCL datamodel, see <https://w3id.org/kgcl/> for more information.

    grouped\_diff(*\*args*, *\*\*kwargs*) → Iterator[Tuple[str, List[Change]]][[source]](../../_modules/oaklib/interfaces/differ_interface.html#DifferInterface.grouped_diff)[](#oaklib.interfaces.differ_interface.DifferInterface.grouped_diff "Link to this definition")
    :   Yields changes grouped by type.

        This wraps the [`diff()`](#oaklib.interfaces.differ_interface.DifferInterface.diff "oaklib.interfaces.differ_interface.DifferInterface.diff") method and groups the changes by type.

        Parameters:
        :   * **args**
            * **kwargs**

        Returns:

    diff(*other\_ontology: [BasicOntologyInterface](basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")*, *configuration: DiffConfiguration = None*, *\*\*kwargs*) → Iterator[Change][[source]](../../_modules/oaklib/interfaces/differ_interface.html#DifferInterface.diff)[](#oaklib.interfaces.differ_interface.DifferInterface.diff "Link to this definition")
    :   Diffs two ontologies.

        The changes that are yielded describe transitions from the current ontology to the other ontology.

        Note that this is not guaranteed to diff every axiom in both ontologies. Different implementations
        may implement different subsets.

        Example usage:

        ```
        >>> from oaklib import get_adapter
        >>> from linkml_runtime.dumpers import yaml_dumper
        >>> path1 = "simpleobo:tests/input/go-nucleus.obo"
        >>> path2 = "simpleobo:tests/input/go-nucleus-modified.obo"
        >>> ont1 = get_adapter(path1)
        >>> ont2 = get_adapter(path2)
        >>> for change in ont1.diff(ont2):
        ...     print(yaml_dumper.dumps(change))

        ...
        type: NodeRename
        old_value: catalytic activity
        new_value: enzyme activity
        about_node: GO:0003824
        ...

        ```

        Parameters:
        :   * **other\_ontology** – Ontology to compare against
            * **configuration** – Configuration for the differentiation

        Returns:
        :   A sequence of changes in the form of a dictionary

    diff\_summary(*other\_ontology: [BasicOntologyInterface](basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")*, *configuration: DiffConfiguration = None*) → Dict[str, Any][[source]](../../_modules/oaklib/interfaces/differ_interface.html#DifferInterface.diff_summary)[](#oaklib.interfaces.differ_interface.DifferInterface.diff_summary "Link to this definition")
    :   Provides high level summary of differences.

        The result is a two-level dictionary

        * the first level is the grouping key
        * the second level is the type of change

        The value of the second level is a count of the number of changes of that type.

        Parameters:
        :   * **other\_ontology**
            * **configuration**

        Returns:

    compare\_ontology\_term\_lists(*other\_ontology: [BasicOntologyInterface](basic.html#oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface "oaklib.interfaces.basic_ontology_interface.BasicOntologyInterface")*) → Iterator[Change][[source]](../../_modules/oaklib/interfaces/differ_interface.html#DifferInterface.compare_ontology_term_lists)[](#oaklib.interfaces.differ_interface.DifferInterface.compare_ontology_term_lists "Link to this definition")
    :   Provides high level summary of differences

        Parameters:
        :   **other\_ontology**

        Returns:
