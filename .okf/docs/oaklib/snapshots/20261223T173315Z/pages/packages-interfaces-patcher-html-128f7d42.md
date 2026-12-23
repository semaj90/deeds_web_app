<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/patcher.html -->

# Patcher Interface[](#patcher-interface "Link to this heading")

*class* oaklib.interfaces.patcher\_interface.PatcherInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/patcher_interface.html#PatcherInterface)[](#oaklib.interfaces.patcher_interface.PatcherInterface "Link to this definition")
:   Applies diffs

    See [KGCL](https://github.com/INCATools/kgcl)

    auto\_add\_contributor\_using*: str* *= None*[](#oaklib.interfaces.patcher_interface.PatcherInterface.auto_add_contributor_using "Link to this definition")
    :   If provided, then any creators of or contributors on a Change object are
        propagated to the entity after application of that change, using this property.
        If this is set then the recommended value is dct:contributor

    ignore\_invalid\_changes*: bool* *= False*[](#oaklib.interfaces.patcher_interface.PatcherInterface.ignore_invalid_changes "Link to this definition")
    :   If True, then invalid changes are ignored. If False, then invalid changes raise an exception

    apply\_patch(*patch: Change*, *activity: Activity = None*, *metadata: Mapping[str, Any] = None*, *configuration: Configuration = None*, *strict=False*) → Change | None[[source]](../../_modules/oaklib/interfaces/patcher_interface.html#PatcherInterface.apply_patch)[](#oaklib.interfaces.patcher_interface.PatcherInterface.apply_patch "Link to this definition")
    :   Applies a change description

        Parameters:
        :   * **patch** – TBD use KGCL
            * **activity**
            * **metadata**
            * **configuration**
            * **strict** – if True, raise an exception if the change cannot be applied

        Returns:
        :   if successful, return copy of change object with additional metadata attached

    migrate\_curies(*curie\_map: Dict[str, str]*) → None[[source]](../../_modules/oaklib/interfaces/patcher_interface.html#PatcherInterface.migrate_curies)[](#oaklib.interfaces.patcher_interface.PatcherInterface.migrate_curies "Link to this definition")
    :   Rewire an ontology replacing all usages of some CURIEs

        Parameters:
        :   **curie\_map**

        Returns:

    save()[[source]](../../_modules/oaklib/interfaces/patcher_interface.html#PatcherInterface.save)[](#oaklib.interfaces.patcher_interface.PatcherInterface.save "Link to this definition")
    :   Commits all changes

        Returns:

    expand\_changes(*changes: List[Change]*, *configuration: Configuration = None*, *apply=False*) → List[Change][[source]](../../_modules/oaklib/interfaces/patcher_interface.html#PatcherInterface.expand_changes)[](#oaklib.interfaces.patcher_interface.PatcherInterface.expand_changes "Link to this definition")
    :   Expand a list of complex change objects to a list of atomic changes.

        Parameters:
        :   * **changes**
            * **configuration**
            * **apply** – if True, apply the changes

        Returns:

    expand\_change(*change: Change*, *configuration: Configuration = None*) → List[Change][[source]](../../_modules/oaklib/interfaces/patcher_interface.html#PatcherInterface.expand_change)[](#oaklib.interfaces.patcher_interface.PatcherInterface.expand_change "Link to this definition")
    :   Expand a complex change object to a list of atomic changes.

        ## Examples[](#examples "Link to this heading")

        * An obsoletion command may also generate a label change and removal or rewiring of edges
        * A NameBecomesSynonym may generate a NewSynonym and a NodeRename

        param change:


        param configuration:


        return:

    undo(*changes: List[Change]*, *expand=False*, *strict=True*, *\*\*kwargs*) → List[Change][[source]](../../_modules/oaklib/interfaces/patcher_interface.html#PatcherInterface.undo)[](#oaklib.interfaces.patcher_interface.PatcherInterface.undo "Link to this definition")
    :   Undo a list of changes

        Parameters:
        :   * **changes**
            * **kwargs**

        Returns:

    reverse\_changes(*changes: List[Change]*) → List[Change][[source]](../../_modules/oaklib/interfaces/patcher_interface.html#PatcherInterface.reverse_changes)[](#oaklib.interfaces.patcher_interface.PatcherInterface.reverse_changes "Link to this definition")
    :   Creates reciprocal Undo operations for a list of changes

        Parameters:
        :   **changes**

        Returns:
