<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/value-set-configuration/index.html -->

# Value Set Configuration[](#value-set-configuration "Link to this heading")

A datamodel for configuring value sets and value set expansions

URI: https://w3id.org/linkml/value-set-configuration

Name: value-set-configuration

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [Resolver](Resolver.html) | A mechanism for resolving using an ontology |
| [NamedResolver](NamedResolver.html) | A resolver that is associated with a named resource or prefix |
| [ValueSetConfiguration](ValueSetConfiguration.html) | configuration for value set expansion |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [default\_resolver](default_resolver.html) | The default resolver to use for value set expansion |
| [method](method.html) | The method used to resolve the value set |
| [name](name.html) | The name of the resource or prefix |
| [prefix\_resolvers](prefix_resolvers.html) | Mapping of prefixes to resolvers |
| [resource\_resolvers](resource_resolvers.html) |  |
| [shorthand](shorthand.html) | A shorthand for the resolver, using the OAK shorthand syntax, for example, ‘o… |
| [shorthand\_prefix](shorthand_prefix.html) |  |
| [url](url.html) |  |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [ResolverMethod](ResolverMethod.html) |  |

## Types[](#types "Link to this heading")

| Type | Description |
| --- | --- |
| [Boolean](Boolean.html) | A binary (true or false) value |
| [Curie](Curie.html) | a compact URI |
| [Date](Date.html) | a date (year, month and day) in an idealized calendar |
| [DateOrDatetime](DateOrDatetime.html) | Either a date or a datetime |
| [Datetime](Datetime.html) | The combination of a date and time |
| [Decimal](Decimal.html) | A real number with arbitrary precision that conforms to the xsd:decimal speci… |
| [Double](Double.html) | A real number that conforms to the xsd:double specification |
| [Float](Float.html) | A real number that conforms to the xsd:float specification |
| [Integer](Integer.html) | An integer |
| [Jsonpath](Jsonpath.html) | A string encoding a JSON Path |
| [Jsonpointer](Jsonpointer.html) | A string encoding a JSON Pointer |
| [Ncname](Ncname.html) | Prefix part of CURIE |
| [Nodeidentifier](Nodeidentifier.html) | A URI, CURIE or BNODE that represents a node in a model |
| [Objectidentifier](Objectidentifier.html) | A URI or CURIE that represents an object in the model |
| [Sparqlpath](Sparqlpath.html) | A string encoding a SPARQL Property Path |
| [String](String.html) | A character string |
| [Time](Time.html) | A time object represents a (local) time of day, independent of any particular… |
| [Uri](Uri.html) | a complete URI |
| [Uriorcurie](Uriorcurie.html) | a URI or a CURIE |

## Subsets[](#subsets "Link to this heading")

| Subset | Description |
| --- | --- |
