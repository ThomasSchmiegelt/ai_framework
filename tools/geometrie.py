"""Geometrie-Engine: Text → 3D-Körper über FreeCAD (headless) oder PicoGK.

Reine Logik (stdlib), kein FastAPI/DB — HTTP, LLM und Persistenz liegen in
``routers/geometrie.py``. Drei Wege, alle optional und einzeln im Profil
schaltbar:

* ``freecad``  — das Modell schreibt Part-API-Code, der in ``FreeCADCmd`` in
  einem eingeschränkten Namensraum läuft (Import-Positivliste, keine
  Datei-/Netzfunktionen). Ergebnis: STEP + STL + Kennwerte.
* ``t2g``      — wie ``freecad``, aber mit Systemprompt und Sandbox der
  installierten Workbench *TextToGeometry*. Deren Code wird zur Laufzeit aus dem
  Installationsordner geladen und **nicht** mit diesem Repo ausgeliefert
  (eigene Lizenz: PolyForm Noncommercial).
* ``picogk``   — Freitext → ``/interpret`` → ``/generate-shape`` der lokalen
  PicoGK-Web-API (Voxel/implizit, liefert STL).

Ein Körper entsteht immer als Datei unter ``<out_dir>``; Messwerte stammen aus
FreeCAD bzw. der PicoGK-Antwort, nie aus dem Sprachmodell.
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import shlex
import shutil
import subprocess
from typing import Optional

# ── FreeCAD finden ───────────────────────────────────────────────────────────


def freecad_command(cfg: dict) -> Optional[list]:
    """Aufruf für FreeCADCmd: ``freecad_cmd`` aus config.json (Liste oder String,
    z. B. ein ``pixi run … -- FreeCADCmd``), sonst FreeCADCmd/freecadcmd im PATH."""
    c = cfg.get("freecad_cmd")
    if isinstance(c, list) and c:
        return [str(x) for x in c]
    if isinstance(c, str) and c.strip():
        return shlex.split(c, posix=os.name != "nt")
    for name in ("FreeCADCmd", "freecadcmd", "FreeCADCmd.exe"):
        p = shutil.which(name)
        if p:
            return [p]
    return None


def t2g_dir(cfg: dict) -> Optional[str]:
    """Installationsordner der Workbench TextToGeometry (enthält T2GCore.py)."""
    home = os.path.expanduser("~")
    cands = [str(cfg.get("t2g_dir") or "").strip(),
             os.path.join(home, ".local", "share", "FreeCAD", "v1-1", "Mod", "TextToGeometry"),
             os.path.join(home, ".local", "share", "FreeCAD", "Mod", "TextToGeometry"),
             os.path.join(os.environ.get("APPDATA", ""), "FreeCAD", "v1-1", "Mod", "TextToGeometry"),
             os.path.join(os.environ.get("APPDATA", ""), "FreeCAD", "Mod", "TextToGeometry")]
    for c in cands:
        if c and os.path.isfile(os.path.join(c, "T2GCore.py")):
            return c
    return None


_T2G_MOD = None


def t2g_system_prompt(cfg: dict) -> Optional[str]:
    """Systemprompt der installierten Workbench (T2GCore.SYSTEM_PROMPT).
    T2GCore importiert auf oberster Ebene nur die Standardbibliothek."""
    global _T2G_MOD
    d = t2g_dir(cfg)
    if not d:
        return None
    if _T2G_MOD is None:
        spec = importlib.util.spec_from_file_location("_t2g_core_extern", os.path.join(d, "T2GCore.py"))
        mod = importlib.util.module_from_spec(spec)
        import sys
        sys.modules[spec.name] = mod      # dataclasses schlagen das Modul dort nach
        spec.loader.exec_module(mod)
        _T2G_MOD = mod
    return getattr(_T2G_MOD, "SYSTEM_PROMPT", None)


# ── Prompt für den eigenen FreeCAD-Weg ───────────────────────────────────────

SYSTEM_PROMPT = """\
Du bist Konstrukteur und schreibst FreeCAD-Python-Code (Part-API), der einen Körper erzeugt.

AUSGABE
- Genau EIN ```python-Block, sonst nichts.
- Erlaubte Importe NUR: Part, FreeCAD, math. Keine Dateien, kein print, kein Dokument, kein Part.show.
- Der Code endet mit:  result = [<Part.Shape>, ...]   (ein Körper = Liste mit einem Element)
- Einheiten: Millimeter, Winkel in Grad bei shape.rotate(...).

BAUSTEINE
- Part.makeBox(l,b,h,[pnt]), Part.makeCylinder(r,h,[pnt],[dir]), Part.makeCone(r1,r2,h,[pnt],[dir]),
  Part.makeSphere(r,[pnt]), Part.makeTorus(R,r,[pnt],[dir])
- Boolesch: a.fuse(b), a.cut(b), a.common(b)
- Lage: s.translate(FreeCAD.Vector(x,y,z)), s.rotate(FreeCAD.Vector(0,0,0), FreeCAD.Vector(0,0,1), grad)
- Profil: Part.Face(Part.makePolygon([FreeCAD.Vector(...), ..., erster Punkt])).extrude(FreeCAD.Vector(0,0,h))
- Drehteil: face.revolve(FreeCAD.Vector(0,0,0), FreeCAD.Vector(0,0,1), 360)  (Profil in der XZ-Ebene, x >= 0)
- Kanten runden: s.makeFillet(r, s.Edges)  — nur wenn verlangt, sonst weglassen (bricht leicht).
- Lochkreis: in einer Schleife Zylinder erzeugen und nacheinander abziehen.

REGELN
- Fehlende Maße sinnvoll wählen und als Kommentar `# Annahme: ...` oben im Code nennen.
- Einfach und boolesch robust bauen; keine Flächen, die sich nur berühren.
"""

FIX_PROMPT = """\
Der Code ist in FreeCAD gescheitert. Fehlermeldung:
{fehler}

Korrigiere den Code. Wieder genau EIN ```python-Block, der mit `result = [...]` endet.
"""


def extract_code(text: str) -> str:
    """Python-Code aus einer Modellantwort (``<think>`` und Zäune entfernt)."""
    t = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S)
    m = re.findall(r"```(?:python|py)?\s*\n(.*?)```", t, flags=re.S)
    if m:
        return max(m, key=len).strip()
    return t.strip()


# ── Läufer im FreeCAD-Prozess ────────────────────────────────────────────────

_RUNNER = r'''
import json, math, os, sys, traceback
OUT = {out!r}
MODE = {mode!r}
T2G_DIR = {t2g!r}
ALLOWED = {{"Part", "FreeCAD", "math", "Units"}}

def _emit(tag, obj):
    sys.stdout.write("\n" + tag + json.dumps(obj) + "\n"); sys.stdout.flush()

def _own_exec(code):
    import builtins
    def _imp(name, g=None, l=None, fromlist=(), level=0):
        if level != 0 or name.split(".")[0] not in ALLOWED:
            raise ImportError("Import nicht erlaubt: " + name)
        return __import__(name, g, l, fromlist, level)
    safe = {{k: getattr(builtins, k) for k in (
        "abs","all","any","bool","dict","divmod","enumerate","filter","float","int","isinstance",
        "len","list","map","max","min","pow","range","reversed","round","set","sorted","sum",
        "tuple","zip","ValueError","Exception","True","False","None","print")
        if hasattr(builtins, k)}}
    safe["__import__"] = _imp
    ns = {{"__builtins__": safe, "__name__": "geo"}}
    exec(compile(code, "modell.py", "exec"), ns)
    if "result" not in ns:
        raise RuntimeError("Der Code definiert kein `result`.")
    r = ns["result"]
    return list(r) if isinstance(r, (list, tuple)) else [r]

try:
    import FreeCAD, Part, MeshPart
    code = open(os.path.join(OUT, "modell.py"), encoding="utf-8").read()
    if MODE == "t2g":
        sys.path.insert(0, T2G_DIR)
        import T2GCore
        shapes = T2GCore.exec_code_in_sandbox(code)
    else:
        shapes = _own_exec(code)
    shapes = [s for s in shapes if hasattr(s, "isNull") and not s.isNull()]
    if not shapes:
        raise RuntimeError("`result` enthält keinen Körper.")
    comp = shapes[0] if len(shapes) == 1 else Part.makeCompound(shapes)
    bb = comp.BoundBox
    comp.exportStep(os.path.join(OUT, "modell.step"))
    diag = max(bb.DiagonalLength, 1.0)
    mesh = MeshPart.meshFromShape(Shape=comp, LinearDeflection=max(diag / 800.0, 0.02),
                                  AngularDeflection=0.35)
    mesh.write(os.path.join(OUT, "modell.stl"))
    _emit("GEO_RESULT:", {{
        "volumen_mm3": round(comp.Volume, 3), "flaeche_mm2": round(comp.Area, 3),
        "bbox_mm": [round(bb.XLength, 3), round(bb.YLength, 3), round(bb.ZLength, 3)],
        "bbox_min": [round(bb.XMin, 3), round(bb.YMin, 3), round(bb.ZMin, 3)],
        "koerper": len(comp.Solids), "gueltig": bool(comp.isValid()),
        "dreiecke": int(mesh.CountFacets), "freecad": ".".join(FreeCAD.Version()[:3]),
    }})
except Exception as e:
    tb = traceback.format_exc().strip().splitlines()
    _emit("GEO_ERROR:", {{"fehler": f"{{type(e).__name__}}: {{e}}", "trace": tb[-6:]}})
'''


def run_freecad(code: str, out_dir: str, cfg: dict, mode: str = "freecad",
                timeout: int = 180) -> dict:
    """Führt Modellcode in FreeCADCmd aus. Rückgabe ``{"ok": True, ...Kennwerte}``
    oder ``{"ok": False, "fehler": ...}``. Blockierend → im Router per
    ``asyncio.to_thread`` aufrufen."""
    cmd = freecad_command(cfg)
    if not cmd:
        return {"ok": False, "fehler": "FreeCADCmd nicht gefunden (config.json: freecad_cmd)."}
    tdir = t2g_dir(cfg) or ""
    if mode == "t2g" and not tdir:
        return {"ok": False, "fehler": "TextToGeometry nicht installiert (config.json: t2g_dir)."}
    os.makedirs(out_dir, exist_ok=True)
    for f in ("modell.step", "modell.stl"):
        try:
            os.remove(os.path.join(out_dir, f))
        except OSError:
            pass
    with open(os.path.join(out_dir, "modell.py"), "w", encoding="utf-8") as fh:
        fh.write(code)
    runner = os.path.join(out_dir, "_runner.py")
    with open(runner, "w", encoding="utf-8") as fh:
        fh.write(_RUNNER.format(out=os.path.abspath(out_dir), mode=mode, t2g=tdir))
    cwd = str(cfg.get("freecad_cwd") or "").strip() or None
    try:
        p = subprocess.run(cmd + [runner], cwd=cwd, capture_output=True, text=True,
                           timeout=timeout, stdin=subprocess.DEVNULL,
                           encoding="utf-8", errors="replace")
        out = (p.stdout or "") + "\n" + (p.stderr or "")
    except subprocess.TimeoutExpired:
        return {"ok": False, "fehler": f"FreeCAD hat nach {timeout} s nicht geantwortet."}
    except Exception as e:
        return {"ok": False, "fehler": f"FreeCAD startet nicht: {e}"}
    for line in out.splitlines():
        if line.startswith("GEO_RESULT:"):
            r = json.loads(line[len("GEO_RESULT:"):])
            r["ok"] = True
            return r
        if line.startswith("GEO_ERROR:"):
            r = json.loads(line[len("GEO_ERROR:"):])
            r["ok"] = False
            return r
    return {"ok": False, "fehler": "FreeCAD lieferte kein Ergebnis.", "trace": out.strip().splitlines()[-6:]}
