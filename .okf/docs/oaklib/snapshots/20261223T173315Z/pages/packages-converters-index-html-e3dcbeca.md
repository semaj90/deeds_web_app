<!-- source: https://incatools.github.io/ontology-access-kit/packages/converters/index.html -->

# Converters[](#converters "Link to this heading")

OAK uses a number of different Data Models (See [Datamodels](../interfaces/search.html#datamodels)) for representing ontologies and
ontology-related information.

## Command Line Usage[](#command-line-usage "Link to this heading")

The general pattern is:

```
$ runoak -i INPUT-SPEC dump -O FORMAT -o OUTPUT-FILE

```

## Converting from Obo Graphs[](#converting-from-obo-graphs "Link to this heading")

Currently the only converters implemented are for converting between
the OboGraphs data model and other models.

```
>>> from oaklib.utilities.obograph_utils import load_obograph_document
>>> graph_doc = load_obograph_document("tests/input/go-nucleus.json")

```

Contents:

* [Abstract Class](data-model-converter.html)
  + [`DataModelConverter`](data-model-converter.html#oaklib.converters.data_model_converter.DataModelConverter)
    - [`DataModelConverter.curie_converter`](data-model-converter.html#oaklib.converters.data_model_converter.DataModelConverter.curie_converter)
    - [`DataModelConverter.labeler`](data-model-converter.html#oaklib.converters.data_model_converter.DataModelConverter.labeler)
    - [`DataModelConverter.enforce_canonical_ordering`](data-model-converter.html#oaklib.converters.data_model_converter.DataModelConverter.enforce_canonical_ordering)
    - [`DataModelConverter.convert()`](data-model-converter.html#oaklib.converters.data_model_converter.DataModelConverter.convert)
    - [`DataModelConverter.dump()`](data-model-converter.html#oaklib.converters.data_model_converter.DataModelConverter.dump)
* [OBO Graph to FHIR Converter](obo-graph-to-fhir.html)
  + [`OboGraphToFHIRConverter`](obo-graph-to-fhir.html#oaklib.converters.obo_graph_to_fhir_converter.OboGraphToFHIRConverter)
    - [`OboGraphToFHIRConverter.dump()`](obo-graph-to-fhir.html#oaklib.converters.obo_graph_to_fhir_converter.OboGraphToFHIRConverter.dump)
    - [`OboGraphToFHIRConverter.convert()`](obo-graph-to-fhir.html#oaklib.converters.obo_graph_to_fhir_converter.OboGraphToFHIRConverter.convert)
    - [`OboGraphToFHIRConverter.code()`](obo-graph-to-fhir.html#oaklib.converters.obo_graph_to_fhir_converter.OboGraphToFHIRConverter.code)
* [OBO Graph to OBO Format Converter](obo-graph-to-obo-format.html)
  + [`OboGraphToOboFormatConverter`](obo-graph-to-obo-format.html#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter)
    - [`OboGraphToOboFormatConverter.dump()`](obo-graph-to-obo-format.html#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter.dump)
    - [`OboGraphToOboFormatConverter.dumps()`](obo-graph-to-obo-format.html#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter.dumps)
    - [`OboGraphToOboFormatConverter.as_bytes_io()`](obo-graph-to-obo-format.html#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter.as_bytes_io)
    - [`OboGraphToOboFormatConverter.convert()`](obo-graph-to-obo-format.html#oaklib.converters.obo_graph_to_obo_format_converter.OboGraphToOboFormatConverter.convert)
* [OBO Graph to OWL Converter](obo-graph-to-owl.html)
