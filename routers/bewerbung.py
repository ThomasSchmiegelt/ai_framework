"""Router: Bewerbungs-Werkstatt (/api/bewerbung) — eingebettetes Fremdwerkzeug.

Die Bewerbungs-Werkstatt ist ein eigenständiges Programm (Python-Standardbibliothek,
eigener Server auf 127.0.0.1:8765, eigene Oberfläche, MIT). Das Framework findet
es, startet es bei Bedarf und zeigt seine Oberfläche im Reiter 💼 Bewerbung
(iframe). Fachlogik und Daten bleiben bei der Werkstatt; die persönlichen Daten
liegen getrennt in ``bewerbung_daten`` (Vorgabe ``data/bewerbung``, nicht im Git).

config.json:
  bewerbung_dir    Ordner der Werkstatt (sonst ./z-bewerbung, ~/bewerbungs-werkstatt)
  bewerbung_daten  Datenordner (BW_DATEN), Vorgabe data/bewerbung
  bewerbung_port   Port, Vorgabe 8765
"""
from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import sys
from typing import Optional

import httpx
from fastapi import APIRouter, HTTPException

from core import *  # noqa: F401,F403
import core as _core  # noqa: F401

router = APIRouter()
_launch_lock = asyncio.Lock()


def _port() -> int:
    return int(_CONFIG.get("bewerbung_port", 8765) or 8765)


def _url() -> str:
    return f"http://127.0.0.1:{_port()}"


def _dir() -> Optional[str]:
    cands = [str(_CONFIG.get("bewerbung_dir", "") or "").strip(),
             os.path.join(str(APP_DIR), "z-bewerbung"),
             os.path.join(os.path.expanduser("~"), "bewerbungs-werkstatt")]
    for c in cands:
        if c and os.path.exists(os.path.join(c, "werkstatt", "server.py")):
            return c
    return None


def _daten() -> str:
    d = str(_CONFIG.get("bewerbung_daten", "") or "").strip()
    return d or str(DATA_DIR / "bewerbung")


async def _reachable() -> bool:
    try:
        async with httpx.AsyncClient(timeout=2) as c:
            r = await c.get(_url() + "/", headers={"Host": f"127.0.0.1:{_port()}"})
        return r.status_code < 500
    except Exception:
        return False


@router.get("/api/bewerbung/config")
async def bewerbung_config():
    d = _dir()
    return {
        "enabled": _werkzeug_an("bewerbung"),
        "installed": bool(d),
        "running": await _reachable(),
        "url": _url(),
        "dir": d or "",
        "daten": _daten(),
        "latexmk": bool(shutil.which("latexmk")),
        "hinweis": "" if d else ("Bewerbungs-Werkstatt nicht gefunden. In config.json "
                                 "'bewerbung_dir' auf den Ordner setzen oder nach "
                                 "z-bewerbung/ kopieren."),
    }


@router.post("/api/bewerbung/start")
async def bewerbung_start():
    if not _werkzeug_an("bewerbung"):
        raise HTTPException(403, "Bewerbungs-Werkstatt ist im Profil abgeschaltet (Werkzeuge).")
    if await _reachable():
        return {"ok": True, "url": _url(), "started": False}
    d = _dir()
    if not d:
        raise HTTPException(404, "Bewerbungs-Werkstatt nicht gefunden (bewerbung_dir).")
    daten = _daten()
    env = dict(os.environ, BW_PORT=str(_port()), BW_DATEN=daten)
    os.makedirs(os.path.dirname(daten) or ".", exist_ok=True)
    async with _launch_lock:
        if await _reachable():
            return {"ok": True, "url": _url(), "started": False}
        log = open(DATA_DIR / "bewerbung_server.log", "ab")
        kw = dict(cwd=d, env=env, stdout=log, stderr=log, stdin=subprocess.DEVNULL)
        if sys.platform == "win32":
            kw["creationflags"] = 0x00000008 | 0x00000200
        else:
            kw["start_new_session"] = True
        subprocess.Popen([sys.executable, "-m", "werkstatt.server"], **kw)
        for _ in range(30):
            await asyncio.sleep(0.3)
            if await _reachable():
                return {"ok": True, "url": _url(), "started": True}
    raise HTTPException(503, "Werkstatt startet nicht – siehe data/bewerbung_server.log.")
