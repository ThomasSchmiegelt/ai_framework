/* geo_viewer.js — drehbare STL-Ansicht (WebGL, ohne Fremdbibliothek)
 *
 * GeoViewer.mount(host, stlUrl, opts) → lädt binäres oder ASCII-STL, zentriert
 * und skaliert es, zeichnet mit Tiefenpuffer + Lambert-Licht.
 * Bedienung: ziehen = drehen, Shift+ziehen / rechte Taste = verschieben,
 * Mausrad = zoomen, Doppelklick = zurücksetzen. Touch: ein Finger dreht.
 * Große Netze (> MAX_TRI) werden für die Anzeige ausgedünnt.
 */
const GeoViewer = (function () {
  'use strict';
  const MAX_TRI = 1500000;

  function parseSTL(buf) {
    const dv = new DataView(buf);
    const n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
    const binary = buf.byteLength === 84 + n * 50;
    let pos, nor;
    if (binary) {
      const step = Math.max(1, Math.ceil(n / MAX_TRI));
      const m = Math.floor(n / step);
      pos = new Float32Array(m * 9); nor = new Float32Array(m * 9);
      for (let t = 0, k = 0; t < m; t++) {
        const o = 84 + t * step * 50;
        const v = [];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) v.push(dv.getFloat32(o + 12 + i * 12 + j * 4, true));
        _put(pos, nor, k, v); k += 9;
      }
    } else {
      const txt = new TextDecoder().decode(new Uint8Array(buf));
      const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
      const all = []; let mm;
      while ((mm = re.exec(txt))) all.push(+mm[1], +mm[2], +mm[3]);
      const m = Math.floor(all.length / 9);
      pos = new Float32Array(m * 9); nor = new Float32Array(m * 9);
      for (let t = 0; t < m; t++) _put(pos, nor, t * 9, all.slice(t * 9, t * 9 + 9));
    }
    return { pos, nor, tris: pos.length / 9 };
  }

  function _put(pos, nor, k, v) {
    const ux = v[3] - v[0], uy = v[4] - v[1], uz = v[5] - v[2];
    const wx = v[6] - v[0], wy = v[7] - v[1], wz = v[8] - v[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (let i = 0; i < 9; i++) pos[k + i] = v[i];
    for (let i = 0; i < 3; i++) { nor[k + i * 3] = nx; nor[k + i * 3 + 1] = ny; nor[k + i * 3 + 2] = nz; }
  }

  const VS = `attribute vec3 p; attribute vec3 n; uniform mat4 mv; uniform mat4 pr;
    varying vec3 vn; void main(){ vn = mat3(mv) * n; gl_Position = pr * mv * vec4(p,1.0); }`;
  const FS = `precision mediump float; varying vec3 vn; uniform vec3 col;
    void main(){ vec3 N = normalize(vn); if(!gl_FrontFacing) N = -N;
      float d = max(dot(N, normalize(vec3(0.4,0.6,1.0))), 0.0);
      float f = max(dot(N, normalize(vec3(-0.6,-0.3,0.5))), 0.0);
      gl_FragColor = vec4(col * (0.28 + 0.62*d + 0.18*f), 1.0); }`;

  function _sh(gl, type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s;
  }

  function _mul(a, b) {
    const r = new Float32Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; r[i * 4 + j] = s;
    }
    return r;
  }
  function _rotX(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]); }
  function _rotZ(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]); }
  function _tr(x, y, z) { return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]); }
  function _sc(s) { return new Float32Array([s,0,0,0, 0,s,0,0, 0,0,s,0, 0,0,0,1]); }
  function _persp(fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2);
    return new Float32Array([t / asp,0,0,0, 0,t,0,0, 0,0,(f + n) / (n - f),-1, 0,0,2 * f * n / (n - f),0]);
  }

  async function mount(host, url, opts) {
    opts = opts || {};
    host.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;width:100%;height:' + (opts.height || 360) + 'px;'
      + 'background:linear-gradient(#2a3340,#151a21);border-radius:8px;overflow:hidden;touch-action:none';
    const cv = document.createElement('canvas');
    cv.style.cssText = 'width:100%;height:100%;display:block;cursor:grab';
    const hint = document.createElement('div');
    hint.style.cssText = 'position:absolute;left:8px;bottom:6px;font-size:11px;color:#c9d3df;opacity:.8;pointer-events:none';
    hint.textContent = 'lädt …';
    wrap.append(cv, hint); host.appendChild(wrap);

    const gl = cv.getContext('webgl', { antialias: true });
    if (!gl) { hint.textContent = 'WebGL nicht verfügbar'; return null; }
    let mesh;
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      mesh = parseSTL(await r.arrayBuffer());
    } catch (e) { hint.textContent = 'STL nicht ladbar: ' + e.message; return null; }
    if (!mesh.tris) { hint.textContent = 'leeres Netz'; return null; }

    // Mitte + Größe
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < mesh.pos.length; i += 3) for (let j = 0; j < 3; j++) {
      const v = mesh.pos[i + j]; if (v < lo[j]) lo[j] = v; if (v > hi[j]) hi[j] = v;
    }
    const c = lo.map((l, j) => (l + hi[j]) / 2);
    const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;

    const pg = gl.createProgram();
    gl.attachShader(pg, _sh(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(pg, _sh(gl, gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(pg); gl.useProgram(pg);
    const bind = (name, data) => {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pg, name); gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    };
    bind('p', mesh.pos); bind('n', mesh.nor);
    const uMv = gl.getUniformLocation(pg, 'mv'), uPr = gl.getUniformLocation(pg, 'pr');
    gl.uniform3fv(gl.getUniformLocation(pg, 'col'), opts.color || [0.62, 0.72, 0.86]);
    gl.enable(gl.DEPTH_TEST);

    const st0 = { rx: -1.05, rz: 0.75, zoom: 1, px: 0, py: 0 };
    const st = Object.assign({}, st0);
    function draw() {
      const w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
      if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      let m = _tr(-c[0], -c[1], -c[2]);
      m = _mul(_sc(2 / size), m);
      m = _mul(_rotZ(st.rz), m);
      m = _mul(_rotX(st.rx), m);
      m = _mul(_tr(st.px, st.py, -3.2 / st.zoom), m);
      gl.uniformMatrix4fv(uMv, false, m);
      gl.uniformMatrix4fv(uPr, false, _persp(0.7, w / Math.max(h, 1), 0.05, 50));
      gl.drawArrays(gl.TRIANGLES, 0, mesh.tris * 3);
    }
    let raf = 0; const req = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };

    let drag = null;
    cv.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 2 };
      cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing';
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (drag.pan) { st.px += dx / cv.clientHeight * 2.2 / st.zoom; st.py -= dy / cv.clientHeight * 2.2 / st.zoom; }
      else { st.rz += dx * 0.01; st.rx += dy * 0.01; }
      req();
    });
    const end = () => { drag = null; cv.style.cursor = 'grab'; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('wheel', (e) => {
      e.preventDefault(); st.zoom = Math.min(20, Math.max(0.2, st.zoom * Math.exp(-e.deltaY * 0.0015))); req();
    }, { passive: false });
    cv.addEventListener('dblclick', () => { Object.assign(st, st0); req(); });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(req).observe(cv);

    hint.textContent = `${mesh.tris.toLocaleString('de-DE')} Dreiecke · ziehen = drehen · Shift = verschieben · Rad = Zoom · Doppelklick = zurück`;
    draw();
    return { redraw: req };
  }

  return { mount, parseSTL };
})();
