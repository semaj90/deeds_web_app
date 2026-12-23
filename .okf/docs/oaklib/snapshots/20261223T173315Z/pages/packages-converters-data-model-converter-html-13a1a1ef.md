<!-- source: https://incatools.github.io/ontology-access-kit/packages/converters/data-model-converter.html -->

# Abstract Class[](#abstract-class "Link to this heading")

*class* oaklib.converters.data\_model\_converter.DataModelConverter(*curie\_converter: Converter = None*, *labeler: Callable[[str], str | None] = None*, *enforce\_canonical\_ordering: bool | None = None*)[[source]](../../_modules/oaklib/converters/data_model_converter.html#DataModelConverter)[](#oaklib.converters.data_model_converter.DataModelConverter "Link to this definition")
:   Base class for all inter-data model converters.

    Do not use this directly: use one of the subclasses.

    curie\_converter*: Converter* *= None*[](#oaklib.converters.data_model_converter.DataModelConverter.curie_converter "Link to this definition")
    :   Converts between CURIEs and URIs

    labeler*: Callable[[str], str | None]* *= None*[](#oaklib.converters.data_model_converter.DataModelConverter.labeler "Link to this definition")
    :   A function that returns a label for a given CURIE

    enforce\_canonical\_ordering*: bool | None* *= None*[](#oaklib.converters.data_model_converter.DataModelConverter.enforce_canonical_ordering "Link to this definition")
    :   If True, will enforce canonical ordering of keys in the output

    *abstract* convert(*source: Any*, *target: Any = None*, *\*\*kwargs*) → Any[[source]](../../_modules/oaklib/converters/data_model_converter.html#DataModelConverter.convert)[](#oaklib.converters.data_model_converter.DataModelConverter.convert "Link to this definition")
    :   Converts from a source object to a target object.

        Individual subclasses will map this to a specific subtype.

        Parameters:
        :   * **source**
            * **target** – Optional. If passed, modified in place
            * **kwargs** – Additional arguments

        Returns:

    *abstract* dump(*source: Any*, *target: str = None*, *\*\*kwargs*) → None[[source]](../../_modules/oaklib/converters/data_model_converter.html#DataModelConverter.dump)[](#oaklib.converters.data_model_converter.DataModelConverter.dump "Link to this definition")
    :   Dumps a source object to a target file.

        Parameters:
        :   * **source**
            * **target**

        Returns:
