/* geometrie.js — Reiter 📐 Geometrie: Text → 3D-Körper (FreeCAD / TextToGeometry / PicoGK)
 * Dieselbe Route wie der Chat-Befehl /geometrie; zusätzlich Code bearbeiten und neu ausführen.
 */
const Geometrie = (function () {
  'use strict';
  const el = (id) => document.getElementById(id);
  let _cfg = null;

  async function refresh() {
    try { _cfg = await (await fetch('/api/geometrie/config')).json(); } catch (_) { _cfg = { backends: [] }; }
    const sel = el('geo-backend'); if (!sel) return;
    const keep = sel.value; sel.innerHTML = '';
    for (const b of _cfg.backends) {
      const o = document.createElement('option'); o.value = b.id;
      o.textContent = b.label + (b.available ? '' : (b.enabled ? ' — ' + (b.hinweis || 'nicht verfügbar') : ' — im Profil aus'));
      o.disabled = !b.available; sel.appendChild(o);
    }
    const first = _cfg.backends.find(b => b.available);
    sel.value = (keep && _cfg.backends.some(b => b.id === keep && b.available)) ? keep : (first ? first.id : '');
    el('geo-status').textContent = first ? '' : 'Kein Geometrie-Weg verfügbar (Profil → Werkzeuge, Installation).';
  }

  async function _run(withCode) {
    const prompt = el('geo-prompt').value.trim();
    const code = withCode ? el('geo-code').value : '';
    const backend = el('geo-backend').value;
    if (!prompt && !code) return;
    const st = el('geo-status'); st.textContent = '⏳ läuft …';
    const resp = await fetch('/api/geometrie/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: prompt || 'Code ausführen', backend, code }),
    });
    if (!resp.ok) { let d = 'HTTP ' + resp.status; try { d = (await resp.json()).detail || d; } catch (_) {} st.textContent = '⚠ ' + d; return; }
    const rd = resp.body.getReader(), dec = new TextDecoder(); let buf = '';
    const handle = (fr) => {
      if (fr.type === 'step') st.textContent = '⏳ ' + fr.text;
      else if (fr.type === 'code') el('geo-code').value = fr.code;
      else if (fr.type === 'error') { st.textContent = '⚠ ' + fr.error; if (fr.code) el('geo-code').value = fr.code; }
      else if (fr.type === 'result') {
        const i = fr.info, bb = i.bbox_mm || [];
        st.textContent = `✓ ${bb.map(v => v == null ? '–' : (+v).toFixed(1)).join(' × ')} mm`
          + (i.volumen_mm3 != null ? ` · V ${(i.volumen_mm3 / 1000).toFixed(2)} cm³` : '')
          + (i.koerper != null ? ` · ${i.koerper} Körper` : '') + (i.runden ? ` · ${i.runden} Korrektur(en)` : '');
        GeoViewer.mount(el('geo-view'), fr.files.stl, { height: 480 });
        el('geo-files').innerHTML = Object.entries(fr.files)
          .map(([k, u]) => `<a href="${u}" download style="margin-right:12px">⬇ ${k.toUpperCase()}</a>`).join('');
      } else if (fr.type === 'done' && fr.tokens && typeof TokenMeter !== 'undefined') TokenMeter.add(fr.tokens, 'Geometrie');
    };
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i).split('\n').find(l => l.startsWith('data: ')); buf = buf.slice(i + 2);
        if (line) { try { handle(JSON.parse(line.slice(6))); } catch (_) {} }
      }
    }
  }

  return { refresh, generate: () => _run(false), runCode: () => _run(true) };
})();
