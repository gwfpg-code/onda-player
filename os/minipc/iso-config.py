#!/usr/bin/env python3
"""Onda: scrive indirizzo di Onda e chiave degli aggiornamenti nell'immagine dei mini PC (segnaposto /onda/onda.conf).

    python3 iso-config.py <immagine.iso> <indirizzo di Onda> [chiave.pem]

Modifica il file sul posto. Onda fa la stessa cosa mentre invia l'immagine (backend/app/player_dist.py), senza
toccare la copia originale: il formato è questo e va tenuto uguale nei due posti.
"""
import mmap
import sys

CONF_SIZE = 16384
MARKER = b"# onda-iso-config 1 ONDA-ISO-CONFIG-PLACEHOLDER-5d8e2a71c4b9"


def render(url: str, key_pem: str = "") -> bytes:
    body = f"# onda-iso-config 1\nonda_url={url}\n{key_pem.strip()}\n".encode()
    if len(body) > CONF_SIZE - 1:
        raise ValueError("configurazione troppo lunga")
    return body + b" " * (CONF_SIZE - 1 - len(body)) + b"\n"


def main() -> None:
    iso, url = sys.argv[1], sys.argv[2]
    key = open(sys.argv[3]).read() if len(sys.argv) > 3 else ""
    with open(iso, "r+b") as f, mmap.mmap(f.fileno(), 0) as mm:
        at = mm.find(MARKER)
        if at < 0 or mm.find(MARKER, at + 1) >= 0:
            sys.exit("segnaposto assente o ripetuto")
        mm[at:at + CONF_SIZE] = render(url, key)
    print(f"Configurazione scritta a {at}")


if __name__ == "__main__":
    main()
