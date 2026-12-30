---
title: Retrieval
summary:
  How to give a model knowledge it was not trained on. Covers finding the right
  passages, putting them in front of the model, and checking the answer.
---

# Retrieval

How to give a model knowledge it was not trained on. A model knows nothing about
your documents, and it may not tell you when its own knowledge is old. So you
find the right passages and put them in front of it.

## Entries

The entries are in reading order. They start with how text becomes a vector you
can search, and with the whole pipeline. Then they improve its parts: how you
cut documents and how you rank results. The last two let the model search for
itself, and use the links between facts.

- [Text Embeddings](./text-embeddings.md)
- [Retrieval-Augmented Generation](./retrieval-augmented-generation.md)
- [Document Parsing and Chunking](./document-chunking.md)
- [Reranking](./reranking.md)
- [Agentic Search](./agentic-search.md)
- [Knowledge Graphs for Retrieval](./graph-retrieval.md)
