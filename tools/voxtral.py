"""Client für die Voxtral-Brücke (``z-voxtral/voxtral_server.py``).

Das Backend bleibt torch-frei: Voxtral läuft in eigener venv als HTTP-Dienst,
den diese Hilfen finden, bei Bedarf starten und aufrufen (Muster wie z-video).
"""
from __future__ import annotations

import asyncio
import os
import sys
from typing import Optional

import httpx

_launch_lock = asyncio.Lock()


def url(cfg: dict) -> str:
    return str(cfg.get("voxtral_url") or "http://127.0.0.1:7880").rstrip("/")


def server_dir(app_dir: str) -> Optional[str]:
    d = os.path.join(app_dir, "z-voxtral")
    return d if os.path.exists(os.path.join(d, "voxtral_server.py")) else None


def python(cfg: dict, app_dir: str) -> Optional[str]:
    """Python der Brücke: ``voxtral_python`` aus config.json, sonst z-voxtral/venv."""
    cands = [str(cfg.get("voxtral_python") or "").strip()]
    d = server_dir(app_dir) or ""
    cands += [os.path.join(d, "venv", "bin", "python"),
              os.path.join(d, "venv", "Scripts", "python.exe")]
    for c in cands:
        if c and os.path.exists(c):
            return c
    return None


def available(cfg: dict, app_dir: str) -> bool:
    return bool(server_dir(app_dir) and python(cfg, app_dir))


async def reachable(cfg: dict) -> bool:
    try:
        async with httpx.AsyncClient(timeout=2) as c:
            r = await c.get(url(cfg) + "/health")
        return r.status_code == 200
    except Exception:
        return False


async def ensure(cfg: dict, app_dir: str) -> bool:
    """Brücke erreichbar machen; startet sie selbst (``voxtral_autostart``)."""
    if await reachable(cfg):
        return True
    if not cfg.get("voxtral_autostart", True) or not available(cfg, app_dir):
        return False
    import subprocess
    from urllib.parse import urlparse
    port = urlparse(url(cfg)).port or 7880
    env = dict(os.environ)
    if cfg.get("voxtral_hf_home"):
        env["HF_HOME"] = str(cfg["voxtral_hf_home"])
    async with _launch_lock:
        if await reachable(cfg):
            return True
        d = server_dir(app_dir)
        log = open(os.path.join(d, "voxtral_server.log"), "ab")
        kw = dict(cwd=d, stdout=log, stderr=log, stdin=subprocess.DEVNULL, env=env)
        if sys.platform == "win32":
            kw["creationflags"] = 0x00000008 | 0x00000200
        else:
            kw["start_new_session"] = True
        subprocess.Popen([python(cfg, app_dir), "voxtral_server.py", "--port", str(port)], **kw)
        for _ in range(40):            # Start ohne Modell: wenige Sekunden (torch-Import)
            await asyncio.sleep(0.5)
            if await reachable(cfg):
                return True
    return False


async def transcribe(cfg: dict, path: str, language: str = "de") -> dict:
    async with httpx.AsyncClient(timeout=httpx.Timeout(3600, connect=10)) as c:
        r = await c.post(url(cfg) + "/transcribe",
                         json={"path": path, "language": language or "de",
                               "chunk_s": int(cfg.get("voxtral_chunk_s", 1200))})
    j = r.json()
    if r.status_code >= 400:
        raise RuntimeError(j.get("error") or f"HTTP {r.status_code}")
    return j
