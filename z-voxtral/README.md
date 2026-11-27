# Voxtral – lokale Spracherkennung (z-voxtral)

Optionales Werkzeug: Transkription mit **Mistral Voxtral Mini 3B** (Apache-2.0),
als zusätzlicher Motor im Reiter **🎙 Transkription** neben faster-whisper und API.
Läuft in einer **eigenen venv** (torch + transformers ≥ 5) als HTTP-Brücke auf
`127.0.0.1:7880`; das Framework startet sie bei Bedarf selbst.

- **Installation:** `./install_zvoxtral.sh` (Linux). Eine vorhandene venv mit
  transformers ≥ 5 und mistral-common geht auch: in `config.json` `voxtral_python`
  auf deren Python setzen.
- **Gewichte:** ~9 GB, landen im Hugging-Face-Cache. Liegt der Cache woanders,
  `voxtral_hf_home` in `config.json` setzen.
- **VRAM:** ~9 GB in bf16. Vor jedem Auftrag entlädt das Framework die Ollama-Modelle,
  danach entlädt die Brücke Voxtral wieder (`--keep` hält es geladen).
- **Lange Aufnahmen** werden mit ffmpeg in 20-Minuten-Stücke geschnitten.

| config.json | Bedeutung | Vorgabe |
|---|---|---|
| `voxtral_url` | Adresse der Brücke | `http://127.0.0.1:7880` |
| `voxtral_python` | Python der venv | `z-voxtral/venv/bin/python` |
| `voxtral_hf_home` | HF-Cache (HF_HOME) | Systemvorgabe |
| `voxtral_autostart` | Brücke selbst starten | `true` |

Herkunft: Transkriptionsteil des Projekts „voxtral“ (AI Media Studio, Streamlit).
Sprachausgabe (XTTS) und Hörbuch-Teil sind nicht übernommen.
