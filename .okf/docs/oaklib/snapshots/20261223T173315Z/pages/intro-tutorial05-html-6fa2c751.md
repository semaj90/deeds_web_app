<!-- source: https://incatools.github.io/ontology-access-kit/intro/tutorial05.html -->

# Part 5: Graph Visualization[](#part-5-graph-visualization "Link to this heading")

This section of the tutorial requires two dependencies that are outside OAK.

* Graphviz
* OBOGraphViz

## Install Graphviz[](#install-graphviz "Link to this heading")

Graphviz is an open-source graph visualization software that provides a way to
represent information about graphs and networks.

For installation refer to [Graphviz.org/download/](https://graphviz.org/download/).

## Install OBOGraphViz[](#install-obographviz "Link to this heading")

OBOGraphViz is a Javascript package that allows you to visualize OBOGraphs using Graphviz.

You can use `npm` or `yarn` to install the OBOGraphViz package.

```
npm install obographviz

```

## Command Line Usage[](#command-line-usage "Link to this heading")

Using OAK, you can generate graph visualizations directly from the command line as follows:

```
runoak -i obolibrary:fbbt.obo viz FBbt:00004751 -p i,p -o wing-vein.png

```

Then open the file `wing-vein.png` using a tool such as Preview, or in a web browser.

If you omit the `-o/--output` option then the png will be written to a temp file and immediately opened:

```
runoak -i obolibrary:fbbt.obo viz FBbt:00004751 -p i,p

```

## How this works[](#how-this-works "Link to this heading")

> * First, the OboGraphInterface is invoked to query all ancestors of the term
> * in this case the implementation is [pronto](../packages/selectors.html#pronto) plus graph walking code
> * after an obograph is generated this is passed to the obographviz library

## Programmatic usage[](#programmatic-usage "Link to this heading")

TODO: use test\_obograph\_utils for example
