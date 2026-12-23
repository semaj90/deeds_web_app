<!-- source: https://incatools.github.io/ontology-access-kit/search-syntax.html -->

# Search Syntax[](#search-syntax "Link to this heading")

The search syntax is mapped to the [Search](packages/implementations/ubergraph.html#search) interface

Warning

the current syntax is preliminary and will be fully documented once accepted.
See the tutorial for current documentation.

## Boolean Combinations[](#boolean-combinations "Link to this heading")

Warning

this feature is experimental and will be documented after acceptance

Multiple terms can be specified with boolean combinators:

```
SEARCH1 SEARCH2 .not SEARCH3

```

The implicit combinator is OR. This will take the union of search1 and search2 and subtract search3 results

## Search Datamodel[](#search-datamodel "Link to this heading")

oaklib.datamodels.search.create\_search\_configuration(*term: str*) → [SearchConfiguration](#oaklib.datamodels.search.SearchConfiguration "oaklib.datamodels.search.SearchConfiguration")[[source]](_modules/oaklib/datamodels/search.html#create_search_configuration)[](#oaklib.datamodels.search.create_search_configuration "Link to this definition")
:   Generates a search configuration based on search syntax

    term is either a plaintext search term, or a search term prefixed by

    * 1. a property packages, one of t, ., l (for term, anything, label)
    * 2. a match type indicator, one of “~”,”/”,”=”,”^”,”@”

    For more documentation, see [Search docs](https://incatools.github.io/ontology-access-kit/interfaces/search.html)

    Parameters:
    :   **term**

    Returns:

*class* oaklib.datamodels.search.SearchConfiguration(*\*args*, *\_if\_missing: Callable[[JsonObj, str], Tuple[bool, Any]] = None*, *\*\*kwargs*)[[source]](_modules/oaklib/datamodels/search.html#SearchConfiguration)[](#oaklib.datamodels.search.SearchConfiguration "Link to this definition")
:   Parameters for altering behavior of search

    Examples:

    ```
    >>> from oaklib.datamodels.search import SearchConfiguration, SearchTermSyntax
    >>> cfg = SearchConfiguration(syntax=SearchTermSyntax.REGULAR_EXPRESSION)

    ```
