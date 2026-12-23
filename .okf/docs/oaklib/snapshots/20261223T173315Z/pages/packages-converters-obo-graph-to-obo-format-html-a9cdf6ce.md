<!-- source: https://incatools.github.io/ontology-access-kit/packages/converters/obo-graph-to-obo-format.html -->

# OBO Graph to OBO Format Converter[](#obo-graph-to-obo-format-converter "Link to this heading")

*class* oaklib.converters.obo\_graph\_to\_obo\_format\_converter.OboGraphToOboFormatConverter(*curie\_converter: Converter = None*, *labeler: Callable[[str], str | None] = None*, *enforce\_canonical\_ordering: bool | None = None*, *use\_shorthand: bool = True*)[[source]](../../_modules/oaklib/converters/obo_graph_to_obo_format_converter.html#OboGraphToOboFormatConverter)[](#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter "Link to this definition")
:   Converts from OboGraph to OBO Format.

    dump(*source: GraphDocument*, *target: str = None*, *\*\*kwargs*) → None[[source]](../../_modules/oaklib/converters/obo_graph_to_obo_format_converter.html#OboGraphToOboFormatConverter.dump)[](#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter.dump "Link to this definition")
    :   Dump an OBO Graph Document to a FHIR CodeSystem

        Parameters:
        :   * **source**
            * **target**

        Returns:

    dumps(*source: GraphDocument | Graph*, *aux\_graphs: List[Graph] | None = None*, *\*\*kwargs*) → str[[source]](../../_modules/oaklib/converters/obo_graph_to_obo_format_converter.html#OboGraphToOboFormatConverter.dumps)[](#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter.dumps "Link to this definition")
    :   Dump an OBO Graph Document to a string

        Parameters:
        :   **source**

        Returns:

    as\_bytes\_io(*source: GraphDocument*, *\*\*kwargs*) → BytesIO[[source]](../../_modules/oaklib/converters/obo_graph_to_obo_format_converter.html#OboGraphToOboFormatConverter.as_bytes_io)[](#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter.as_bytes_io "Link to this definition")
    :   Dump an OBO Graph Document to a string

        Parameters:
        :   **source**

        Returns:

    convert(*source: GraphDocument | Graph*, *target: OboDocument = None*, *aux\_graphs: List[Graph] | None = None*, *\*\*kwargs*) → OboDocument[[source]](../../_modules/oaklib/converters/obo_graph_to_obo_format_converter.html#OboGraphToOboFormatConverter.convert)[](#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter.convert "Link to this definition")
    :   Convert an OBO Format Document.

        Parameters:
        :   * **source**
            * **target** – if None, one will be created
            * **aux\_graphs** – additional graphs to use for label lookup

        Returns:
