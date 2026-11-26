'use strict';
/*
 * Vault Galaxy – shows your vault as a rotating galaxy.
 * Center note in the middle, notes on tilted orbits, star dust in spiral arms.
 * Copyright (c) 2026 Simon Gufler – MIT License
 */
const { Plugin, ItemView, PluginSettingTab, Setting, moment } = require('obsidian');

const VIEW_TYPE = 'vault-galaxy-view';
const TAU = Math.PI * 2;

const DEFAULT_SETTINGS = {
  centerNote: '',      // empty = most linked note
  particles: 9000,
  speed: 1,
  labels: 'hubs',      // 'hubs' | 'all' | 'hover'
  showOrphans: true,
};

// ---------- Translations (English + German) ----------
const STRINGS = {
  en: {
    title: 'Galaxy', open: 'Open galaxy view', stats: (n, e) => `${n} notes · ${e} links`,
    help1: 'Drag: rotate & tilt · Scroll: zoom', help2: 'Click a star: open note · Double-click: reset',
    sCenter: 'Center note', sCenterDesc: 'Path or name of the note shown as the sun. Leave empty to use the most linked note.',
    sParticles: 'Star dust', sParticlesDesc: 'Number of dust particles. Lower it if the view feels slow.',
    sSpeed: 'Rotation speed', sSpeedDesc: '0 stops the rotation.',
    sLabels: 'Labels', sLabelsDesc: 'Which note names are shown without hovering.',
    lHubs: 'Center and main notes', lAll: 'All notes', lHover: 'Only on hover',
    sOrphans: 'Show unlinked notes', sOrphansDesc: 'Notes without links orbit on the outermost ring.',
  },
  de: {
    title: 'Galaxie', open: 'Galaxie öffnen', stats: (n, e) => `${n} Notizen · ${e} Verbindungen`,
    help1: 'Ziehen: drehen & kippen · Mausrad: zoomen', help2: 'Klick auf Stern: Notiz öffnen · Doppelklick: zurücksetzen',
    sCenter: 'Zentrum', sCenterDesc: 'Pfad oder Name der Notiz, die als Sonne erscheint. Leer lassen für die Notiz mit den meisten Links.',
    sParticles: 'Sternenstaub', sParticlesDesc: 'Anzahl der Staubpartikel. Verringern, falls die Ansicht ruckelt.',
    sSpeed: 'Drehgeschwindigkeit', sSpeedDesc: '0 stoppt die Drehung.',
    sLabels: 'Beschriftungen', sLabelsDesc: 'Welche Notiznamen ohne Mauszeiger angezeigt werden.',
    lHubs: 'Zentrum und Hauptnotizen', lAll: 'Alle Notizen', lHover: 'Nur beim Überfahren',
    sOrphans: 'Unverknüpfte Notizen zeigen', sOrphansDesc: 'Notizen ohne Links kreisen auf der äußersten Bahn.',
  },
};
function t(key, ...args) {
  const lang = (moment && moment.locale ? moment.locale() : 'en').startsWith('de') ? 'de' : 'en';
  const v = STRINGS[lang][key] ?? STRINGS.en[key];
  return typeof v === 'function' ? v(...args) : v;
}

// ---------- Helpers ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ---------- Layout ----------
function buildLayout(allFiles, links, opts) {
  const adj = new Map(allFiles.map(f => [f.path, new Set()]));
  for (const src in links) {
    if (!adj.has(src)) continue;
    for (const dst in links[src]) {
      if (!adj.has(dst) || dst === src) continue;
      adj.get(src).add(dst); adj.get(dst).add(src);
    }
  }
  const files = opts.showOrphans ? allFiles : allFiles.filter(f => adj.get(f.path).size > 0);
  const want = (opts.centerNote || '').trim().replace(/\.md$/, '');
  let center = want ? files.find(f => f.path.replace(/\.md$/, '') === want || f.basename === want) : null;
  if (!center) center = files.slice().sort((a, b) => adj.get(b.path).size - adj.get(a.path).size)[0];
  if (!center) return { nodes: [], edges: [], neighbors: [], rings: 1 };

  // distance from center (BFS) and parent for each note
  const dist = new Map([[center.path, 0]]), parent = new Map(), queue = [center.path];
  while (queue.length) {
    const p = queue.shift();
    const nb = [...adj.get(p)].sort((a, b) => adj.get(b).size - adj.get(a).size);
    for (const q of nb) if (!dist.has(q)) { dist.set(q, dist.get(p) + 1); parent.set(q, p); queue.push(q); }
  }
  let maxD = 0; dist.forEach(d => { if (d > maxD) maxD = d; });
  const children = new Map(files.map(f => [f.path, []]));
  parent.forEach((p, c) => { if (children.has(p)) children.get(p).push(c); });

  // angular sectors by subtree size, so related notes stay together
  const size = new Map();
  const calc = p => { let s = 1; for (const c of children.get(p) || []) s += calc(c); size.set(p, s); return s; };
  calc(center.path);
  const angle = new Map();
  const assign = (p, a0, a1) => {
    angle.set(p, (a0 + a1) / 2);
    const kids = (children.get(p) || []).sort((a, b) => size.get(b) - size.get(a));
    const ordered = []; kids.forEach((k, i) => (i % 2 ? ordered.push(k) : ordered.unshift(k)));
    const total = ordered.reduce((s, k) => s + size.get(k), 0) || 1;
    let a = a0;
    for (const k of ordered) { const w = (a1 - a0) * size.get(k) / total; assign(k, a, a + w); a += w; }
  };
  assign(center.path, 0, TAU);

  const nodes = files.map(f => {
    const r = rng(hash(f.path));
    return {
      file: f, name: f.basename,
      ring: dist.has(f.path) ? dist.get(f.path) : maxD + 1,
      angle: angle.has(f.path) ? angle.get(f.path) : r() * TAU,
      jitter: (r() - 0.5) * 0.18,
      degree: adj.get(f.path).size, isCenter: f === center,
      hub: dist.get(f.path) === 1,
      sx: 0, sy: 0, sr: 0, depth: 0, orbit: 0,
    };
  });

  // several orbits per link level; stars alternate between them
  let orbit = 0;
  const byRing = new Map();
  nodes.filter(n => !n.isCenter).forEach(n => { if (!byRing.has(n.ring)) byRing.set(n.ring, []); byRing.get(n.ring).push(n); });
  [...byRing.keys()].sort((a, b) => a - b).forEach(k => {
    const list = byRing.get(k).sort((a, b) => a.angle - b.angle);
    const m = Math.max(1, Math.ceil(list.length / (8 + 4 * k)));
    list.forEach((n, i) => { n.orbit = orbit + 1 + (i % m); });
    orbit += m;
  });
  // spread stars evenly on each orbit, keeping the order by area
  const perOrbit = new Map();
  nodes.forEach(n => { if (!n.isCenter) { if (!perOrbit.has(n.orbit)) perOrbit.set(n.orbit, []); perOrbit.get(n.orbit).push(n); } });
  perOrbit.forEach((list, o) => {
    list.sort((a, b) => a.angle - b.angle);
    list.forEach((n, i) => { n.angle = o * 0.7 + (i + 0.5) / list.length * TAU + n.jitter * 0.6 / list.length; });
  });

  const idx = new Map(nodes.map((n, i) => [n.file.path, i]));
  const edges = [];
  adj.forEach((set, a) => set.forEach(b => { if (a < b && idx.has(a) && idx.has(b)) edges.push([idx.get(a), idx.get(b)]); }));
  const neighbors = nodes.map(() => []);
  edges.forEach(([a, b]) => { neighbors[a].push(b); neighbors[b].push(a); });
  return { nodes, edges, neighbors, rings: orbit + 3 };
}

// ---------- View ----------
class GalaxyView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; this.raf = 0; }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t('title'); }
  getIcon() { return 'orbit'; }

  async onOpen() {
    const el = this.contentEl;
    el.empty(); el.addClass('vault-galaxy-view');
    this.canvas = el.createEl('canvas');
    this.ctx = this.canvas.getContext('2d');
    const hud = el.createDiv({ cls: 'vault-galaxy-hud' });
    hud.createEl('b', { text: t('title').toUpperCase() });
    this.statsEl = hud.createSpan();
    const help = el.createDiv({ cls: 'vault-galaxy-help' });
    help.createDiv({ text: t('help1') });
    help.createDiv({ text: t('help2') });

    this.resetCamera();
    this.hover = -1; this.time = 0; this.last = 0; this.t0 = performance.now();
    this.rebuild();
    this.bindInput();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el); this.resize();
    const later = () => { window.clearTimeout(this.rt); this.rt = window.setTimeout(() => this.rebuild(), 600); };
    this.registerEvent(this.app.metadataCache.on('resolved', later));
    this.registerEvent(this.app.vault.on('rename', later));
    this.registerEvent(this.app.vault.on('delete', later));
    const loop = now => { this.draw(now); this.raf = window.requestAnimationFrame(loop); };
    this.raf = window.requestAnimationFrame(loop);
  }

  async onClose() {
    window.cancelAnimationFrame(this.raf);
    if (this.ro) this.ro.disconnect();
    window.clearTimeout(this.rt);
  }

  resetCamera() { this.cam = { zoom: 1, tilt: 1.15, spin: 0, panX: 0, panY: 0 }; }

  rebuild() {
    const s = this.plugin.settings;
    this.g = buildLayout(this.app.vault.getMarkdownFiles(), this.app.metadataCache.resolvedLinks, s);
    const R = 1000, n = this.g.rings;
    this.R = R;
    this.ringR = k => (k === 0 ? 0 : R * (0.2 + 0.8 * Math.pow(k / n, 0.95)));
    const r = rng(42), dust = [], N = Math.max(0, Math.min(20000, s.particles | 0));
    for (let i = 0; i < N; i++) {
      const kind = r();
      let rad, ang;
      if (kind < 0.4) {                 // spiral arms
        const arm = Math.floor(r() * 2);
        rad = Math.pow(r(), 0.75) * R * 1.12;
        ang = arm * TAU / 2 + rad / R * 4.2 + (r() - 0.5) * (0.55 - 0.3 * rad / R);
      } else if (kind < 0.88) {         // bands along the orbits
        rad = this.ringR(1 + Math.floor(r() * n)) + (r() - 0.5) * R * 0.022;
        ang = r() * TAU;
      } else {                          // core and halo
        rad = Math.pow(r(), 2.2) * R * 0.5;
        ang = r() * TAU;
      }
      dust.push({ rad, ang, h: (r() - 0.5) * 18 * (1 - rad / R / 1.2), s: 0.35 + r() * 0.9, a: 0.1 + r() * 0.5, tw: r() * TAU });
    }
    this.dust = dust;
    const r2 = rng(7); this.bg = [];
    for (let i = 0; i < 420; i++) this.bg.push({ x: r2(), y: r2(), s: r2() * 1.1 + 0.2, a: r2() * 0.5 + 0.1, tw: r2() * TAU });
    this.statsEl.setText(t('stats', this.g.nodes.length, this.g.edges.length));
  }

  resize() {
    const dpr = window.devicePixelRatio || 1, b = this.contentEl.getBoundingClientRect();
    this.W = Math.max(1, b.width); this.H = Math.max(1, b.height); this.dpr = dpr;
    this.canvas.width = Math.round(this.W * dpr); this.canvas.height = Math.round(this.H * dpr);
  }

  // world -> screen (tilted disc with light perspective)
  project(rad, ang, h) {
    const x = Math.cos(ang) * rad, y = Math.sin(ang) * rad;
    const ct = Math.cos(this.cam.tilt), st = Math.sin(this.cam.tilt);
    const yy = y * ct - h * st, zz = y * st + h * ct;
    const base = Math.min(this.W, this.H) / (1.75 * this.R) * this.cam.zoom;
    const persp = 1 / (1 - zz / (this.R * 3.2));
    return [this.W / 2 + this.cam.panX + x * base * persp, this.H / 2 + this.cam.panY + yy * base * persp, persp, zz];
  }
  omega(rad) { return 0.045 * this.plugin.settings.speed / Math.sqrt(0.25 + rad / this.R); }

  draw(now) {
    if (!this.g || !this.W || document.hidden) return;
    const ctx = this.ctx, W = this.W, H = this.H;
    const t = (now - this.t0) / 1000;
    if (this.hover < 0 && !this.dragging) this.time += Math.min(0.05, (now - (this.last || now)) / 1000);
    this.last = now;
    const T = this.time;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);

    // background stars
    ctx.fillStyle = '#fff';
    for (const s of this.bg) {
      ctx.globalAlpha = s.a * (0.65 + 0.35 * Math.sin(t * 1.3 + s.tw));
      ctx.fillRect(s.x * W, s.y * H, s.s, s.s);
    }

    // core glow
    const [cx, cy] = this.project(0, 0, 0);
    const base = Math.min(W, H) / (1.75 * this.R) * this.cam.zoom;
    let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, this.R * 0.55 * base);
    g.addColorStop(0, 'rgba(255,248,230,0.35)'); g.addColorStop(0.25, 'rgba(220,225,255,0.10)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 1; ctx.fillStyle = g;
    ctx.save(); ctx.translate(cx, cy); ctx.scale(1, Math.max(0.12, Math.abs(Math.cos(this.cam.tilt))));
    ctx.beginPath(); ctx.arc(0, 0, this.R * 0.55 * base, 0, TAU); ctx.fill(); ctx.restore();

    // orbits
    ctx.lineWidth = 1;
    for (let k = 1; k <= this.g.rings; k++) {
      const rr = this.ringR(k);
      ctx.beginPath();
      for (let i = 0; i <= 120; i++) { const p = this.project(rr, i / 120 * TAU, 0); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
      ctx.strokeStyle = `rgba(255,255,255,${Math.max(0.02, 0.10 - k * 0.008)})`; ctx.stroke();
    }

    // star dust
    ctx.fillStyle = '#fff';
    const dz = Math.min(1.6, Math.sqrt(this.cam.zoom));
    for (const d of this.dust) {
      const p = this.project(d.rad, d.ang + this.cam.spin + T * this.omega(d.rad), d.h);
      if (p[0] < -5 || p[1] < -5 || p[0] > W + 5 || p[1] > H + 5) continue;
      ctx.globalAlpha = Math.min(1, d.a * (0.75 + 0.25 * Math.sin(t * 2 + d.tw)) * (0.6 + 0.4 * p[2]));
      const s = d.s * p[2] * dz;
      ctx.fillRect(p[0], p[1], s, s);
    }

    // note positions
    const nodes = this.g.nodes;
    for (const n of nodes) {
      const rr = n.isCenter ? 0 : this.ringR(n.orbit) * (1 + n.jitter * 0.12);
      const p = this.project(rr, n.angle + this.cam.spin + T * this.omega(rr), 0);
      n.sx = p[0]; n.sy = p[1]; n.depth = p[3];
      n.sr = (n.isCenter ? 7 : 1.5 + Math.sqrt(n.degree) * 0.6) * p[2] * Math.min(1.8, Math.pow(this.cam.zoom, 0.5));
    }

    // links (only around the hovered star)
    const hv = this.hover, hl = hv >= 0 ? new Set(this.g.neighbors[hv]) : null;
    if (hv >= 0) {
      ctx.lineWidth = 0.6; ctx.strokeStyle = '#fff'; ctx.globalAlpha = 0.55;
      for (const b of this.g.neighbors[hv]) {
        ctx.beginPath(); ctx.moveTo(nodes[hv].sx, nodes[hv].sy); ctx.lineTo(nodes[b].sx, nodes[b].sy); ctx.stroke();
      }
    } else {
      ctx.lineWidth = 0.5; ctx.strokeStyle = '#fff'; ctx.globalAlpha = 0.05;
      ctx.beginPath();
      for (const [a, b] of this.g.edges) { ctx.moveTo(nodes[a].sx, nodes[a].sy); ctx.lineTo(nodes[b].sx, nodes[b].sy); }
      ctx.stroke();
    }

    // stars, back to front
    const order = nodes.map((n, i) => i).sort((a, b) => nodes[a].depth - nodes[b].depth);
    for (const i of order) {
      const n = nodes[i];
      const dim = hv >= 0 && i !== hv && !hl.has(i);
      const glow = n.sr * (n.isCenter ? 9 : 4);
      g = ctx.createRadialGradient(n.sx, n.sy, 0, n.sx, n.sy, glow);
      g.addColorStop(0, n.isCenter ? 'rgba(255,244,214,0.9)' : 'rgba(235,240,255,0.55)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = dim ? 0.15 : 1; ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(n.sx, n.sy, glow, 0, TAU); ctx.fill();
      ctx.fillStyle = n.isCenter ? '#fff6dc' : '#ffffff';
      ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr, 0, TAU); ctx.fill();
    }

    // labels without overlap, most important first
    const mode = this.plugin.settings.labels;
    const showAll = mode === 'all' || this.cam.zoom > 1.6;
    const cand = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i], isH = i === hv, isN = !!(hl && hl.has(i));
      const always = n.isCenter || (mode !== 'hover' && n.hub && hv < 0) || (showAll && mode !== 'hover');
      if (!(isH || isN || always)) continue;
      cand.push([isH ? 0 : n.isCenter ? 1 : isN ? 2 : n.hub ? 3 : 4, i, isH, isN]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = '#fff';
    const boxes = [];
    for (const [, i, isH, isN] of cand) {
      const n = nodes[i], big = isH || n.isCenter;
      ctx.font = `${big ? 600 : 400} ${big ? 13 : 11}px ${getComputedStyle(document.body).getPropertyValue('--font-interface') || 'sans-serif'}`;
      const w = ctx.measureText(n.name).width;
      const box = [n.sx - w / 2 - 3, n.sy + n.sr + 4, n.sx + w / 2 + 3, n.sy + n.sr + 20];
      if (!isH && boxes.some(b => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3])) continue;
      boxes.push(box);
      ctx.globalAlpha = isH ? 1 : n.isCenter ? 0.95 : isN ? 0.85 : 0.62;
      ctx.fillText(n.name, n.sx, n.sy + n.sr + 6);
    }
    ctx.globalAlpha = 1;
  }

  pick(x, y) {
    if (!this.g) return -1;
    let best = -1, bd = Infinity;
    this.g.nodes.forEach((n, i) => {
      const dx = n.sx - x, dy = n.sy - y, d = dx * dx + dy * dy, lim = Math.max(12, n.sr + 6);
      if (d < lim * lim && d < bd) { bd = d; best = i; }
    });
    return best;
  }

  bindInput() {
    const c = this.canvas;
    const pos = e => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    let start = null, moved = false;
    this.registerDomEvent(c, 'pointerdown', e => {
      start = { p: pos(e), spin: this.cam.spin, tilt: this.cam.tilt, panX: this.cam.panX, panY: this.cam.panY, pan: e.shiftKey || e.button === 1 };
      moved = false; this.dragging = true; c.addClass('is-dragging'); c.setPointerCapture(e.pointerId);
    });
    const end = e => { start = null; this.dragging = false; c.removeClass('is-dragging'); if (e && c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId); };
    this.registerDomEvent(c, 'pointerup', end);
    this.registerDomEvent(c, 'pointercancel', end);
    this.registerDomEvent(c, 'pointermove', e => {
      const p = pos(e);
      if (start) {
        const dx = p[0] - start.p[0], dy = p[1] - start.p[1];
        if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
        if (start.pan) { this.cam.panX = start.panX + dx; this.cam.panY = start.panY + dy; }
        else {
          this.cam.spin = start.spin + dx * 0.006;
          this.cam.tilt = Math.min(1.45, Math.max(0, start.tilt + dy * 0.004));
        }
        return;
      }
      this.hover = this.pick(p[0], p[1]);
      c.toggleClass('is-hovering', this.hover >= 0);
    });
    this.registerDomEvent(c, 'pointerleave', () => { if (!start) { this.hover = -1; c.removeClass('is-hovering'); } });
    this.registerDomEvent(c, 'click', e => {
      if (moved) return;
      const i = this.pick(...pos(e));
      if (i >= 0) this.app.workspace.getLeaf('tab').openFile(this.g.nodes[i].file);
    });
    this.registerDomEvent(c, 'dblclick', () => this.resetCamera());
    this.registerDomEvent(c, 'wheel', e => {
      e.preventDefault();
      const [mx, my] = pos(e), f = Math.exp(-e.deltaY * 0.0012);
      const nz = Math.min(6, Math.max(0.35, this.cam.zoom * f)), k = nz / this.cam.zoom;
      this.cam.panX = (this.cam.panX + this.W / 2 - mx) * k - this.W / 2 + mx;
      this.cam.panY = (this.cam.panY + this.H / 2 - my) * k - this.H / 2 + my;
      this.cam.zoom = nz;
    }, { passive: false });
  }
}

// ---------- Settings ----------
class GalaxySettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    const p = this.plugin;
    new Setting(containerEl).setName(t('sCenter')).setDesc(t('sCenterDesc'))
      .addText(x => x.setPlaceholder('Home').setValue(p.settings.centerNote)
        .onChange(async v => { p.settings.centerNote = v; await p.saveSettings(); }));
    new Setting(containerEl).setName(t('sParticles')).setDesc(t('sParticlesDesc'))
      .addSlider(x => x.setLimits(0, 15000, 500).setValue(p.settings.particles).setDynamicTooltip()
        .onChange(async v => { p.settings.particles = v; await p.saveSettings(); }));
    new Setting(containerEl).setName(t('sSpeed')).setDesc(t('sSpeedDesc'))
      .addSlider(x => x.setLimits(0, 3, 0.1).setValue(p.settings.speed).setDynamicTooltip()
        .onChange(async v => { p.settings.speed = v; await p.saveSettings(); }));
    new Setting(containerEl).setName(t('sLabels')).setDesc(t('sLabelsDesc'))
      .addDropdown(x => x.addOption('hubs', t('lHubs')).addOption('all', t('lAll')).addOption('hover', t('lHover'))
        .setValue(p.settings.labels).onChange(async v => { p.settings.labels = v; await p.saveSettings(); }));
    new Setting(containerEl).setName(t('sOrphans')).setDesc(t('sOrphansDesc'))
      .addToggle(x => x.setValue(p.settings.showOrphans)
        .onChange(async v => { p.settings.showOrphans = v; await p.saveSettings(); }));
  }
}

// ---------- Plugin ----------
module.exports = class VaultGalaxyPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE, leaf => new GalaxyView(leaf, this));
    this.addRibbonIcon('orbit', t('open'), () => this.activateView());
    this.addCommand({ id: 'open-galaxy-view', name: t('open'), callback: () => this.activateView() });
    this.addSettingTab(new GalaxySettingTab(this.app, this));
  }

  async loadSettings() { this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData()); }

  async saveSettings() {
    await this.saveData(this.settings);
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof GalaxyView) leaf.view.rebuild();
    }
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }
};
module.exports.buildLayout = buildLayout;
