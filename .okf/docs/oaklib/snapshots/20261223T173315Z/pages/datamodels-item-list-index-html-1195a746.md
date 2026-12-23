<!-- source: https://incatools.github.io/ontology-access-kit/datamodels/item-list/index.html -->

# Item List Data Model[](#item-list-data-model "Link to this heading")

A data model for representing simple lists of entities such as genes. The data model is based on the schema.org ItemList class.

URI: https://w3id.org/oak/item-list

Name: itemList

## Classes[](#classes "Link to this heading")

| Class | Description |
| --- | --- |
| [ItemList](ItemList.html) | a list of entities plus metadata |
| [ItemListCollection](ItemListCollection.html) | a set of item lists |
| [ListItem](ListItem.html) | an item in an item list |
| [Thing](Thing.html) | None |

## Slots[](#slots "Link to this heading")

| Slot | Description |
| --- | --- |
| [additionalType](additionalType.html) | An additional type for the item, typically used for adding more specific type… |
| [categories](categories.html) | Controlled terms used to categorize an element |
| [description](description.html) | A description of the list |
| [elementId](elementId.html) | The identifier of the item |
| [id](id.html) | The identifier of the list |
| [identifiers](identifiers.html) | A list of identifiers for the item |
| [idType](idType.html) | The type of the identifier |
| [item](item.html) | The item represented by the list item |
| [itemListElements](itemListElements.html) | The entities in the list, represented as a simple list |
| [itemLists](itemLists.html) |  |
| [itemMetadataMap](itemMetadataMap.html) | The entities in the list, represented as a map keyed by item id |
| [keywords](keywords.html) | Keywords or tags used to describe the element |
| [name](name.html) | The name of the list |
| [numberOfItems](numberOfItems.html) | The order of the items in the list |
| [position](position.html) | The position of the item in the list |
| [previousItem](previousItem.html) | The previous item in the list |
| [type](type.html) | The type of the item |
| [url](url.html) | A URL for the item |
| [wasGeneratedBy](wasGeneratedBy.html) | The provenance of the list, for example a script that generated the list |

## Enumerations[](#enumerations "Link to this heading")

| Enumeration | Description |
| --- | --- |
| [ItemListOrderType](ItemListOrderType.html) | The order of the items in the list |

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
