<!-- source: https://qdrant.tech/documentation/embeddings/ -->

# Embedding Providers

Qdrant stores and searches vectors from any embedding model. Each provider page covers setup, model dimensions, document and query embedding, and the requirements specific to that provider.

## Generate Embeddings with Qdrant

[![](https://qdrant.tech/icons/outline/cloud-managed-violet.svg)
Managed

### Qdrant Cloud Inference

Embed text and images on Qdrant Cloud with hosted dense, sparse, and multivector models, including free models. Connect OpenAI, Cohere, Jina AI, and OpenRouter.

Use Cloud Inference](https://qdrant.tech/documentation/embeddings/qdrant-cloud-inference/)

[![](https://qdrant.tech/icons/outline/database-zap-teal.svg)
Local

### FastEmbed

Run open dense, sparse, and multivector models on your own hardware with Qdrant's lightweight Python library. You do not need an API key or GPU.

Browse Supported Models](https://qdrant.tech/documentation/embeddings/fastembed/)

[Choose an inference approach](https://qdrant.tech/documentation/inference/) to compare generating embeddings in your application, in the Qdrant cluster, and on Qdrant Cloud.

## Explore All Providers

Search Providers or Models

Input
AnyAudioImagePDFTextVideo

Vectors
AnyDenseMultivectorSparse

Runs On
AnyProvider APIQdrant Cloud InferenceSelf-hosted

Clear Filters

16 providers

No providers match your search and filters. Try another search or clear the filters.

### [Qdrant Cloud Inference](https://qdrant.tech/documentation/embeddings/qdrant-cloud-inference/)

Embedding models hosted by Qdrant Cloud, plus external providers, called through the Qdrant API with no embedding service to run.

Input
:   Text, Image

Vectors
:   Dense, Sparse, Multivector

Runs On
:   Qdrant Cloud Inference

### [FastEmbed](https://qdrant.tech/documentation/embeddings/fastembed/)

Qdrant's Python library for running dense, sparse, image, and multivector embedding models on your own hardware.

Input
:   Text, Image

Vectors
:   Dense, Sparse, Multivector

Runs On
:   Self-hosted

### [Amazon Bedrock](https://qdrant.tech/documentation/embeddings/bedrock/)

Amazon Titan, Amazon Nova, Cohere, and TwelveLabs embedding models through Amazon Bedrock, in your AWS account.

Input
:   Text, Image, Video, Audio

Vectors
:   Dense

Runs On
:   Provider API

### [Cohere](https://qdrant.tech/documentation/embeddings/cohere/)

Multimodal Embed models for text and images, with separate document and query input types.

Input
:   Text, Image

Vectors
:   Dense

Runs On
:   Provider API, Qdrant Cloud Inference

### [Gemini](https://qdrant.tech/documentation/embeddings/gemini/)

Multimodal embedding model for text, images, video, audio, and PDFs, with adjustable dimensions.

Input
:   Text, Image, Video, Audio, PDF

Vectors
:   Dense

Runs On
:   Provider API

### [Jina AI](https://qdrant.tech/documentation/embeddings/jina-embeddings/)

Multilingual text, code, and multimodal embeddings with task adapters and multivector output.

Input
:   Text, Image, Video, Audio, PDF

Vectors
:   Dense, Multivector

Runs On
:   Provider API, Qdrant Cloud Inference

### [Mistral](https://qdrant.tech/documentation/embeddings/mistral/)

Text and code embedding models through the Mistral API, or through OpenRouter on Qdrant Cloud.

Input
:   Text

Vectors
:   Dense

Runs On
:   Provider API, Qdrant Cloud Inference

### [Mixedbread](https://qdrant.tech/documentation/embeddings/mixedbread/)

Open-weight text embedding models to run yourself, on Qdrant Cloud Inference, or through a legacy API.

Input
:   Text

Vectors
:   Dense

Runs On
:   Provider API, Self-hosted, Qdrant Cloud Inference

### [Nomic](https://qdrant.tech/documentation/embeddings/nomic/)

Open text and image embedding models with Matryoshka sizes, through the Nomic API or FastEmbed.

Input
:   Text, Image

Vectors
:   Dense

Runs On
:   Provider API, Self-hosted

### [NVIDIA](https://qdrant.tech/documentation/embeddings/nvidia/)

NVIDIA Nemotron text and image embedding models, through the NVIDIA API or self-hosted NIM containers.

Input
:   Text, Image

Vectors
:   Dense

Runs On
:   Provider API, Self-hosted

### [Ollama](https://qdrant.tech/documentation/embeddings/ollama/)

Runs open embedding models such as Qwen3 Embedding and EmbeddingGemma 2 on your own hardware.

Input
:   Text

Vectors
:   Dense

Runs On
:   Self-hosted

### [OpenAI](https://qdrant.tech/documentation/embeddings/openai/)

Text embedding models with adjustable dimensions, through the OpenAI API or Qdrant Cloud Inference.

Input
:   Text

Vectors
:   Dense

Runs On
:   Provider API, Qdrant Cloud Inference

### [Superlinked](https://qdrant.tech/documentation/embeddings/superlinked/)

Open-source inference server for 100+ dense, sparse, and multivector models, self-hosted or serverless.

Input
:   Text

Vectors
:   Dense, Sparse, Multivector

Runs On
:   Self-hosted, Provider API

### [TwelveLabs](https://qdrant.tech/documentation/embeddings/twelvelabs/)

Marengo models that embed video, audio, images, text, and documents in one vector space.

Input
:   Text, Image, Video, Audio, PDF

Vectors
:   Dense

Runs On
:   Provider API

### [Upstage](https://qdrant.tech/documentation/embeddings/upstage/)

Solar text embeddings with paired passage and query models, through an OpenAI-compatible API.

Input
:   Text

Vectors
:   Dense

Runs On
:   Provider API

### [Voyage AI](https://qdrant.tech/documentation/embeddings/voyage/)

Text, code, and multimodal embedding models, plus the open-weight voyage-4-nano for local use.

Input
:   Text, Image, Video

Vectors
:   Dense

Runs On
:   Provider API, Self-hosted
