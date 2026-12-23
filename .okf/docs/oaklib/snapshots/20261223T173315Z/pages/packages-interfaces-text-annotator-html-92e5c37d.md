<!-- source: https://incatools.github.io/ontology-access-kit/packages/interfaces/text-annotator.html -->

# Text Annotator Interface[](#text-annotator-interface "Link to this heading")

*class* oaklib.interfaces.text\_annotator\_interface.TextAnnotatorInterface(*resource: ~oaklib.resource.OntologyResource = None*, *strict: bool = False*, *\_multilingual: bool = None*, *autosave: bool = <factory>*, *exclude\_owl\_top\_and\_bottom: bool = <factory>*, *ontology\_metamodel\_mapper: ~oaklib.mappers.ontology\_metadata\_mapper.OntologyMetadataMapper | None = None*, *\_converter: ~curies.api.Converter | None = None*, *auto\_relax\_axioms: bool = None*, *cache\_lookups: bool = False*, *property\_cache: ~oaklib.utilities.keyval\_cache.KeyValCache = <factory>*, *\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_entailed\_edge\_index: ~oaklib.indexes.edge\_index.EdgeIndex | None = None*, *\_prefix\_map: ~typing.Mapping[str*, *str] | None = None*)[[source]](../../_modules/oaklib/interfaces/text_annotator_interface.html#TextAnnotatorInterface)[](#oaklib.interfaces.text_annotator_interface.TextAnnotatorInterface "Link to this definition")
:   Finds occurrences of ontology terms in text.

    This interface defines methods for providing Concept Recognition (CR) (grounding)
    on texts.

    For example, given a text:

    > “the mitochondrion of hippocampal neurons”

    An annotator might recognize the concepts “mitochondrion” and “hippocampus neuron”
    from GO and CL respectively.

    Different adapters may choose to implement this differently. The default implementation is
    to build a simple textual index from an ontology, using all labels and synonyms, and to perform
    simple string matching.

    Adapters that talk to a remote endpoint may leverage more advanced strategies, and may obviate
    the need for a local indexing step. For example, the [Bioportal Adapter](../implementations/bioportal.html#bioportal-implementation) will use
    the OntoPortal annotate endpoint which is pre-indexed over all >1000 ontologies in bioportal.

    All return payloads conform to the TextAnnotation data model:

    > * <https://w3id.org/oak/text-annotator>

    Additional plugins may be available to provide more advanced functionality:

    * [OAK SciSpacy plugin](https://pypi.org/project/oakx-spacy/) - provides a Spacy pipeline component
    * [OAK OGER plugin](https://pypi.org/project/oakx-oger/) - provides a OGER pipeline component

    For more advanced extraction use cases, see:

    * [OntoGPT](https://github.com/monarch-initiative/ontogpt) - LLM-based NER and schema extraction

    lexical\_index*: LexicalIndex | None* *= None*[](#oaklib.interfaces.text_annotator_interface.TextAnnotatorInterface.lexical_index "Link to this definition")
    :   If present, some implementations may choose to use this

    cache\_directory*: str | None* *= None*[](#oaklib.interfaces.text_annotator_interface.TextAnnotatorInterface.cache_directory "Link to this definition")
    :   If present, some implementations may choose to cache any ontology indexes here.
        These may be used in subsequent invocations, it is up to the user to manage this cache.

    rule\_collection*: MappingRuleCollection | None* *= None*[](#oaklib.interfaces.text_annotator_interface.TextAnnotatorInterface.rule_collection "Link to this definition")
    :   Mapping rules to apply to the results of the annotation, including synonymizer rules.

    annotate\_text(*text: str*, *configuration: TextAnnotationConfiguration | None = None*) → Iterable[[TextAnnotation](#oaklib.datamodels.text_annotator.TextAnnotation "oaklib.datamodels.text_annotator.TextAnnotation")][[source]](../../_modules/oaklib/interfaces/text_annotator_interface.html#TextAnnotatorInterface.annotate_text)[](#oaklib.interfaces.text_annotator_interface.TextAnnotatorInterface.annotate_text "Link to this definition")
    :   Annotate a piece of text.

        ```
        >>> from oaklib import get_adapter
        >>> adapter = get_adapter("tests/input/go-nucleus.obo")
        >>> for annotation in adapter.annotate_text("The nucleus is a organelle with a membrane"):
        ...     print(annotation.object_id, annotation.object_label, annotation.subject_start, annotation.subject_end)
        GO:0005634 nucleus 5 11
        GO:0016020 membrane 35 42
        GO:0043226 organelle 18 26

        ```

        Parameters:
        :   * **text** – Text to be annotated.
            * **configuration** – Text annotation configuration.

        Yield:
        :   A generator function that yields annotated results.

    annotate\_file(*text\_file: TextIOWrapper*, *configuration: TextAnnotationConfiguration = None*) → Iterator[[TextAnnotation](#oaklib.datamodels.text_annotator.TextAnnotation "oaklib.datamodels.text_annotator.TextAnnotation")][[source]](../../_modules/oaklib/interfaces/text_annotator_interface.html#TextAnnotatorInterface.annotate_file)[](#oaklib.interfaces.text_annotator_interface.TextAnnotatorInterface.annotate_file "Link to this definition")
    :   Annotate text in a file.

        Parameters:
        :   * **text\_file** – Text file that is iterated line-by-line.
            * **configuration** – Text annotation configuration, defaults to None.

        Yield:
        :   Annotation of each line.

    annotate\_tabular\_file(*text\_file: TextIOWrapper*, *delimiter: str | None = None*, *configuration: TextAnnotationConfiguration = None*, *match\_column: str = None*, *result\_column: str = 'matched\_id'*, *result\_label\_column: str = 'matched\_label'*, *match\_multiple=False*, *include\_unmatched=True*) → Iterator[Dict[str, str]][[source]](../../_modules/oaklib/interfaces/text_annotator_interface.html#TextAnnotatorInterface.annotate_tabular_file)[](#oaklib.interfaces.text_annotator_interface.TextAnnotatorInterface.annotate_tabular_file "Link to this definition")
    :   Annotate text in a file.

        Parameters:
        :   * **text\_file** – Text file that is iterated line-by-line.
            * **configuration** – Text annotation configuration, defaults to None.

        Yield:
        :   Annotation of each line.

*class* oaklib.datamodels.text\_annotator.TextAnnotation(*\*args*, *\_if\_missing: Callable[[JsonObj, str], Tuple[bool, Any]] = None*, *\*\*kwargs*)[[source]](../../_modules/oaklib/datamodels/text_annotator.html#TextAnnotation)[](#oaklib.datamodels.text_annotator.TextAnnotation "Link to this definition")
:   An individual text annotation
