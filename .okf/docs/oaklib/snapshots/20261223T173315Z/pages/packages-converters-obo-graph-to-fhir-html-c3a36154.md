<!-- source: https://incatools.github.io/ontology-access-kit/packages/converters/obo-graph-to-fhir.html -->

# OBO Graph to FHIR Converter[](#obo-graph-to-fhir-converter "Link to this heading")

*class* oaklib.converters.obo\_graph\_to\_fhir\_converter.OboGraphToFHIRConverter(*curie\_converter: Converter = None*, *labeler: Callable[[str], str | None] = None*, *enforce\_canonical\_ordering: bool | None = None*)[[source]](../../_modules/oaklib/converters/obo_graph_to_fhir_converter.html#OboGraphToFHIRConverter)[](#oaklib.converters.obo_graph_to_fhir_converter.OboGraphToFHIRConverter "Link to this definition")
:   Converts from OboGraph to FHIR.

    * An ontology is mapped to a FHIR [CodeSystem](https://build.fhir.org/codesystem.html).
    * Each node in the OboGraph is converted to a \_FHIR [Concept\_](#id2).
    * Each CURIE/URI in the OboGraph is treated as a CURIE when it becomes a packages (e.g. “HP:0000001”)
    * Each edge in the OboGraph is converted to a \_FHIR [ConceptProperty\_](#id4) if the include\_all\_predicates param is
      True. Otherwise, will only convert edges if the predicate is in the DIRECT\_PREDICATE\_MAP.
    * Each synonym in the OboGraph is converted to a \_FHIR [ConceptDesignation\_](#id6).

      > + The synonym predicate is mapped to a \_FHIR [Coding\_](#id8), using the SCOPE\_MAP.

    To run on the command line:

    > runoak –prefix my\_prefix=my\_expansion -i obograph:my-ont.json dump -O fhirjson -o my-ont.fhir.json

    Here the input is an OboGraph JSON file. You can also specify:

    > * OWL as sqlite
    > * OBO Format

    dump(*source: GraphDocument*, *target: str = None*, *\*\*kwargs*) → None[[source]](../../_modules/oaklib/converters/obo_graph_to_fhir_converter.html#OboGraphToFHIRConverter.dump)[](#oaklib.converters.obo_graph_to_fhir_converter.OboGraphToFHIRConverter.dump "Link to this definition")
    :   Dump an OBO Graph Document to a FHIR CodeSystem.

        Parameters:
        :   * **source** – Source serialization.
            * **target** – Target serialization.
            * **kwargs** – Additional keyword arguments passed to convert.

    convert(*source: GraphDocument*, *target: CodeSystem = None*, *code\_system\_id: str = None*, *code\_system\_url: str = None*, *include\_all\_predicates: bool = True*, *native\_uri\_stems: List[str] = None*, *use\_curies\_native\_concepts: bool = False*, *use\_curies\_foreign\_concepts: bool = True*, *predicate\_period\_replacement: bool = False*, *\*\*kwargs*) → CodeSystem[[source]](../../_modules/oaklib/converters/obo_graph_to_fhir_converter.html#OboGraphToFHIRConverter.convert)[](#oaklib.converters.obo_graph_to_fhir_converter.OboGraphToFHIRConverter.convert "Link to this definition")
    :   Convert an OBO Graph Document to a FHIR CodingSystem

        To use:

        ```
        >>> from oaklib.converters.obo_graph_to_fhir_converter import OboGraphToFHIRConverter
        >>> from oaklib.datamodels.obograph import GraphDocument
        >>> from linkml_runtime.dumpers import json_dumper
        >>> from linkml_runtime.loaders import json_loader
        >>> converter = OboGraphToFHIRConverter()
        >>> graph = json_loader.load("tests/input/hp_test.json", target_class=GraphDocument)
        >>> code_system = converter.convert(graph)
        >>> print(json_dumper.dumps(code_system))

        ...
         "concept": [
            {
            "code": "HP:0012639",
            "display": "Abnormal nervous system morphology",
            "definition": "A structural anomaly of the nervous system.",
            "designation": [
         ...

        ```

        Parameters:
        :   * **code\_system\_id** – The packages system ID to use for identification on the server uploaded to.
              See: <https://hl7.org/fhir/resource-definitions.html#Resource.id>
            * **code\_system\_url** – Canonical URL for the packages system.
              See: <https://hl7.org/fhir/codesystem-definitions.html#CodeSystem.url>
            * **native\_uri\_stems** – A list of URI stems that will be used to determine whether a
              concept is native to the CodeSystem. (not implemented)
              For example, for OMIM, the following URI stems are native:
              <https://omim.org/entry/>, <https://omim.org/phenotypicSeries/PS>
            * **include\_all\_predicates** – Include the maximal amount of predicates.
              Changes the default behavior from only
              exporting: IS\_A (rdfs:subClassOf)
            * **use\_curies\_native\_concepts** – FHIR conventionally uses codes for references to
              concepts that are native to a given CodeSystem. With this option,
              references will be CURIEs instead. (not implemented)
            * **use\_curies\_foreign\_concepts** – Typical FHIR CodeSystems do not contain any
              concepts that are not native to that CodeSystem. In cases where they
              do appear, this converter defaults to URIs
              for references, unless this flag is present, in which case the converter
              will attempt to construct CURIEs. (not implemented)
            * **predicate\_period\_replacement** – Predicates URIs populated into CodeSystem.concept.property.packages
              and CodeSystem.concept.property.packages, but the HAPI FHIR server
              has a bug in which periods ‘.’ cause errors. If this flag is present,
              periods will be replaced with underscores ‘\_’.

        Returns:
        :   FHIR CodeSystem object

    code(*uri: str*) → str[[source]](../../_modules/oaklib/converters/obo_graph_to_fhir_converter.html#OboGraphToFHIRConverter.code)[](#oaklib.converters.obo_graph_to_fhir_converter.OboGraphToFHIRConverter.code "Link to this definition")
    :   Convert a packages.

        This is a wrapper onto curie\_converter.compress

        Parameters:
        :   **uri** – URI or CURIE to convert

        Returns:
        :   CURIE
