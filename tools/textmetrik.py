"""Deterministische Textkennzahlen (ohne Sprachmodell).

Übernommen aus dem Projekt „voxtral" (app.py: ``count_syllables``,
``calculate_quantitative_metrics``): Wort-/Satz-/Zeichenzahl, Type-Token-Ratio,
Wörter je Satz, Haupt- zu Nebensätzen (an Konjunktionen gezählt) und der
Flesch-Index nach Amstad (deutsche Fassung: 180 − ASL − 58,5·ASW).
Silben werden über Vokalgruppen geschätzt — eine Näherung, kein Silbentrenner.
"""
from __future__ import annotations

import re

_SUB = r",\s*(dass|weil|obwohl|da|wenn|falls|damit|nachdem|während|bevor|bis|als)\b"


def silben(wort: str) -> int:
    w = wort.lower()
    vok = "aeiouyäöü"
    n = 1 if w and w[0] in vok else 0
    for i in range(1, len(w)):
        if w[i] in vok and w[i - 1] not in vok:
            n += 1
    if w.endswith("e") and not w.endswith("ee"):
        n -= 1
    return max(n, 1)


def saetze(text: str) -> list:
    return [s.strip() for s in re.split(r"(?<=[.!?]) +", text) if s.strip()]


def kennzahlen(text: str) -> dict:
    if not (text or "").strip():
        return {}
    s = saetze(text)
    w = re.findall(r"\b\w+\b", text, re.UNICODE)
    nw, ns = len(w), max(len(s), 1)
    asl = nw / ns
    asw = sum(silben(x) for x in w) / nw if nw else 0
    return {
        "woerter": nw,
        "saetze": ns,
        "zeichen": len(text),
        "ttr": round(len({x.lower() for x in w}) / nw, 3) if nw else 0,
        "woerter_je_satz": round(asl, 2),
        "nebensaetze": len(re.findall(_SUB, text, re.IGNORECASE)),
        "flesch_de": round(180 - asl - 58.5 * asw, 1),
    }
