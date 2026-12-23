<!-- source: https://incatools.github.io/ontology-access-kit/packages/best-practice.html -->

# Best Practice[](#best-practice "Link to this heading")

## External Services[](#external-services "Link to this heading")

Consider making your code robust regardless of whether the ontology implementation is local or a remote service.

### Iterators[](#iterators "Link to this heading")

Most interface methods that provide more that one result will return :term:[`](#id2)Iterator`s which yield individual elements.
You can iterate over these in exactly the same way you iterate over lists, for example:

```
>>> from oaklib import get_adapter
>>> adapter = get_adapter("sqlite:obo:hsapdv")
>>> for curie in adapter.entities():
...     print(f'ENTITY: {curie}')

...
ENTITY: HsapDv:0000013
ENTITY: HsapDv:0000014
...

```

If you like you can directly convert an iterator to a list:

```
>>> curies = list(adapter.entities())

```

However, this may be an anti-pattern if the implementation is a remote service and the results include possible thousands of results,
as this will block on waiting for all results.

For more on iterators, see [How to Use Generators and yield in Python](https://realpython.com/introduction-to-python-generators/)

### Weaving calls together[](#weaving-calls-together "Link to this heading")

A common pattern is to iterate over a result set and issue a separate call for each result:

```
>>> for curie in adapter.entities():
...     print(f'{curie} ! {adapter.label(curie)}')

...
HsapDv:0000013 ! Carnegie stage 07
HsapDv:0000014 ! Carnegie stage 08
...

```

This is fine if the implementation has a low latency for individual calls, but if the implementation is backed by
a remote service (for example, a SPARQL endpoint like ontobee or ubergraph, or a remote SQL database) then this will
issue one network call for each result, which may be inefficient.

A better approach is to *chunk* over iterators:

### Chunking[](#chunking "Link to this heading")

The .chunk utility function will chunk iterator calls into sizeable amounts:

```
>>> from oaklib.utilities.iterator_utils import chunk
>>> for curie_it in chunk(adapter.entities()):
...     for curie, label in adapter.labels(curie_it):
...         print(f'{curie} ! {label}')

...
HsapDv:0000013 ! Carnegie stage 07
HsapDv:0000014 ! Carnegie stage 08
...

```

This is slightly more boilerplate code, and may not be necessary for an in-memory implementation like Pronto. However, this
pattern could have considerable advantages for result sets that are potentially large. Even if the external server is
slow to return results, users will see batches or results rather than waiting on the external server to produce

## Command Line[](#command-line "Link to this heading")

If you are extending the CLI module or writing a Python application that uses OAK:

* Use click
* Follow CLIG guidelines
* Ensure that there are tests for the command line using test\_click
