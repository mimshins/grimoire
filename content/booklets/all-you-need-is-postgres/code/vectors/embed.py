"""Turns every dish and every line of queries.txt into a vector.

The results are in embeddings.tsv already. You need this only to change the
texts or the model. From the code directory:

  pip install sentence-transformers==6.3.0
  docker compose exec -T db psql -U delivery -At -f /code/vectors/texts.sql \
    | python vectors/embed.py > vectors/new.tsv \
    && mv vectors/new.tsv vectors/embeddings.tsv

The last decimal can differ on another machine.
"""

import pathlib
import sys

from sentence_transformers import SentenceTransformer

MODEL = "all-MiniLM-L6-v2", "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
# Embeds one query, to show what happens when two models meet.
OTHER = "all-MiniLM-L12-v2", "a50ef00143b4d5391434df20ae11632588ac25be"


def embed(name, revision, kind, texts):
    model = SentenceTransformer(f"sentence-transformers/{name}", revision=revision)
    for text, vector in zip(texts, model.encode(texts, normalize_embeddings=True)):
        numbers = ",".join(f"{x:.4f}" for x in vector)
        print(name, kind, text, f"{{{numbers}}}", sep="\t")


queries = (pathlib.Path(__file__).parent / "queries.txt").read_text().splitlines()
embed(*MODEL, "dish", sys.stdin.read().splitlines())
embed(*MODEL, "query", queries)
embed(*OTHER, "query", ["mild curry for children"])
