"""Voxtral-Brücke: lokale Spracherkennung mit Mistral Voxtral (Apache-2.0).

Eigenständiger Dienst in EIGENER venv (torch + transformers >= 5), analog zu
``z-video``: das FastAPI-Backend bleibt torch-frei und ruft diesen Dienst über
HTTP. Nur ``127.0.0.1``.

  GET  /health                      -> {"ok": true, "loaded": bool, "model": ...}
  POST /transcribe  {"path", "language", "chunk_s", "max_new_tokens"}
                                    -> {"text", "chunks", "seconds", "model"}
  POST /unload                      -> Modell aus dem VRAM nehmen

Das Modell lädt erst beim ersten Auftrag und wird danach wieder entladen
(``--keep`` hält es geladen): Voxtral Mini 3B braucht in bf16 rund 9 GB VRAM
und soll neben einem großen Ollama-Modell nicht dauerhaft liegen bleiben.

Herkunft: Transkriptionsteil aus dem Projekt „voxtral" (AI Media Studio,
app.py: ``load_voxtral_engine``, ``split_audio``, ``apply_transcription_request``).
"""
from __future__ import annotations

import argparse
import gc
import glob
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL_ID = os.environ.get("VOXTRAL_MODEL", "mistralai/Voxtral-Mini-3B-2507")
_lock = threading.Lock()          # immer nur ein Auftrag auf der GPU
_engine = None                    # (processor, model, device)
KEEP = False


def _load():
    global _engine
    if _engine is not None:
        return _engine
    import torch
    from transformers import AutoProcessor, VoxtralForConditionalGeneration
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    proc = AutoProcessor.from_pretrained(MODEL_ID)
    model = VoxtralForConditionalGeneration.from_pretrained(
        MODEL_ID, torch_dtype=torch.bfloat16 if dev == "cuda" else torch.float32,
        device_map=dev)
    if proc.tokenizer.pad_token is None:
        proc.tokenizer.pad_token = proc.tokenizer.eos_token
    _engine = (proc, model, dev)
    return _engine


def _unload():
    global _engine
    _engine = None
    gc.collect()
    try:
        import torch
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
    except Exception:
        pass


def _split(path: str, seconds: int, workdir: str) -> list:
    """Lange Aufnahmen in Stücke schneiden (ffmpeg, ohne Neukodierung).
    Ohne ffmpeg oder bei kurzer Datei: die Datei selbst."""
    if seconds <= 0 or not shutil.which("ffmpeg"):
        return [path]
    ext = os.path.splitext(path)[1] or ".wav"
    pattern = os.path.join(workdir, f"part_%03d{ext}")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", path, "-f", "segment",
                    "-segment_time", str(seconds), "-c", "copy",
                    "-reset_timestamps", "1", pattern],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    parts = sorted(glob.glob(os.path.join(workdir, f"part_*{ext}")))
    return parts or [path]


def _run(path: str, language: str, chunk_s: int, max_new_tokens: int) -> list:
    """Eigentliche Erkennung. Eigene Funktion, damit beim Rücksprung alle
    lokalen Verweise auf Modell und Tensoren weg sind — sonst gibt
    ``_unload`` den Grafikspeicher nicht frei (gemessen: 9,3 GB blieben belegt)."""
    import torch
    proc, model, dev = _load()
    texts = []
    with tempfile.TemporaryDirectory(prefix="voxtral_") as wd:
        for p in _split(path, chunk_s, wd):
            kw = {"audio": p, "model_id": MODEL_ID}
            if language and language != "auto":
                kw["language"] = language
            inputs = proc.apply_transcription_request(**kw)
            inputs = inputs.to(dev, dtype=torch.bfloat16 if dev == "cuda" else torch.float32)
            with torch.no_grad():
                out = model.generate(**inputs, max_new_tokens=max_new_tokens, do_sample=False)
            texts.append(proc.batch_decode(out[:, inputs.input_ids.shape[1]:],
                                           skip_special_tokens=True)[0].strip())
    return texts


def transcribe(path: str, language: str = "de", chunk_s: int = 1200,
               max_new_tokens: int = 8000) -> dict:
    t0 = time.time()
    with _lock:
        try:
            texts = _run(path, language, chunk_s, max_new_tokens)
        finally:
            if not KEEP:
                _unload()
    return {"text": "\n".join(t for t in texts if t).strip(), "chunks": len(texts),
            "seconds": round(time.time() - t0, 1), "model": MODEL_ID}


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, obj: dict):
        b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.startswith("/health"):
            return self._send(200, {"ok": True, "loaded": _engine is not None, "model": MODEL_ID})
        self._send(404, {"error": "unbekannt"})

    def do_POST(self):
        try:
            n = int(self.headers.get("Content-Length", 0) or 0)
            body = json.loads(self.rfile.read(n) or b"{}")
            if self.path.startswith("/unload"):
                with _lock:
                    _unload()
                return self._send(200, {"ok": True})
            if self.path.startswith("/transcribe"):
                p = str(body.get("path", ""))
                if not p or not os.path.isfile(p):
                    return self._send(400, {"error": "Audiodatei nicht gefunden."})
                res = transcribe(p, str(body.get("language") or "de"),
                                 int(body.get("chunk_s", 1200) or 0),
                                 int(body.get("max_new_tokens", 8000) or 8000))
                return self._send(200, res)
            self._send(404, {"error": "unbekannt"})
        except Exception as e:  # Fehler als Antwort, Dienst bleibt stehen
            self._send(500, {"error": f"{type(e).__name__}: {e}"})


def main():
    global KEEP
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=7880)
    ap.add_argument("--keep", action="store_true", help="Modell zwischen Aufträgen geladen lassen")
    a = ap.parse_args()
    KEEP = a.keep
    print(f"Voxtral-Brücke auf http://127.0.0.1:{a.port} ({MODEL_ID})", flush=True)
    ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
