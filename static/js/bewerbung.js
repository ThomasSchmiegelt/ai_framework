/* bewerbung.js — Reiter 💼 Bewerbung
 *
 * Bettet die eigenständige Bewerbungs-Werkstatt (eigener lokaler Server,
 * eigene Oberfläche) per iframe ein. Beim ersten Öffnen wird sie über
 * POST /api/bewerbung/start gestartet.
 */
const Bewerbung = (function () {
  'use strict';
  const el = (id) => document.getElementById(id);
  let _url = '';

  async function refresh() {
    const st = el('bw-status');
    let cfg;
    try { cfg = await (await fetch('/api/bewerbung/config')).json(); }
    catch (e) { if (st) st.textContent = 'Konfiguration nicht abrufbar.'; return; }
    if (cfg.enabled === false) { if (st) st.textContent = 'Im Profil abgeschaltet (Profil → Werkzeuge).'; return; }
    if (!cfg.installed) { if (st) st.textContent = '⚠ ' + cfg.hinweis; return; }
    if (st) st.textContent = cfg.running ? 'läuft' : 'wird gestartet …';
    if (!cfg.latexmk && el('bw-hinweis')) el('bw-hinweis').textContent = 'Hinweis: latexmk fehlt – PDFs bauen geht erst mit TeX.';
    try {
      const r = await fetch('/api/bewerbung/start', { method: 'POST' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || r.status);
      _url = j.url;
      const f = el('bw-frame');
      if (f && f.dataset.src !== _url) { f.src = _url; f.dataset.src = _url; }
      const a = el('bw-open');
      if (a) a.href = _url;
      if (st) st.textContent = 'läuft · Daten: ' + cfg.daten;
    } catch (e) {
      if (st) st.textContent = '⚠ Start fehlgeschlagen: ' + (e.message || e);
    }
  }

  function reload() { const f = el('bw-frame'); if (f && _url) f.src = _url; }

  return { refresh, reload };
})();
