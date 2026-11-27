#!/usr/bin/env bash
# Eigene venv für die Voxtral-Brücke (GPU/CUDA empfohlen). Die Gewichte
# (~9 GB) lädt der erste Auftrag in den Hugging-Face-Cache, nicht ins Repo.
set -e
cd "$(dirname "$0")"
python3 -m venv venv
./venv/bin/pip install --upgrade pip
./venv/bin/pip install -r requirements.txt
echo "Fertig. Start: ./venv/bin/python voxtral_server.py --port 7880 (startet das Framework auch selbst)."
