<!-- source: https://incatools.github.io/ontology-access-kit/howtos/validate-an-obo-ontology.html -->

# How to Validate an OBO ontology using Obo Metadata Ontology schema[](#how-to-validate-an-obo-ontology-using-obo-metadata-ontology-schema "Link to this heading")

## Steps[](#steps "Link to this heading")

### Step 1: Obtain the sqlite version of the ontology[](#step-1-obtain-the-sqlite-version-of-the-ontology "Link to this heading")

Currently the sqlite version of ontologies are not distributed alongside them in OBO

You can either

* (a) make the sqlite file yourself, see [INCATools/semantic-sql](https://github.com/INCATools/semantic-sql)
* (b) get a ready-made download from [semanticsql.berkeleybop.io](https://semanticsql.berkeleybop.io/)

The second option is likely easiest.

For example:

```
wget https://semanticsql.berkeleybop.io/uberon.db.gz
gzip -d uberon.db.gz

```

### Step 2: Install oaklib[](#step-2-install-oaklib "Link to this heading")

```
pip install oaklib

```

Check your install works:

```
runoak --help

```

### Step 3: Validate an individual ontology[](#step-3-validate-an-individual-ontology "Link to this heading")

```
runoak -i sqlite:uberon.db validate

```

This will stream yaml output. The output is linkml objects using the SHACL Validation vocabulary

```
type: https://w3id.org/shacl/MinCountConstraintComponent
severity: ERROR
subject: CARO:0000003
predicate: rdfs:label
info: Missing slot (label) for CARO:0000003

type: https://w3id.org/shacl/MinCountConstraintComponent
severity: ERROR
subject: CARO:0000006
predicate: rdfs:label
info: Missing slot (label) for CARO:0000006

```

### Step 3 (alternative): Validate multiple ontologies[](#step-3-alternative-validate-multiple-ontologies "Link to this heading")

```
runoak validate-multiple db/*.db -o obo-validation.tsv

```

## Caveats[](#caveats "Link to this heading")

Currently only the following are implemented:

* MinCountConstraintComponent checks (required or recommended)
* MaxCountConstraintComponent checks
* DeprecatedPropertyComponent
* DatatypeConstraintComponent: basic type checks (literal vs object) DOES NOT YET CHECK SPECIFIC LITERAL TYPE
* ClosedConstraintComponent

## Using your own schema[](#using-your-own-schema "Link to this heading")

TODO: add an option to pass in your own yaml file

## How this works[](#how-this-works "Link to this heading")

The Python API is described here:

* [ValidatorInterface](https://incatools.github.io/ontology-access-kit/packages/interfaces/validator.html)

Currently there is only one implementation, the SqlDatabase implementation

The validation is driven entirely by a [LinkML](https://linkml.io) schema

Currently this schema lives within this repo, but the goal is to have it live outside and be imported

* [linkml generated docs](https://incatools.github.io/ontology-access-kit/datamodels/ontology-metadata/index.html)
* source: [src/oaklib/datamodels/ontology\_metadata.yaml](https://github.com/INCATools/ontology-access-kit/blob/main/src/oaklib/datamodels/ontology_metadata.yaml)

Different implementations are free to use this in different ways

The SqlDatabase implementation attempts to do this in a performant way doing whole-database predicate-based queries

Validation results use the [Validator Datamodel](https://incatools.github.io/ontology-access-kit/datamodels/validation), which reuses many URIs from SHACL

## Analysis[](#analysis "Link to this heading")

See notebooks folder in <https://github.com/cmungall/obo-metadata>
