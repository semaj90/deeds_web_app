<!-- source: https://incatools.github.io/ontology-access-kit/packages/src/oaklib.utilities.subsets.slimmer_utils.html -->

# oaklib.utilities.subsets.slimmer\_utils[](#module-oaklib.utilities.subsets.slimmer_utils "Link to this heading")

## Utilities for working with ontology subsets (slims)[](#utilities-for-working-with-ontology-subsets-slims "Link to this heading")

Functions

|  |  |
| --- | --- |
| `filter_redundant`(oi, curies[, predicates]) | Filters a set of nodes to the non-redundant subset. |
| `is_redundant`(oi, curie, curies[, predicates]) |  |
| `roll_up_to_named_subset`(oi, subset, curies) | Rolls up all specified curies to a named subset, e.g. goslim\_generic. |
| `roll_up_to_subset`(oi, terms\_in\_subset, curies) | As roll\_up\_to\_named\_subset but with an explicit list of terms to roll up to |
