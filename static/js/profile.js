/* AI_Framework_Thomas — Nutzerprofil (inkl. Modus/Farben + Branding-Assets) */

const Profile = (() => {
  let _data = {};
  const KINDS = ['logo', 'cover', 'header'];
  const MODEL_ROLES = { general: 'model_general', coding: 'model_coding', science: 'model_science', medical: 'model_medical' };

  // Das einer Rolle zugewiesene Modell (leer → Grundmodell aus config.json default_model, Standard granite4.2:3b).
  // Modelle werden ausschließlich im Profil pro Rolle gewählt — es gibt keine
  // Modell-Selektoren mehr in Seitenleiste/Planer/Medizin/Matrix.
  function modelFor(role) {
    const key = MODEL_ROLES[role];
    const m = (key && _data[key]) ? String(_data[key]).trim() : '';
    return m || 'ministral-3:3b';
  }

  // Im Profil gewähltes Bildmodell (local::sd / anbieter::modell) oder leer.
  function imageModel() { return String(_data.image_model || '').trim(); }

  // Modell-Auswahllisten im Profil aus allen installierten Ollama-Modellen UND den
  // konfigurierten externen API-Anbietern befüllen. Remote-Modelle tragen das Präfix
  // "<provider_id>::<model>" und werden mit ihrem Anbieter beschriftet.
  // Filter „Nur kostenlose Modelle" (per localStorage gemerkt). „Frei" = lokale
  // Ollama-Modelle (laufen lokal, kein Verbrauch) ODER Remote-Modelle mit :free-Suffix
  // (z. B. OpenRouter ``…:free``).
  function _freeOnly() {
    try { return localStorage.getItem('profile_free_only') === '1'; } catch (_) { return false; }
  }
  function _isFreeModel(m) { return !m.remote || m.local || /:free$/i.test(m.name || ''); }

  async function _fillModelSelects() {
    let models = [];
    try {
      const resp = await fetch('/api/models');
      const data = await resp.json();
      models = (data.models || []);
    } catch (_) {}
    const shown = _freeOnly() ? models.filter(_isFreeModel) : models;
    const names = models.map(m => m.name);
    const shownNames = shown.map(m => m.name);
    const _label = m => m.remote ? `${m.local ? '🖥' : '☁'} ${m.name.split('::').slice(1).join('::')} (${m.provider || 'API'})` : m.name;
    for (const role of Object.keys(MODEL_ROLES)) {
      const sel = document.getElementById('profile-model-' + role);
      if (!sel) continue;
      const current = _data[MODEL_ROLES[role]] || '';
      sel.innerHTML = '<option value="">— Standard (Grundmodell aus config.json) —</option>';
      for (const m of shown) {
        const opt = document.createElement('option');
        opt.value = m.name; opt.textContent = _label(m);
        sel.appendChild(opt);
      }
      // Zugewiesenes Modell immer wählbar halten – auch wenn es weggefiltert (kostenpflichtig)
      // oder derzeit nicht installiert ist, sonst ginge die Zuweisung beim Speichern verloren.
      if (current && !shownNames.includes(current)) {
        const opt = document.createElement('option');
        opt.value = current;
        opt.textContent = current + (names.includes(current) ? ' (ausgeblendet)' : ' (nicht verfügbar)');
        sel.appendChild(opt);
      }
      sel.value = current;
    }
  }

  // TTS-Auswahl (Sprachausgabe): „Browser (lokal)" + API-TTS-Vorschläge je Anbieter.
  async function _fillTtsSelect() {
    const sel = document.getElementById('profile-tts-model');
    if (!sel) return;
    let cfg = null;
    try { cfg = await (await fetch('/api/tts/config')).json(); } catch (_) {}
    const current = _data.tts_model || '';
    const options = (cfg && cfg.options) || [{ value: '', label: 'Browser (lokal, Web Speech API)' }];
    sel.innerHTML = '';
    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o.value; opt.textContent = o.label;
      sel.appendChild(opt);
    }
    if (current && !options.some(o => o.value === current)) {
      const opt = document.createElement('option');
      opt.value = current; opt.textContent = current;
      sel.appendChild(opt);
    }
    sel.value = current;
  }

  // Bild-Auswahl (Bildgenerierung): „Aus" + „Lokal SD-WebUI" + API-Vorschläge je Anbieter.
  async function _fillImageSelect() {
    const sel = document.getElementById('profile-image-model');
    if (!sel) return;
    let cfg = null;
    try { cfg = await (await fetch('/api/image/config')).json(); } catch (_) {}
    const current = _data.image_model || '';
    const options = (cfg && cfg.options) || [{ value: '', label: 'Aus (keine Bildgenerierung)' }];
    sel.innerHTML = '';
    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o.value; opt.textContent = o.label;
      sel.appendChild(opt);
    }
    if (current && !options.some(o => o.value === current)) {
      const opt = document.createElement('option');
      opt.value = current; opt.textContent = current;
      sel.appendChild(opt);
    }
    sel.value = current;
    const urlEl = document.getElementById('profile-sd-url');
    if (urlEl) urlEl.value = _data.sd_webui_url || '';
    // Lokales Backend gewechselt → passende Port vorschlagen (7860 Z-Image/SD, 7861 Qwen),
    // aber nur wenn die Adresse leer ist oder einer der beiden Standard-Defaultwerte –
    // eine manuell eingetragene Adresse (Rechner-IP) bleibt unverändert.
    const _LOCAL_DEFAULTS = {
      'local::qwen': 'http://127.0.0.1:7861',
      'local::sd':   'http://127.0.0.1:7860',
    };
    if (sel && !sel._boundImageUrl) {
      sel.addEventListener('change', () => {
        const def = _LOCAL_DEFAULTS[sel.value];
        if (!def || !urlEl) return;
        const v = (urlEl.value || '').trim().toLowerCase();
        if (v === '' || v === _LOCAL_DEFAULTS['local::sd'] || v === _LOCAL_DEFAULTS['local::qwen']) {
          urlEl.value = def;
        }
      });
      sel._boundImageUrl = true;
    }
  }

  // Video-Auswahl (Videogenerierung): „Aus" + „Lokal · Wan".
  async function _fillVideoSelect() {
    const sel = document.getElementById('profile-video-model');
    if (!sel) return;
    let cfg = null;
    try { cfg = await (await fetch('/api/video/config')).json(); } catch (_) {}
    const current = _data.video_model || '';
    const options = (cfg && cfg.options) || [{ value: '', label: 'Aus (keine Videogenerierung)' }];
    sel.innerHTML = '';
    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o.value; opt.textContent = o.label;
      sel.appendChild(opt);
    }
    if (current && !options.some(o => o.value === current)) {
      const opt = document.createElement('option');
      opt.value = current; opt.textContent = current;
      sel.appendChild(opt);
    }
    sel.value = current;
    const urlEl = document.getElementById('profile-video-url');
    if (urlEl) urlEl.value = _data.video_server_url || '';
    const autoEl = document.getElementById('profile-video-autostart');
    if (autoEl) autoEl.checked = _data.video_autostart !== false;
    // Zeitlimit (Sekunden im Profil; UI in Minuten). 0/leer = aus (kein Limit).
    const toOn = document.getElementById('profile-video-timeout-on');
    const toEl = document.getElementById('profile-video-timeout');
    const secs = parseInt(_data.video_timeout, 10) || 0;
    if (toOn && toEl) {
      toOn.checked = secs > 0;
      if (secs > 0) toEl.value = Math.max(1, Math.round(secs / 60));
      toEl.disabled = !toOn.checked;
      toOn.onchange = () => { toEl.disabled = !toOn.checked; };
    }
  }

  // Installations-Schalter aus config.json (via /api/profile nur zur Anzeige
  // mitgeliefert). Read-only: ein PUT auf /api/profile ignoriert sie, weil sie
  // zur Installation gehören und nicht ins Nutzerprofil.
  const _PI_TEXT = {
    off:   '\u2014 aus (ein externer Agent kommt nicht an das Framework)',
    read:  '\u2713 nur lesen und rechnen',
    write: '\u2713 lesen, anlegen und ändern',
  };

  function _fillInstallFlags() {
    const set = (id, txt, gut) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = txt;
      el.style.color = gut ? 'var(--text)' : 'var(--text-muted)';
    };
    const img = _data.enable_image_generation !== false;
    const vid = _data.enable_video_generation !== false;
    const pi = String(_data.pi_agent_access || 'off');
    set('flag-image', img ? '\u2713 aktiv' : '\u2014 beim Installieren abgewählt', img);
    set('flag-video', vid ? '\u2713 aktiv' : '\u2014 beim Installieren abgewählt', vid);
    set('flag-pi', _PI_TEXT[pi] || _PI_TEXT.off, pi !== 'off');
  }

  // Welche Tabs ueberhaupt ausblendbar sind, steht AUSSCHLIESSLICH in den
  // data-tabs-Attributen der Checkboxen in index.html (#profile-tab-vis).
  // Vorher gab es hier eine zweite, kuerzere Liste — „Varianten" und „To-Do"
  // liessen sich dadurch abhaken, wurden aber nie ausgeblendet. Eine neue
  // Checkbox im HTML wirkt jetzt sofort, ohne hier nachgepflegt zu werden.
  // NIE ausblendbar: chat (Kernflaeche) und canvas (Ziel der Praesentations-
  // Uebergabe — switchTab() verweigert ausgeblendete Tabs, der Aufruf liefe
  // sonst still ins Leere).
  const NIE_AUSBLENDBAR = ['chat', 'canvas'];

  function optionalTabKeys() {
    const keys = new Set();
    document.querySelectorAll('#profile-tab-vis input[data-tabs]').forEach(cb => {
      (cb.dataset.tabs || '').split(',').map(t => t.trim()).filter(Boolean)
        .forEach(t => { if (!NIE_AUSBLENDBAR.includes(t)) keys.add(t); });
    });
    return keys;
  }

  function applyTabVisibility(hiddenTabs) {
    hiddenTabs = hiddenTabs || [];
    for (const tab of optionalTabKeys()) {
      const btn = document.querySelector(`.tab-btn[data-tab="${tab}"]`);
      if (btn) btn.style.display = hiddenTabs.includes(tab) ? 'none' : '';
    }
  }

  function applyMode(mode) {
    const m = ['maschinenbau', 'ki', 'soziales', 'marketing', 'finanz', 'geschaeftsfuehrung', 'modern_blau', 'custom'].includes(mode) ? mode : 'maschinenbau';
    document.documentElement.dataset.mode = m;
    // Modus-abhängige Branding-Vorlagen (Modern Blau) neu laden …
    if (typeof CanvasRenderer !== 'undefined' && CanvasRenderer.reloadBranding) {
      try { CanvasRenderer.reloadBranding(); } catch (_) {}
    }
    // … und offene Präsentation sofort im neuen Farbschema neu zeichnen
    if (typeof CanvasRenderer !== 'undefined' && CanvasRenderer.rerender) {
      try { CanvasRenderer.rerender(); } catch (_) {}
    }
  }

  // Persona »Hartman« = Ausbildungs-/Lokal-Riegel: Websuche im Chat gesperrt
  // (das Backend ignoriert web_search ohnehin; hier für sichtbares Feedback). Der
  // Geheim-Button bleibt dabei unverändert.
  function isHartman() { return String(_data.tone || '').toLowerCase() === 'hartman'; }
  // Standard-Branding (wird bei Nicht-Hartman wiederhergestellt)
  const _BRAND_DEFAULT = { wordmark: 'LOCAL AI', title: '🤖 LOCAL AI' };
  const _BRAND_HARTMAN = { wordmark: '🎖 DRILL SERGEANT', title: '🎖 DRILL SERGEANT' };
  function _applyPersonaLock() {
    const lock = isHartman();
    const b = lock ? _BRAND_HARTMAN : _BRAND_DEFAULT;
    // Wortmarke (Seitenleiste), Willkommens-Überschrift und Fenstertitel anpassen
    const wm = document.getElementById('sidebar-wordmark');
    if (wm) wm.textContent = b.wordmark;
    const wt = document.getElementById('welcome-title');
    if (wt) wt.textContent = b.title;
    document.title = b.title;
    // Websuche im Chat sperren (das Backend ignoriert web_search ohnehin)
    const stb = document.getElementById('btn-search-toggle');
    if (stb) {
      if (lock) {
        stb.classList.remove('active');
        stb.classList.add('tool-disabled');
        stb.title = 'Ausbildungsmodus (Gunnery Sergeant Hartman): Websuche gesperrt – alles rein lokal';
      } else {
        stb.classList.remove('tool-disabled');
        stb.title = 'Websuche aktivieren/deaktivieren';
      }
    }
    // Geheim-/Lokal-Modus-Badge nachziehen (Hartman erzwingt „an")
    if (typeof window.__reflectSecret === 'function') window.__reflectSecret();
    // Assistent-Modus (nur Chat-Tab) nachziehen
    if (typeof window.__reflectAssistant === 'function') window.__reflectAssistant();
  }

  async function load() {
    try {
      const resp = await fetch('/api/profile');
      _data = await resp.json();
    } catch (e) {
      _data = {};
    }
    applyMode(_data.mode);
    _applyPersonaLock();
    applyTabVisibility(_data.hidden_tabs || []);
    // Installer-Flag: API-Anbieter-Abschnitt nur zeigen, wenn aktiviert (Default: an)
    const provSec = document.getElementById('provider-section');
    if (provSec) provSec.style.display = (_data.enable_api === false) ? 'none' : '';
    // Installer-Flag: Python-Ausführung im Code-Tab. Option ausblenden, wenn aus.
    window.AllowPythonExec = (_data.allow_python_exec !== false);
    const pyOpt = document.querySelector('#ide-lang option[value="py"]');
    if (pyOpt) pyOpt.style.display = window.AllowPythonExec ? '' : 'none';
    if (!window.AllowPythonExec && typeof CodeIDE !== 'undefined' && CodeIDE.disablePython) CodeIDE.disablePython();
    if (typeof I18n !== 'undefined' && _data.lang) I18n.setLang(_data.lang);
    // Versionsnummer anzeigen (Profil-Modal + Seitenleiste)
    if (_data.app_version) {
      const pv = document.getElementById('profile-version');
      if (pv) pv.textContent = 'v' + _data.app_version;
      const sv = document.getElementById('sidebar-version');
      if (sv) sv.textContent = ' · v' + _data.app_version;
    }
    return _data;
  }

  function get() { return _data; }

  function _refreshPreviews() {
    for (const kind of KINDS) {
      const img = document.getElementById('prev-' + kind);
      if (!img) continue;
      // Cache-Bust, damit nach Upload das neue Bild erscheint
      fetch(`/api/profile/asset/${kind}?t=${Date.now()}`).then(r => {
        if (r.ok) { img.src = `/api/profile/asset/${kind}?t=${Date.now()}`; img.style.display = 'block'; }
        else { img.removeAttribute('src'); img.style.display = 'none'; }
      }).catch(() => { img.style.display = 'none'; });
    }
  }

  function openModal() {
    document.getElementById('profile-first-name').value  = _data.first_name  || '';
    document.getElementById('profile-last-name').value   = _data.last_name   || '';
    document.getElementById('profile-company').value     = _data.company     || '';
    document.getElementById('profile-department').value  = _data.department  || '';
    document.getElementById('profile-position').value    = _data.position    || '';
    document.getElementById('profile-email').value       = _data.email       || '';
    document.getElementById('profile-phone').value       = _data.phone       || '';
    document.getElementById('profile-default-project').value = _data.default_project || '';
    const langEl = document.getElementById('profile-lang');
    if (langEl) langEl.value = (_data.lang === 'en') ? 'en' : 'de';
    document.getElementById('profile-mode').value = _data.mode || 'maschinenbau';
    document.getElementById('profile-custom-mode-name').value     = _data.custom_mode_name     || '';
    document.getElementById('profile-custom-mode-prompt').value    = _data.custom_mode_prompt    || '';
    document.getElementById('profile-custom-mode-keywords').value  = _data.custom_mode_keywords  || '';
    _toggleCustomMode(_data.mode || 'maschinenbau');
    document.getElementById('profile-mode-prompt').checked = _data.mode_prompt !== false;
    document.getElementById('profile-pure-llm').checked = !!_data.pure_llm;
    document.getElementById('profile-tone').value = _data.tone || '';
    document.getElementById('profile-auto-compress').checked = !!_data.auto_compress;
    document.getElementById('profile-compress-overflow').value = _data.compress_overflow_chars || 12000;
    document.getElementById('profile-compress-idle').value = _data.compress_idle_min || 10;
    const ctxEl = document.getElementById('profile-num-ctx');
    if (ctxEl) ctxEl.value = String(_data.chat_num_ctx || 8192);
    const pInEl = document.getElementById('profile-price-in');
    if (pInEl) pInEl.value = _data.price_per_1k_in != null ? _data.price_per_1k_in : '';
    const pOutEl = document.getElementById('profile-price-out');
    if (pOutEl) pOutEl.value = _data.price_per_1k_out != null ? _data.price_per_1k_out : '';
    const curEl = document.getElementById('profile-currency');
    if (curEl) curEl.value = _data.currency || '€';
    const replayEl = document.getElementById('profile-replay-intro');
    if (replayEl) replayEl.checked = !!_data.replay_intro;
    const mathRouteEl = document.getElementById('profile-math-autoroute');
    if (mathRouteEl) mathRouteEl.checked = _data.math_autoroute !== false;  // Standard: an
    const researchLocalEl = document.getElementById('profile-research-local');
    if (researchLocalEl) researchLocalEl.checked = !!_data.research_local_only;  // Standard: aus
    const chatAgentEl = document.getElementById('profile-chat-agent');
    if (chatAgentEl) chatAgentEl.checked = !!_data.chat_code_interpreter;  // Standard: aus
    const deepResEl = document.getElementById('profile-deep-research');
    if (deepResEl) deepResEl.checked = _data.deep_research_offer !== false;  // Standard: an
    const cmpOfferEl = document.getElementById('profile-compare-offer');
    if (cmpOfferEl) cmpOfferEl.checked = _data.excel_compare_offer !== false;  // Standard: an
    const detOfferEl = document.getElementById('profile-detect-offer');
    if (detOfferEl) detOfferEl.checked = _data.image_detect_offer !== false;  // Standard: an
    // Optionale Werkzeuge: fehlender Schlüssel = an
    const _wz = (_data.werkzeuge && typeof _data.werkzeuge === 'object') ? _data.werkzeuge : {};
    document.querySelectorAll('#profile-werkzeuge input[data-werkzeug]').forEach(cb => {
      cb.checked = _wz[cb.dataset.werkzeug] !== false;
    });
    const assistEl = document.getElementById('profile-assistant-mode');
    if (assistEl) assistEl.checked = !!_data.assistant_mode;  // Standard: aus
    const confApiEl = document.getElementById('profile-confidential-api');
    if (confApiEl) confApiEl.checked = !!_data.confidential_allow_api;  // Standard: aus
    const localOnlyEl = document.getElementById('profile-local-only');
    if (localOnlyEl) localOnlyEl.checked = !!_data.local_only_mode;  // Standard: aus
    _fillModelSelects();
    _fillTtsSelect();
    _fillImageSelect();
    _fillVideoSelect();
    _loadProviders();
    _refreshPreviews();
    // Installations-Schalter anzeigen (read-only, Quelle ist config.json). Ohne
    // diese Anzeige wüsste der Nutzer nicht, dass es die Pi-Anbindung gibt bzw.
    // warum Bild/Video fehlen.
    _fillInstallFlags();
    // Tab-Sichtbarkeit: ein Häkchen kann mehrere Tabs steuern (data-tabs="ide,mathe").
    // Angehakt = alle zugehörigen Tabs sichtbar (keiner ausgeblendet).
    const hiddenTabs = _data.hidden_tabs || [];
    document.querySelectorAll('#profile-tab-vis input[type="checkbox"]').forEach(cb => {
      const tabs = (cb.dataset.tabs || '').split(',').filter(Boolean);
      cb.checked = tabs.every(t => !hiddenTabs.includes(t));
    });
    document.getElementById('profile-modal-overlay').classList.add('active');
  }

  function closeModal() {
    document.getElementById('profile-modal-overlay').classList.remove('active');
  }

  // Konfigurationsblock des eigenen (violetten) Modus nur bei dessen Auswahl zeigen
  function _toggleCustomMode(mode) {
    const box = document.getElementById('custom-mode-config');
    if (box) box.style.display = (mode === 'custom') ? '' : 'none';
  }

  async function _uploadAsset(kind, file) {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const r = await fetch(`/api/profile/asset/${kind}`, { method: 'POST', body: fd });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      showToast(`✓ ${kind} hochgeladen`);
      _refreshPreviews();
      _propagateBranding();
    } catch (e) {
      showToast('Upload fehlgeschlagen: ' + e.message);
    }
  }

  async function _deleteAsset(kind) {
    try {
      await fetch(`/api/profile/asset/${kind}`, { method: 'DELETE' });
      showToast(`${kind} entfernt`);
      _refreshPreviews();
      _propagateBranding();
    } catch (e) { showToast('Fehler: ' + e.message); }
  }

  // Logo in der Sidebar + Folien-Branding aktualisieren
  function _propagateBranding() {
    const logo = document.getElementById('sidebar-logo');
    if (logo) { logo.src = `/api/profile/asset/logo?t=${Date.now()}`; logo.style.display = ''; }
    if (typeof CanvasRenderer !== 'undefined' && CanvasRenderer.reloadBranding) {
      CanvasRenderer.reloadBranding();
    }
  }

  async function save() {
    const mode = document.getElementById('profile-mode').value;
    const lang = document.getElementById('profile-lang').value === 'en' ? 'en' : 'de';
    const payload = {
      lang:            lang,
      first_name:      document.getElementById('profile-first-name').value.trim(),
      last_name:       document.getElementById('profile-last-name').value.trim(),
      company:         document.getElementById('profile-company').value.trim(),
      department:      document.getElementById('profile-department').value.trim(),
      position:        document.getElementById('profile-position').value.trim(),
      email:           document.getElementById('profile-email').value.trim(),
      phone:           document.getElementById('profile-phone').value.trim(),
      default_project: document.getElementById('profile-default-project').value.trim(),
      mode:            mode,
      custom_mode_name:     document.getElementById('profile-custom-mode-name').value.trim(),
      custom_mode_prompt:   document.getElementById('profile-custom-mode-prompt').value.trim(),
      custom_mode_keywords: document.getElementById('profile-custom-mode-keywords').value.trim(),
      mode_prompt:     document.getElementById('profile-mode-prompt').checked,
      pure_llm:        document.getElementById('profile-pure-llm').checked,
      tone:            document.getElementById('profile-tone').value,
      auto_compress:           document.getElementById('profile-auto-compress').checked,
      compress_overflow_chars: parseInt(document.getElementById('profile-compress-overflow').value, 10) || 12000,
      compress_idle_min:       parseInt(document.getElementById('profile-compress-idle').value, 10) || 10,
      chat_num_ctx:            parseInt(document.getElementById('profile-num-ctx')?.value, 10) || 8192,
      price_per_1k_in:         parseFloat(document.getElementById('profile-price-in')?.value) || 0,
      price_per_1k_out:        parseFloat(document.getElementById('profile-price-out')?.value) || 0,
      currency:                (document.getElementById('profile-currency')?.value || '€').trim() || '€',
      math_autoroute: document.getElementById('profile-math-autoroute')?.checked !== false,
      research_local_only: !!document.getElementById('profile-research-local')?.checked,
      chat_code_interpreter: !!document.getElementById('profile-chat-agent')?.checked,
      deep_research_offer: document.getElementById('profile-deep-research')?.checked !== false,
      excel_compare_offer: document.getElementById('profile-compare-offer')?.checked !== false,
      image_detect_offer: document.getElementById('profile-detect-offer')?.checked !== false,
      werkzeuge: Object.fromEntries(Array.from(document.querySelectorAll('#profile-werkzeuge input[data-werkzeug]'))
        .map(cb => [cb.dataset.werkzeug, cb.checked])),
      assistant_mode: !!document.getElementById('profile-assistant-mode')?.checked,
      confidential_allow_api: !!document.getElementById('profile-confidential-api')?.checked,
      local_only_mode: !!document.getElementById('profile-local-only')?.checked,
      model_general:  document.getElementById('profile-model-general')?.value || '',
      model_coding:   document.getElementById('profile-model-coding')?.value || '',
      model_science:  document.getElementById('profile-model-science')?.value || '',
      model_medical:  document.getElementById('profile-model-medical')?.value || '',
      tts_model:      document.getElementById('profile-tts-model')?.value || '',
      image_model:    document.getElementById('profile-image-model')?.value || '',
      sd_webui_url:   document.getElementById('profile-sd-url')?.value.trim() || '',
      video_model:      document.getElementById('profile-video-model')?.value || '',
      video_server_url: document.getElementById('profile-video-url')?.value.trim() || '',
      video_autostart:  document.getElementById('profile-video-autostart')?.checked !== false,
      video_timeout:    (document.getElementById('profile-video-timeout-on')?.checked)
        ? Math.max(60, (parseInt(document.getElementById('profile-video-timeout')?.value, 10) || 30) * 60)
        : 0,
      hidden_tabs: [...new Set(
        Array.from(document.querySelectorAll('#profile-tab-vis input[type="checkbox"]'))
          .filter(cb => !cb.checked)
          .flatMap(cb => (cb.dataset.tabs || '').split(',').filter(Boolean))
      )],
      // Profil gespeichert ⇒ als eingerichtet markieren; Einleitung nur auf Wunsch erneut
      onboarding_done: true,
      replay_intro: !!document.getElementById('profile-replay-intro')?.checked,
    };
    try {
      const resp = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      _data = await resp.json();
      applyMode(_data.mode);
      _applyPersonaLock();
      applyTabVisibility(_data.hidden_tabs || []);
      if (typeof I18n !== 'undefined') I18n.setLang(_data.lang || 'de');
      showToast(typeof I18n !== 'undefined' ? I18n.t('Profil gespeichert') : 'Profil gespeichert');
      closeModal();
    } catch (e) {
      showToast('Fehler beim Speichern');
    }
  }

  // ── Externe KI-Anbieter (API) ──────────────────────────────────────────────
  async function _loadProviders() {
    const list = document.getElementById('provider-list');
    if (!list) return;
    let items = [];
    try { items = await (await fetch('/api/providers')).json(); } catch (_) {}
    list.innerHTML = '';
    if (!items.length) {
      list.innerHTML = '<span class="planner-muted" style="font-size:11.5px">Noch kein Anbieter konfiguriert.</span>';
      return;
    }
    for (const p of items) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12.5px;background:var(--bg-input);border:1px solid var(--border);border-radius:8px;padding:6px 10px';
      row.innerHTML = `<strong>${p.name}</strong> <span class="planner-muted">${p.base_url}</span> `
        + `<span class="planner-muted">· ${p.models ? p.models.length : 0} Modelle · `
        + `${p.local ? '🖥 lokal' : (p.has_key ? '🔑 Key gesetzt' : '⚠ kein Key')}</span>`;
      const del = document.createElement('button');
      del.className = 'export-btn'; del.textContent = '✕';
      del.style.cssText = 'margin-left:auto;font-size:11px';
      del.addEventListener('click', () => _deleteProvider(p.id));
      row.appendChild(del);
      list.appendChild(row);
    }
  }

  async function _addProvider() {
    const name = document.getElementById('provider-name').value.trim();
    const base_url = document.getElementById('provider-url').value.trim();
    const api_key = document.getElementById('provider-key').value.trim();
    const local = !!document.getElementById('provider-local')?.checked;
    const msg = document.getElementById('provider-msg');
    if (!name || !base_url) { msg.textContent = 'Name und Base-URL erforderlich.'; return; }
    msg.textContent = 'Anbieter wird geprüft und gespeichert …';
    try {
      const resp = await fetch('/api/providers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, base_url, api_key, local }),
      });
      if (!resp.ok) throw new Error((await resp.json()).detail || resp.statusText);
      const p = await resp.json();
      msg.textContent = `✓ „${p.name}" gespeichert (${(p.models || []).length} Modelle).`;
      document.getElementById('provider-name').value = '';
      document.getElementById('provider-url').value = '';
      document.getElementById('provider-key').value = '';
      if (document.getElementById('provider-local')) document.getElementById('provider-local').checked = false;
      await _loadProviders();
      await _fillModelSelects();   // neue Remote-Modelle in den Rollen-Listen anzeigen
      await _fillTtsSelect();      // neuer Anbieter → TTS-Vorschläge aktualisieren
      await _fillImageSelect();    // neuer Anbieter → Bild-Vorschläge aktualisieren
      await _fillVideoSelect();
    } catch (e) {
      msg.textContent = 'Fehler: ' + e.message;
    }
  }

  async function _deleteProvider(pid) {
    if (!confirm('Anbieter entfernen?')) return;
    try {
      await fetch('/api/providers/' + encodeURIComponent(pid), { method: 'DELETE' });
      await _loadProviders();
      await _fillModelSelects();
      await _fillTtsSelect();
      await _fillImageSelect();
      await _fillVideoSelect();
    } catch (_) {}
  }

  function init() {
    document.getElementById('btn-profile').addEventListener('click', openModal);
    document.getElementById('btn-profile-close').addEventListener('click', closeModal);
    document.getElementById('btn-profile-save').addEventListener('click', save);
    document.getElementById('btn-provider-add')?.addEventListener('click', _addProvider);
    // Filter „Nur kostenlose Modelle": Zustand aus localStorage übernehmen, bei Änderung
    // merken und die Rollen-Listen neu befüllen.
    const freeChk = document.getElementById('profile-free-only');
    if (freeChk) {
      freeChk.checked = _freeOnly();
      freeChk.addEventListener('change', () => {
        try { localStorage.setItem('profile_free_only', freeChk.checked ? '1' : '0'); } catch (_) {}
        _fillModelSelects();
      });
    }
    document.getElementById('profile-modal-overlay').addEventListener('click', e => {
      if (e.target === document.getElementById('profile-modal-overlay')) closeModal();
    });
    // Live-Vorschau des Modus beim Umschalten
    document.getElementById('profile-mode')?.addEventListener('change', e => {
      applyMode(e.target.value);
      _toggleCustomMode(e.target.value);
    });
    // Live-Umschaltung der Oberflächensprache
    document.getElementById('profile-lang')?.addEventListener('change', e => {
      if (typeof I18n !== 'undefined') I18n.setLang(e.target.value);
    });
    // Persona-Stimme testen (Sprachausgabe)
    document.getElementById('profile-tone-test')?.addEventListener('click', () => {
      const tone = document.getElementById('profile-tone')?.value || '';
      if (typeof TTS === 'undefined' || !TTS.available()) {
        if (typeof showToast === 'function') showToast('Sprachausgabe wird von diesem Browser nicht unterstützt.');
        return;
      }
      const samples = {
        '':        'Hallo, so klingt die neutrale Standardstimme.',
        roboter:   'Ich bin der Roboter. Meine Stimme ist rein synthetisch und sachlich.',
        professor: 'Guten Tag, hier spricht der Herr Professor. Lassen Sie es mich erklären.',
        doktor:    'Guten Tag, hier ist Frau Doktor. Ich fasse das für Sie zusammen.',
        felix:     'Hey, hier ist Felix! Ich sag dir schnell, wie es läuft.',
        sandra:    'Hi, ich bin Sandra! Ich erklär dir das gern ganz genau.',
      };
      TTS.speak(samples[tone] || samples[''], tone);
    });
    // Asset-Uploads
    for (const kind of KINDS) {
      document.getElementById('file-' + kind)?.addEventListener('change', e => {
        if (e.target.files[0]) _uploadAsset(kind, e.target.files[0]);
        e.target.value = '';
      });
    }
    document.querySelectorAll('.profile-asset-del').forEach(btn => {
      btn.addEventListener('click', () => _deleteAsset(btn.dataset.kind));
    });
    load();
  }

  return { init, load, get, openModal, closeModal, applyMode, modelFor, imageModel, isHartman, applyTabVisibility };
})();
