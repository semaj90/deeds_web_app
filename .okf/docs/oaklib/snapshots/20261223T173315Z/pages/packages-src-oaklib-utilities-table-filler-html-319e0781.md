<!-- source: https://incatools.github.io/ontology-access-kit/packages/src/oaklib.utilities.table_filler.html -->

# oaklib.utilities.table\_filler[](#module-oaklib.utilities.table_filler "Link to this heading")

Functions

|  |  |
| --- | --- |
| `apply_dict`(rows, mapping, from\_col, to\_col, ...) |  |
| `parse_table`(input\_file[, delimiter]) | Parses a file into rows, replacing empty lines with None values |
| `write_table`(rows, output\_file[, comments, ...]) | Writes a list of rows to a file, replacing None values with empty strings. |

Classes

|  |  |
| --- | --- |
| `ColumnDependency`(primary\_key, relation, ...) | Models an interdependency between an identifier column and a column with a dependent value. |
| `TableFiller`([ontology\_interface]) | An engine for filling in missing columns in tables based on metadata about these columns. |
| `TableMetadata`([dependencies, delimiter]) | A configuration for table filling |
