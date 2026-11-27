"""Router: Geometrie (/api/geometrie) — Text → 3D-Körper.

Wege (je im Profil unter „Werkzeuge" schaltbar und nur wenn installiert):
  freecad  eigenes Part-API-Prompt + eingeschränkte Ausführung in FreeCADCmd
  t2g      Prompt + Sandbox der installierten Workbench TextToGeometry
  picogk   PicoGK-Web-API (/interpret → /generate-shape), Voxel → STL

Ablage je Lauf unter ``data/geometrie/<id>/`` (modell.py, modell.step,
modell.stl, info.json). Der Chat-Befehl ``/geometrie`` und der Tab nutzen
dieselbe SSE-Route; die drehbare Ansicht lädt ``modell.stl``.

config.json: freecad_cmd (Liste/String), freecad_cwd, t2g_dir, picogk_url
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import uuid

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, StreamingResponse

from tools import geometrie as _geo
from tools import llm as _llm

from core import *  # noqa: F401,F403
import core as _core  # noqa: F401

router = APIRouter()
GEO_DIR = DATA_DIR / "geometrie"
_ID_RE = re.compile(r"^[0-9a-f]{12}$")
_FILES = {"modell.stl", "modell.step", "modell.py", "info.json"}
MAX_FIX = 2            # Korrekturrunden, wenn FreeCAD den Code ablehnt


def _picogk_url() -> str:
    return str(_CONFIG.get("picogk_url") or "http://localhost:5266").rstrip("/")


async def _picogk_up() -> bool:
    try:
        async with httpx.AsyncClient(timeout=2) as c:
            r = await c.get(_picogk_url() + "/skills")
        return r.status_code == 200
    except Exception:
        return False


async def _backends() -> list:
    fc = bool(_geo.freecad_command(_CONFIG))
    out = [
        {"id": "freecad", "label": "FreeCAD (Part-API)", "werkzeug": "geo_freecad",
         "installed": fc, "hinweis": "" if fc else "FreeCADCmd nicht gefunden (freecad_cmd)"},
        {"id": "t2g", "label": "TextToGeometry (Workbench)", "werkzeug": "geo_t2g",
         "installed": fc and bool(_geo.t2g_dir(_CONFIG)),
         "hinweis": "" if _geo.t2g_dir(_CONFIG) else "Workbench nicht gefunden (t2g_dir)"},
        {"id": "picogk", "label": "PicoGK (Voxel)", "werkzeug": "geo_picogk",
         "installed": await _picogk_up(),
         "hinweis": f"PicoGK-Web-API unter {_picogk_url()} nicht erreichbar"},
    ]
    for b in out:
        b["enabled"] = _werkzeug_an(b["werkzeug"])
        b["available"] = b["enabled"] and b["installed"]
        if b["installed"]:
            b["hinweis"] = ""
    return out


@router.get("/api/geometrie/config")
async def geometrie_config():
    bs = await _backends()
    return {"backends": bs, "any": any(b["available"] for b in bs)}


def _new_run() -> tuple:
    rid = uuid.uuid4().hex[:12]
    d = GEO_DIR / rid
    d.mkdir(parents=True, exist_ok=True)
    return rid, d


async def _llm_code(model: str, system: str, msgs: list, tok: dict) -> str:
    async with _model_session(model), httpx.AsyncClient(timeout=600) as client:
        resp = await _llm.chat(client, {
            "model": model, "think": False, "stream": False,
            "messages": [{"role": "system", "content": system}] + msgs,
            "options": {"num_ctx": _profile_num_ctx(), "temperature": 0.2},
            "keep_alive": KEEP_ALIVE,
        })
        resp.raise_for_status()
        j = resp.json()
    ti, to = _llm_tok(j)
    tok["in"] += ti
    tok["out"] += to
    return (j.get("message") or {}).get("content", "")


def _result_frame(rid: str, backend: str, info: dict) -> dict:
    base = f"/api/geometrie/file/{rid}/"
    files = {"stl": base + "modell.stl"}
    if (GEO_DIR / rid / "modell.step").exists():
        files["step"] = base + "modell.step"
    if (GEO_DIR / rid / "modell.py").exists():
        files["code"] = base + "modell.py"
    return {"type": "result", "id": rid, "backend": backend, "info": info, "files": files}


async def _gen_freecad(prompt: str, backend: str, model: str, code_in: str):
    tok = {"in": 0, "out": 0}
    rid, d = _new_run()
    mode = "t2g" if backend == "t2g" else "freecad"
    system = _geo.t2g_system_prompt(_CONFIG) if mode == "t2g" else _geo.SYSTEM_PROMPT
    msgs = [{"role": "user", "content": prompt}]
    code = code_in.strip()
    if not code:
        yield _sse({"type": "step", "text": f"Code wird geschrieben ({model}) …"})
        try:
            raw = await _llm_code(model, system, msgs, tok)
        except Exception as e:
            yield _sse({"type": "error", "error": f"Sprachmodell: {e}"})
            return
        code = _geo.extract_code(raw)
        msgs.append({"role": "assistant", "content": raw})
    for runde in range(MAX_FIX + 1):
        yield _sse({"type": "code", "code": code, "round": runde})
        yield _sse({"type": "step", "text": "FreeCAD baut den Körper …"})
        res = await asyncio.to_thread(_geo.run_freecad, code, str(d), _CONFIG, mode)
        if res.get("ok"):
            info = {k: v for k, v in res.items() if k != "ok"}
            info.update({"prompt": prompt, "model": model, "runden": runde, "backend": backend})
            (d / "info.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
            yield _sse(_result_frame(rid, backend, info))
            yield _sse({"type": "done", "tokens": tok})
            return
        fehler = res.get("fehler", "unbekannt")
        if res.get("trace"):
            fehler += "\n" + "\n".join(res["trace"][-4:])
        if runde >= MAX_FIX or code_in.strip():
            yield _sse({"type": "error", "error": fehler, "code": code})
            yield _sse({"type": "done", "tokens": tok})
            return
        yield _sse({"type": "step", "text": f"FreeCAD-Fehler, Korrekturrunde {runde + 1}: {fehler.splitlines()[0]}"})
        msgs.append({"role": "user", "content": _geo.FIX_PROMPT.format(fehler=fehler)})
        try:
            raw = await _llm_code(model, system, msgs, tok)
        except Exception as e:
            yield _sse({"type": "error", "error": f"Sprachmodell: {e}"})
            return
        msgs.append({"role": "assistant", "content": raw})
        code = _geo.extract_code(raw)


async def _gen_picogk(prompt: str):
    rid, d = _new_run()
    url = _picogk_url()
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(180, connect=5)) as c:
            yield _sse({"type": "step", "text": "PicoGK deutet die Beschreibung …"})
            r = await c.post(url + "/interpret", json={"text": prompt})
            j = r.json()
            if r.status_code >= 400:
                yield _sse({"type": "error", "error": j.get("error") or j.get("detail") or f"HTTP {r.status_code}"})
                return
            yield _sse({"type": "step", "text": f"Form: {j.get('type')} · {json.dumps(j.get('values', {}), ensure_ascii=False)}"})
            yield _sse({"type": "step", "text": "PicoGK erzeugt die Voxelgeometrie …"})
            r = await c.post(url + "/generate-shape", json={"type": j.get("type"), "values": j.get("values", {})})
            g = r.json()
            if r.status_code >= 400:
                yield _sse({"type": "error", "error": g.get("error") or g.get("detail") or f"HTTP {r.status_code}"})
                return
            async with c.stream("GET", url + g["fileUrl"]) as s:
                with open(d / "modell.stl", "wb") as fh:
                    async for chunk in s.aiter_bytes():
                        fh.write(chunk)
    except Exception as e:
        yield _sse({"type": "error", "error": f"PicoGK: {e}"})
        return
    bb = g.get("boundingBoxMM") or {}
    info = {"backend": "picogk", "prompt": prompt, "form": j.get("type"), "werte": j.get("values"),
            "dreiecke": g.get("triangleCount"),
            "bbox_mm": [bb.get("x"), bb.get("y"), bb.get("z")],
            "datei_mb": round((d / "modell.stl").stat().st_size / 1e6, 1)}
    (d / "info.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    yield _sse(_result_frame(rid, "picogk", info))
    yield _sse({"type": "done", "tokens": {"in": 0, "out": 0}})


@router.post("/api/geometrie/generate")
async def geometrie_generate(req: Request):
    """SSE: ``step``/``code``/``result``/``error``/``done``. Body:
    ``{prompt, backend?, model?, code?}`` — mit ``code`` wird nur ausgeführt."""
    body = await req.json()
    prompt = str(body.get("prompt", "") or "").strip()
    code = str(body.get("code", "") or "")
    if not prompt and not code:
        raise HTTPException(400, "Beschreibung fehlt.")
    bs = {b["id"]: b for b in await _backends()}
    want = str(body.get("backend") or "").strip()
    if not want:
        want = next((k for k in ("freecad", "t2g", "picogk") if bs[k]["available"]), "")
    b = bs.get(want)
    if not b:
        raise HTTPException(503, "Kein Geometrie-Weg verfügbar (Profil → Werkzeuge, Installation).")
    if not b["enabled"]:
        raise HTTPException(403, f"{b['label']} ist im Profil abgeschaltet.")
    if not b["installed"]:
        raise HTTPException(503, b["hinweis"] or f"{b['label']} nicht verfügbar.")
    if want == "picogk":
        gen = _gen_picogk(prompt)
    else:
        model = _pick_model(body.get("model"), _model_for("coding"))
        gen = _gen_freecad(prompt, want, model, code)

    async def _stream():
        yield _sse({"type": "start", "backend": want})
        try:
            async for f in gen:
                yield f
        except Exception as e:  # nie still abbrechen: Fehler als Frame
            yield _sse({"type": "error", "error": f"{type(e).__name__}: {e}"})
            yield _sse({"type": "done", "tokens": {"in": 0, "out": 0}})

    return StreamingResponse(_stream(), media_type="text/event-stream")


@router.get("/api/geometrie/file/{rid}/{name}")
async def geometrie_file(rid: str, name: str):
    if not _ID_RE.match(rid) or name not in _FILES:
        raise HTTPException(404, "unbekannt")
    p = GEO_DIR / rid / name
    if not p.exists():
        raise HTTPException(404, "nicht vorhanden")
    media = {"stl": "model/stl", "step": "application/step", "py": "text/x-python",
             "json": "application/json"}[name.rsplit(".", 1)[1]]
    return FileResponse(p, media_type=media, filename=f"geometrie_{rid}_{name}")
