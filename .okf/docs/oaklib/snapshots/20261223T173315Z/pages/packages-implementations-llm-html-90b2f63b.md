<!-- source: https://incatools.github.io/ontology-access-kit/packages/implementations/llm.html -->

# LLM Adapter[](#llm-adapter "Link to this heading")

See also use\_llms

## Command Line Examples[](#command-line-examples "Link to this heading")

Use the `llm` selector, wrapping an existing source

```
runoak -i llm:sqlite:obo:cl COMMAND [COMMAND-ARGUMENTS-AND-OPTIONS]

```

### Annotation[](#annotation "Link to this heading")

```
runoak -i llm:sqlite:obo:hp annotate "abnormalities were found in the eye and the liver"

```

### Validation of Mappings[](#validation-of-mappings "Link to this heading")

```
runoak -i llm:sqlite:obo:go validate-mappings .desc//p=i "molecular_function"

```

See:

> * [MapperGPT](https://arxiv.org/abs/2310.03666)
> * [GO RHEA Analysis](https://github.com/cmungall/rhea-go-llm-analysis)

## Code[](#code "Link to this heading")
