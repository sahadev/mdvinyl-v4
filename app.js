/* ============================================================
   app.js — 交互逻辑：唱片架 / 抽唱片 / 唱针 / 彩胶 / 封套 / 小组件
   ============================================================ */
(function () {
  'use strict';
  const { TAU, clamp, mix, shade, withAlpha, rng, ALBUMS, PLAYLISTS, ambientCSS } = window.MDV;
  const $ = s => document.querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));
  const rad = d => d * Math.PI / 180;

  /* ---------- elements ---------- */
  const phone = $('#phone');
  const stage = $('#stage');
  const shelfStage = $('#shelfStage');
  const shelfTrack = $('#shelfTrack');
  const dotsEl = $('#dots');
  const player = $('#player');
  const turntable = $('#turntable');
  const armHit = $('#armHit');
  const armImg = $('#armImg');
  const baseImg = $('#baseImg');
  const needleHint = $('#needleHint');
  const scrubTime = $('#scrubTime');
  const trackInfo = $('#trackInfo');

  /* ---------- state ---------- */
  const state = {
    screen: 'shelf',
    tab: 'albums',
    album: ALBUMS[0],
    trackIndex: 0,
    progress: 0,
    playing: false,
    needleOn: false,
    material: 'classic',
    theme: 'ambient',
    muted: false,
    labelHidden: false,
    hintDismissed: false
  };
  const COLL = { albums: ALBUMS, playlists: PLAYLISTS };
  const curAlbum = () => state.album;
  const curTrack = () => {
    const ts = state.album.tracks;
    const t = ts[clamp(state.trackIndex, 0, ts.length - 1)];
    return { title: t[0], dur: t[1] };
  };
  const fmt = s => {
    s = Math.max(0, Math.floor(s));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  const scaleK = () => (stage.getBoundingClientRect().width || 390) / 390;
  function setScreen(s) { state.screen = s; phone.dataset.screen = s; }

  /* ---------- fit stage ---------- */
  function fit() {
    const s = Math.min(innerWidth / 390, innerHeight / 844);
    phone.style.setProperty('--s', Math.max(0.25, s).toFixed(4));
  }
  addEventListener('resize', fit);

  /* ============================================================
     AMBIENT
     ============================================================ */
  const ambLayers = [document.querySelector('.amb.a'), document.querySelector('.amb.b')];
  let ambIdx = 0;
  function setAmbient(album) {
    const cur = ambLayers[ambIdx], next = ambLayers[ambIdx ^ 1];
    next.style.background = ambientCSS(album);
    next.style.opacity = '1';
    cur.style.opacity = '0';
    ambIdx ^= 1;
  }

  /* ============================================================
     AUDIO (procedural crackle / thud)
     ============================================================ */
  let actx = null, master = null, crackleGain = null;
  function initAudio() {
    if (actx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      actx = new AC();
      master = actx.createGain();
      master.gain.value = state.muted ? 0 : 0.9;
      master.connect(actx.destination);
      const len = Math.floor(actx.sampleRate * 3);
      const buf = actx.createBuffer(1, len, actx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        let v = (Math.random() * 2 - 1) * 0.012;
        if (Math.random() < 0.0005) {
          const amp = 0.25 + Math.random() * 0.75, w = 4 + Math.floor(Math.random() * 26);
          for (let j = 0; j < w && i + j < len; j++) v += amp * Math.exp(-j / 5) * (Math.random() * 2 - 1);
        }
        d[i] = v;
      }
      const src = actx.createBufferSource(); src.buffer = buf; src.loop = true;
      const hp = actx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 700;
      const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6200;
      crackleGain = actx.createGain(); crackleGain.gain.value = 0;
      src.connect(hp); hp.connect(lp); lp.connect(crackleGain); crackleGain.connect(master);
      src.start();
    } catch (e) { actx = null; }
  }
  function resumeAudio() { initAudio(); if (actx && actx.state === 'suspended') actx.resume(); }
  function setCrackle(on, level) {
    if (!crackleGain || !actx) return;
    crackleGain.gain.setTargetAtTime(on ? (level || 0.22) : 0, actx.currentTime, 0.12);
  }
  function tone(freq, dur, vol, type) {
    if (!actx) return;
    const o = actx.createOscillator(), gn = actx.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    const t = actx.currentTime;
    gn.gain.setValueAtTime(0, t);
    gn.gain.linearRampToValueAtTime(vol, t + 0.006);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(gn); gn.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function noiseBurst(dur, vol, freq) {
    if (!actx) return;
    const n = Math.max(1, actx.sampleRate * dur | 0);
    const b = actx.createBuffer(1, n, actx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
    const s = actx.createBufferSource(); s.buffer = b;
    const f = actx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 1200;
    const gn = actx.createGain(); gn.gain.value = vol;
    s.connect(f); f.connect(gn); gn.connect(master); s.start();
  }
  const sndDrop = () => { if (!actx) return; tone(82, 0.32, 0.5, 'sine'); tone(125, 0.13, 0.22, 'triangle'); noiseBurst(0.09, 0.32, 900); };
  const sndLift = () => { if (!actx) return; noiseBurst(0.05, 0.18, 2200); tone(180, 0.07, 0.09, 'triangle'); };

  /* ============================================================
     SHELF
     ============================================================ */
  const STEP = 150;
  const shelf = {
    items: ALBUMS, pos: 0, vel: 0, target: null,
    dragging: false, pid: null, startX: 0, startY: 0, startPos: 0,
    moved: 0, lastX: 0, lastT: 0, snapTimer: null, activeDot: -1
  };
  let cardEls = [];

  function buildShelf() {
    shelf.items = COLL[state.tab];
    shelfTrack.innerHTML = '';
    cardEls = shelf.items.map((item, i) => {
      const el = document.createElement('div');
      el.className = 'card';
      el.dataset.i = i;
      el.innerHTML = `<div class="cover"><img src="${item.coverURL}" alt=""></div>`;
      shelfTrack.appendChild(el);
      return el;
    });
    dotsEl.innerHTML = shelf.items.map(() => '<i></i>').join('');
    shelf.pos = 0; shelf.vel = 0; shelf.target = null; shelf.activeDot = -1;
    updateShelf(0);
  }

  function updateShelf(dt) {
    if (!shelf.dragging && shelf.target != null) {
      const stiff = 150, damp = 23;
      let rem = dt;
      while (rem > 0.0001) {
        const h = Math.min(rem, 0.012); rem -= h;
        shelf.vel += ((shelf.target - shelf.pos) * stiff - shelf.vel * damp) * h;
        shelf.pos += shelf.vel * h;
      }
      if (Math.abs(shelf.target - shelf.pos) < 0.0008 && Math.abs(shelf.vel) < 0.02) {
        shelf.pos = shelf.target; shelf.vel = 0; shelf.target = null;
      }
    }
    for (let i = 0; i < cardEls.length; i++) {
      const off = i - shelf.pos;
      const a = Math.abs(off);
      const x = off * STEP;
      const z = -Math.min(a, 4) * 46;
      const ry = -clamp(off * 56, -64, 64);
      const y = Math.min(a, 3) * 6;
      const sc = 1 / (1 + a * 0.16) * (1 + Math.max(0, 0.5 - a) * 0.04);
      const bright = 1 / (1 + a * 0.42);
      const el = cardEls[i];
      el.style.transform = `translate(-50%,-50%) translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(1)}px) rotateY(${ry.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
      el.style.filter = `brightness(${bright.toFixed(3)})`;
      el.style.opacity = a > 3.7 ? 0 : 1;
      el.style.zIndex = String(200 - Math.round(a * 10));
    }
    const di = clamp(Math.round(shelf.pos), 0, shelf.items.length - 1);
    if (di !== shelf.activeDot) {
      shelf.activeDot = di;
      const dots = dotsEl.children;
      for (let k = 0; k < dots.length; k++) dots[k].classList.toggle('on', k === di);
    }
  }

  shelfStage.addEventListener('pointerdown', e => {
    if (state.screen !== 'shelf' || anySheetOpen()) return;
    shelf.dragging = true; shelf.pid = e.pointerId;
    shelf.startX = e.clientX; shelf.startY = e.clientY; shelf.startPos = shelf.pos;
    shelf.moved = 0; shelf.lastX = e.clientX; shelf.lastT = performance.now(); shelf.vel = 0;
    shelf.target = null;
    shelfStage.classList.add('grabbing');
    try { shelfStage.setPointerCapture(e.pointerId); } catch (_) { }
  });
  shelfStage.addEventListener('pointermove', e => {
    if (!shelf.dragging || e.pointerId !== shelf.pid) return;
    const k = scaleK();
    const dx = (e.clientX - shelf.startX) / k;
    const dy = (e.clientY - shelf.startY) / k;
    shelf.moved = Math.max(shelf.moved, Math.abs(dx) + Math.abs(dy) * 0.25);
    let p = shelf.startPos - dx / STEP;
    const max = shelf.items.length - 1;
    if (p < 0) p = p * 0.32;
    else if (p > max) p = max + (p - max) * 0.32;
    shelf.pos = p;
    const now = performance.now();
    const dtp = Math.max(1, now - shelf.lastT) / 1000;
    const v = ((shelf.lastX - e.clientX) / k / STEP) / dtp;
    shelf.vel = shelf.vel * 0.55 + v * 0.45;
    shelf.lastX = e.clientX; shelf.lastT = now;
  });
  function endShelfDrag(e) {
    if (!shelf.dragging || (e && e.pointerId !== shelf.pid)) return;
    shelf.dragging = false;
    shelfStage.classList.remove('grabbing');
    const max = shelf.items.length - 1;
    if (shelf.moved < 7) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const card = el && el.closest ? el.closest('.card') : null;
      if (card) {
        const idx = +card.dataset.i;
        if (idx === Math.round(clamp(shelf.pos, 0, max))) pickCenter();
        else { shelf.target = idx; shelf.vel = 0; }
      } else {
        shelf.target = Math.round(clamp(shelf.pos, 0, max)); shelf.vel = 0;
      }
      return;
    }
    const idle = (performance.now() - shelf.lastT) / 1000;
    let predicted = idle > 0.12 ? shelf.pos : shelf.pos + clamp(shelf.vel * 0.12, -2.2, 2.2);
    shelf.target = clamp(Math.round(predicted), 0, max);
    shelf.vel = clamp(shelf.vel, -14, 14);
  }
  shelfStage.addEventListener('pointerup', endShelfDrag);
  shelfStage.addEventListener('pointercancel', () => {
    if (!shelf.dragging) return;
    shelf.dragging = false; shelfStage.classList.remove('grabbing');
    shelf.target = clamp(Math.round(clamp(shelf.pos, 0, shelf.items.length - 1)), 0, shelf.items.length - 1);
    shelf.vel = 0;
  });
  shelfStage.addEventListener('wheel', e => {
    if (state.screen !== 'shelf' || anySheetOpen()) return;
    e.preventDefault();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    shelf.pos = clamp(shelf.pos + delta / STEP * 0.9, -0.45, shelf.items.length - 0.55);
    shelf.target = null; shelf.vel = 0;
    clearTimeout(shelf.snapTimer);
    shelf.snapTimer = setTimeout(() => {
      shelf.target = Math.round(clamp(shelf.pos, 0, shelf.items.length - 1));
    }, 140);
  }, { passive: false });

  function pickCenter() {
    const idx = Math.round(clamp(shelf.pos, 0, shelf.items.length - 1));
    enterPlayer(shelf.items[idx], { ceremony: true });
  }

  /* tabs */
  $('#segmented').addEventListener('click', e => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    const tab = btn.dataset.tab;
    if (tab === state.tab) return;
    state.tab = tab;
    $('#segmented').dataset.tab = tab;
    $$('#segmented button').forEach(b => b.classList.toggle('active', b === btn));
    buildShelf();
    shelfTrack.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380, easing: 'ease-out' });
  });
  $('#btnShuffle').addEventListener('click', () => {
    if (state.screen !== 'shelf') return;
    const n = shelf.items.length;
    let idx = Math.floor(Math.random() * n);
    if (idx === Math.round(shelf.pos)) idx = (idx + 1) % n;
    shelf.target = idx; shelf.vel = 0;
  });
  $('#btnHome').addEventListener('click', openHome);
  $('#btnWidget2').addEventListener('click', openHome);

  /* ============================================================
     CHROME SYNC (album / track / play state)
     ============================================================ */
  function updateWidgets() {
    const a = state.album, t = curTrack();
    $('#wCover').src = a.coverURL;
    $('#wLabel').src = a.coverURL;
    $('#wTitle').textContent = t.title;
    $('#wArtist').textContent = a.artist;
    const i = ALBUMS.indexOf(a);
    const nxt = ALBUMS[(i + 1) % ALBUMS.length];
    $('#wPickCover').src = nxt.coverURL;
    $('#wPickTitle').textContent = nxt.title;
    $('#wwCover').src = a.coverURL;
    $('#wwTitle').textContent = t.title;
    $('#wwArtist').textContent = a.artist + ' — ' + a.title;
    const rec = ALBUMS.filter(x => x !== a).slice(0, 4);
    $('#wwRecent').innerHTML = rec.map(x => `<img src="${x.coverURL}" alt="">`).join('');
    $('#homeScreen').classList.toggle('playing', state.playing);
  }
  function updateTrackUI(animate) {
    const a = state.album, t = curTrack();
    $('#trTitle').textContent = t.title;
    $('#trArtist').textContent = a.artist;
    $('#miniTitle').textContent = t.title;
    $('#miniArtist').textContent = a.artist;
    if (animate !== false) {
      trackInfo.classList.remove('swap');
      void trackInfo.offsetWidth;
      trackInfo.classList.add('swap');
    }
    if (openSheetEl === $('#sleeveSheet')) renderSleeveTracks();
    updateWidgets();
  }
  function updateAlbumUI() {
    const a = state.album;
    setAmbient(a);
    phone.style.setProperty('--album-base', a.vinyl.base);
    phone.style.setProperty('--album-g1', a.vinyl.g1);
    phone.style.setProperty('--album-g2', a.vinyl.g2);
    $('#sleeveSheet').style.setProperty('--acc', a.accent);
    $('#miniCover').src = a.coverURL;
    player.style.setProperty('--pcover', 'url("' + a.coverURL + '")');
    $('#pBgBlur').style.backgroundImage = 'url("' + a.coverURL + '")';
    rebuildVinyl();
    updateTrackUI(false);
    updateWidgets();
  }
  function syncPlayingUI() {
    const p = state.playing;
    $('#btnPlay').classList.toggle('playing', p);
    $('#btnPlayLabel').textContent = p ? 'PAUSE' : 'PLAY';
    $('#miniPlay').classList.toggle('is-playing', p);
    $('#homeScreen').classList.toggle('playing', p);
  }
  $('#miniBar').addEventListener('click', e => {
    if (e.target.closest('#miniPlay') || e.target.closest('#miniNext')) return;
    openPlayerDirect();
  });
  $('#miniPlay').addEventListener('click', e => {
    e.stopPropagation(); resumeAudio(); togglePlay();
  });
  $('#miniNext').addEventListener('click', e => {
    e.stopPropagation(); nextTrack(false);
  });

  /* ============================================================
     SELF-MADE ASSETS (rendered by tools/gen_assets.py)
     ============================================================ */
  const ASSET_FILES = [
    'record_classic.webp', 'record_base.webp', 'marble.webp', 'pattern_splat.webp', 'pattern_burst.webp', 'noise.webp',
    'arm_black.webp', 'arm_white.webp', 'arm_pureblack.webp',
    'base_black.webp', 'base_white.webp', 'base_orange.webp', 'base_pureblack.webp', 'base_glass.png',
    'grain.webp', 'spindle.png'
  ];
  const IM = {};
  function okImg(name) { const im = IM[name]; return !!(im && im.complete && im.naturalWidth > 0); }
  let rebuildTimer = null;
  function scheduleVinylRebuild() {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => { try { rebuildVinyl(); } catch (e) { } }, 100);
  }
  function drawImg(g, name) {
    if (!okImg(name)) return;
    const args = Array.prototype.slice.call(arguments, 2);
    g.drawImage.apply(g, [IM[name]].concat(args));
  }
  function loadAssets() {
    return new Promise(resolve => {
      let left = ASSET_FILES.length;
      if (!left) return resolve();
      const done = () => { if (--left === 0) resolve(); };
      ASSET_FILES.forEach(f => {
        const im = new Image();
        let tries = 0;
        const load = () => { tries++; im.src = 'assets/' + f + (tries > 1 ? '?r=' + tries : ''); };
        im.onload = () => { done(); scheduleVinylRebuild(); };
        im.onerror = () => { if (tries < 3) setTimeout(load, 300 * tries); else done(); };
        load();
        IM[f] = im;
      });
    });
  }
  function hexToRgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function tintCanvas(img, color, size) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    if (!(img && img.complete && img.naturalWidth)) return c;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0, size, size);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color; x.fillRect(0, 0, size, size);
    return c;
  }
  function luminanceCanvas(img, color, size, gain, lift) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    if (!(img && img.complete && img.naturalWidth)) return c;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0, size, size);
    const d = x.getImageData(0, 0, size, size), p = d.data;
    const [r, g, b] = hexToRgb(color);
    for (let i = 0; i < p.length; i += 4) {
      const lum = (p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114) / 255;
      const al = clamp((lum - lift) * (gain == null ? 1 : gain), 0, 1);
      p[i] = r; p[i + 1] = g; p[i + 2] = b;
      p[i + 3] = Math.round(p[i + 3] * al);
    }
    x.putImageData(d, 0, 0);
    return c;
  }
  function palOf(a) {
    const v = a.vinyl;
    return { light: mix(v.g1, '#ffffff', 0.28), mid: v.base, dark: mix(v.g2, '#000000', 0.22) };
  }
  function sheenOverlay(g, S) {
    g.save();
    g.globalCompositeOperation = 'overlay';
    const gr = g.createLinearGradient(0, 0, S, S);
    gr.addColorStop(0, 'rgba(255,255,255,.16)');
    gr.addColorStop(.32, 'rgba(255,255,255,.03)');
    gr.addColorStop(.6, 'rgba(255,255,255,0)');
    gr.addColorStop(.85, 'rgba(255,255,255,.07)');
    gr.addColorStop(1, 'rgba(255,255,255,.13)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    g.restore();
  }

  /* compose static base disc (no label) for one of 8 styles; S = 1024 */
  function buildDiscBitmap(a, style, S) {
    S = S || 1024;
    const R = S / 2, pal = palOf(a);
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    g.save();
    g.beginPath(); g.arc(R, R, R - 3, 0, TAU); g.clip();

    if (style === 'classic') {
      g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
      drawImg(g, 'record_classic.webp', 0, 0, S, S);
    } else if (style === 'splash') {
      const bg = g.createLinearGradient(0, 0, S * 0.6, S);
      bg.addColorStop(0, mix(pal.light, '#ffffff', .3)); bg.addColorStop(.5, pal.light); bg.addColorStop(1, mix(pal.light, pal.dark, .12));
      g.fillStyle = bg; g.fillRect(0, 0, S, S);
      const p1 = tintCanvas(IM['pattern_splat.webp'], pal.dark, S);
      g.globalAlpha = .93; g.drawImage(p1, 0, 0); g.globalAlpha = 1;
      const p2 = tintCanvas(IM['pattern_burst.webp'], '#ffffff', S);
      g.globalAlpha = .55; g.drawImage(p2, 0, 0); g.globalAlpha = 1;
      g.save(); g.globalCompositeOperation = 'soft-light'; g.globalAlpha = .85;
      drawImg(g, 'record_base.webp', 0, 0, S, S); g.restore();
      g.save(); g.globalAlpha = .5; drawImg(g, 'noise.webp', 0, 0, S, S); g.restore();
      sheenOverlay(g, S);
    } else if (style === 'transparent') {
      const bg = g.createLinearGradient(0, 0, S, S);
      bg.addColorStop(0, mix(pal.mid, '#ffffff', .22)); bg.addColorStop(.5, pal.mid); bg.addColorStop(1, mix(pal.mid, pal.dark, .36));
      g.fillStyle = bg; g.fillRect(0, 0, S, S);
      g.save(); g.globalCompositeOperation = 'overlay'; g.globalAlpha = .78;
      drawImg(g, 'record_base.webp', 0, 0, S, S); g.restore();
      const p2 = tintCanvas(IM['pattern_burst.webp'], mix(pal.light, '#ffffff', .4), S);
      g.globalAlpha = .16; g.drawImage(p2, 0, 0); g.globalAlpha = 1;
      sheenOverlay(g, S);
    } else if (style === 'marble') {
      const bg = g.createLinearGradient(0, 0, S, S);
      bg.addColorStop(0, mix(pal.mid, pal.dark, .42)); bg.addColorStop(.55, mix(pal.mid, pal.dark, .62)); bg.addColorStop(1, mix(pal.dark, '#000000', .28));
      g.fillStyle = bg; g.fillRect(0, 0, S, S);
      const baseT = tintCanvas(IM['record_base.webp'], mix(pal.mid, pal.light, .35), S);
      g.globalAlpha = .62; g.drawImage(baseT, 0, 0); g.globalAlpha = 1;
      const wisp = luminanceCanvas(IM['marble.webp'], mix(pal.light, '#ffffff', .42), S, 3.4, 0.42);
      g.globalAlpha = .82; g.drawImage(wisp, 0, 0); g.globalAlpha = 1;
      sheenOverlay(g, S);
    } else if (style === 'liquid') {
      const bg = g.createRadialGradient(R * .7, R * .65, R * .05, R, R, R * 1.02);
      bg.addColorStop(0, shade(pal.dark, .08)); bg.addColorStop(.55, shade(pal.dark, -.28)); bg.addColorStop(1, shade(pal.dark, -.55));
      g.fillStyle = bg; g.fillRect(0, 0, S, S);
      g.save(); g.globalCompositeOperation = 'soft-light'; g.globalAlpha = .8;
      drawImg(g, 'record_base.webp', 0, 0, S, S); g.restore();
    } else if (style === 'glitter') {
      const bg = g.createRadialGradient(R * .7, R * .65, R * .05, R, R, R * 1.05);
      bg.addColorStop(0, shade(pal.mid, -.35)); bg.addColorStop(.55, shade(pal.dark, -.2)); bg.addColorStop(1, shade(pal.dark, -.6));
      g.fillStyle = bg; g.fillRect(0, 0, S, S);
      g.save(); g.globalCompositeOperation = 'soft-light'; g.globalAlpha = .7;
      drawImg(g, 'record_base.webp', 0, 0, S, S); g.restore();
    } else if (style === 'laser') {
      const bg = g.createRadialGradient(R * .7, R * .65, R * .05, R, R, R * 1.05);
      bg.addColorStop(0, '#e2e5ec'); bg.addColorStop(.45, '#aeb2c0'); bg.addColorStop(1, '#626674');
      g.fillStyle = bg; g.fillRect(0, 0, S, S);
      g.save(); g.globalCompositeOperation = 'multiply'; g.globalAlpha = .55;
      drawImg(g, 'record_base.webp', 0, 0, S, S); g.restore();
    } else { // pearl
      const bg = g.createRadialGradient(R * .7, R * .65, R * .05, R, R, R * 1.05);
      bg.addColorStop(0, '#fdf9f3'); bg.addColorStop(.55, '#ede4da'); bg.addColorStop(1, '#c9bcb0');
      g.fillStyle = bg; g.fillRect(0, 0, S, S);
      g.save(); g.globalCompositeOperation = 'soft-light'; g.globalAlpha = .6;
      drawImg(g, 'record_base.webp', 0, 0, S, S); g.restore();
    }
    g.restore();
    return c;
  }
  /* label bitmap (album cover + edge ring + spindle) */
  function buildLabelBitmap(a) {
    const S = 512, R = S / 2;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    g.save(); g.beginPath(); g.arc(R, R, R - 2, 0, TAU); g.clip();
    const img = a.img;
    if (img && img.complete && img.naturalWidth) g.drawImage(img, 0, 0, S, S);
    else { g.fillStyle = palOf(a).mid; g.fillRect(0, 0, S, S); }
    g.restore();
    g.save();
    g.beginPath(); g.arc(R, R, R - 2, 0, TAU);
    g.lineWidth = 3.5; g.strokeStyle = 'rgba(0,0,0,.26)'; g.stroke();
    g.beginPath(); g.arc(R, R, R - 5.5, 0, TAU);
    g.lineWidth = 2; g.strokeStyle = 'rgba(255,255,255,.10)'; g.stroke();
    g.restore();
    if (okImg('spindle.png')) {
      const sw = S * 0.13;
      g.drawImage(IM['spindle.png'], R - sw / 2, R - sw / 2, sw, sw);
    }
    return c;
  }

  /* ============================================================
     VINYL RENDERER
     ============================================================ */
  const vcan = $('#vinyl');
  const vg = vcan.getContext('2d');
  const V_SIZE = 360, VC = 180, VR = 156, LABEL_RATIO = 0.4563, LABEL_R = VR * LABEL_RATIO;
  vcan.width = 914; vcan.height = 914;
  let rot = 0;
  let vinylBitmap = null, labelBitmap = null;

  const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
  const liftV = { x: 0, y: 0 };

  const GLITTER = (() => {
    const r = rng(4242), arr = [];
    for (let i = 0; i < 190; i++) arr.push({ r: 0.36 + r() * 0.58, a: r() * TAU, s: 0.7 + r() * 2.0, ph: r() * TAU, k: r(), c: Math.floor(r() * 3) });
    return arr;
  })();
  const LIQUID = [
    { a: 0.4, r: 0.52, s: 0.34, c: 1 }, { a: 2.2, r: 0.66, s: 0.30, c: 2 }, { a: 3.8, r: 0.45, s: 0.26, c: 0 },
    { a: 5.3, r: 0.72, s: 0.32, c: 1 }, { a: 1.3, r: 0.78, s: 0.22, c: 0 }, { a: 4.6, r: 0.56, s: 0.2, c: 2 }
  ];

  function drawLiquid(v, t) {
    for (let i = 0; i < LIQUID.length; i++) {
      const b = LIQUID[i];
      const ang = b.a + Math.sin(t * 0.32 + i * 1.9) * 0.14;
      const rr = (b.r + Math.sin(t * 0.24 + i * 2.3) * 0.05) * VR;
      const x = Math.cos(ang) * rr + tilt.x * 44 * (0.45 + b.r * 0.55);
      const y = Math.sin(ang) * rr + tilt.y * 44 * (0.45 + b.r * 0.55);
      const size = b.s * VR * (1 + 0.07 * Math.sin(t * 0.4 + i * 1.3));
      const col = b.c === 0 ? v.g1 : b.c === 1 ? mix(v.base, '#ffffff', .12) : mix(v.base, v.g2, .35);
      const gr = vg.createRadialGradient(x, y, 0, x, y, size);
      gr.addColorStop(0, withAlpha(col, 1)); gr.addColorStop(.55, withAlpha(col, .62)); gr.addColorStop(1, withAlpha(col, 0));
      vg.fillStyle = gr; vg.beginPath(); vg.arc(x, y, size, 0, TAU); vg.fill();
    }
    const hx = -VR * .36 + tilt.x * 30, hy = -VR * .42 + tilt.y * 30;
    const gr2 = vg.createRadialGradient(hx, hy, 0, hx, hy, VR * .34);
    gr2.addColorStop(0, 'rgba(255,255,255,.32)'); gr2.addColorStop(1, 'rgba(255,255,255,0)');
    vg.fillStyle = gr2; vg.beginPath(); vg.arc(hx, hy, VR * .34, 0, TAU); vg.fill();
  }

  function drawLaser(t) {
    const off = rot * 0.25 + tilt.x * 1.4 + 0.4;
    const cs = ['#ff3366', '#ff9a1f', '#ffe100', '#31e26b', '#1fc8ff', '#7359ff', '#ff3df0', '#ff3366'];
    const mk = () => {
      const gr = vg.createConicGradient(off, 0, 0);
      for (let i = 0; i < cs.length; i++) gr.addColorStop(i / (cs.length - 1), withAlpha(cs[i], .92));
      return gr;
    };
    vg.save();
    vg.globalCompositeOperation = 'source-over';
    vg.globalAlpha = 0.72;
    vg.fillStyle = mk(); vg.beginPath(); vg.arc(0, 0, VR, 0, TAU); vg.fill();
    vg.globalCompositeOperation = 'screen';
    vg.globalAlpha = 0.22;
    vg.fillStyle = mk(); vg.beginPath(); vg.arc(0, 0, VR, 0, TAU); vg.fill();
    vg.restore();
  }

  function drawPearl(t) {
    const cols = ['#ffd3e2', '#cfe9ff', '#fff2cc', '#d6f5e3'];
    for (let i = 0; i < 4; i++) {
      const ang = i / 4 * TAU + rot * 0.18 + t * 0.02;
      const x = Math.cos(ang) * VR * 0.48 + tilt.x * 52 + Math.sin(t * .28 + i) * 6;
      const y = Math.sin(ang) * VR * 0.48 + tilt.y * 52 + Math.cos(t * .24 + i) * 6;
      const gr = vg.createRadialGradient(x, y, 0, x, y, VR * .58);
      gr.addColorStop(0, withAlpha(cols[i], .7)); gr.addColorStop(1, withAlpha(cols[i], 0));
      vg.fillStyle = gr; vg.beginPath(); vg.arc(x, y, VR * .58, 0, TAU); vg.fill();
    }
  }

  function drawGlitter(v, t) {
    for (const p of GLITTER) {
      const rr = p.r * VR;
      const x = Math.cos(p.a) * rr + liftV.x * (5 + p.k * 16);
      const y = Math.sin(p.a) * rr + liftV.y * (5 + p.k * 16);
      const tw = Math.pow(Math.max(0, Math.sin(t * 3.0 + p.ph + rot * 2.2 + tilt.x * 2.6 + tilt.y * 1.8)), 2);
      const size = p.s * (0.55 + 0.6 * tw);
      vg.save();
      vg.translate(x, y); vg.rotate(p.ph + rot * 1.2);
      const col = p.c === 0 ? '#ffffff' : p.c === 1 ? v.spark : v.g1;
      vg.fillStyle = withAlpha(col, 0.12 + 0.88 * tw);
      vg.beginPath(); vg.moveTo(0, -size * 1.6); vg.lineTo(size, 0); vg.lineTo(0, size * 1.6); vg.lineTo(-size, 0); vg.closePath(); vg.fill();
      vg.restore();
    }
  }

  function drawSheenV4(mat) {
    const dyn = (mat === 'liquid' || mat === 'glitter' || mat === 'laser' || mat === 'pearl');
    const bright = dyn ? (mat === 'laser' ? 0.22 : 0.20) : 0.075;
    const start = -0.9 + tilt.x * 0.5;
    const conic = vg.createConicGradient(start, VC, VC);
    conic.addColorStop(0, 'rgba(255,255,255,' + bright + ')');
    conic.addColorStop(.09, 'rgba(255,255,255,' + (bright * .16) + ')');
    conic.addColorStop(.30, 'rgba(255,255,255,0)');
    conic.addColorStop(.50, 'rgba(255,255,255,' + (bright * .75) + ')');
    conic.addColorStop(.60, 'rgba(255,255,255,0)');
    conic.addColorStop(.86, 'rgba(255,255,255,0)');
    conic.addColorStop(1, 'rgba(255,255,255,' + bright + ')');
    vg.fillStyle = conic; vg.fillRect(0, 0, V_SIZE, V_SIZE);
  }

  function renderVinyl(t) {
    const a = state.album, mat = state.material, v = a.vinyl;
    vg.setTransform(vcan.width / V_SIZE, 0, 0, vcan.height / V_SIZE, 0, 0);
    vg.clearRect(0, 0, V_SIZE, V_SIZE);
    vg.save();
    vg.beginPath(); vg.arc(VC, VC, 180, 0, TAU); vg.clip();
    vg.save();
    vg.translate(VC, VC); vg.rotate(rot);
    const s = 180 / VR;
    vg.scale(s, s);
    if (vinylBitmap) vg.drawImage(vinylBitmap, -VR, -VR, VR * 2, VR * 2);
    if (mat === 'liquid') drawLiquid(v, t);
    else if (mat === 'glitter') drawGlitter(v, t);
    else if (mat === 'laser') drawLaser(t);
    else if (mat === 'pearl') drawPearl(t);
    const lr = VR * LABEL_RATIO;
    if (!state.labelHidden && labelBitmap) {
      vg.drawImage(labelBitmap, -lr, -lr, lr * 2, lr * 2);
    } else {
      vg.fillStyle = shade(v.base, -.1); vg.beginPath(); vg.arc(0, 0, lr, 0, TAU); vg.fill();
    }
    vg.restore();
    drawSheenV4(mat);
    vg.restore();
    // rim
    vg.lineWidth = 1.6; vg.strokeStyle = 'rgba(0,0,0,.35)';
    vg.beginPath(); vg.arc(VC, VC, 178.8, 0, TAU); vg.stroke();
    vg.lineWidth = 0.8; vg.strokeStyle = 'rgba(255,255,255,.20)';
    vg.beginPath(); vg.arc(VC, VC, 177.4, rad(-165) + tilt.x * .2, rad(-70) + tilt.x * .2); vg.stroke();
  }

  function rebuildVinyl() {
    const a = state.album;
    try {
      vinylBitmap = buildDiscBitmap(a, state.material, 1024);
      labelBitmap = buildLabelBitmap(a);
    } catch (e) { if (window.console) console.warn('[vinyl]', e); }
    renderVinyl(0);
  }

  /* ============================================================
     TONEARM (real-app geometry: 8.6 / 14.1 / 33.4 deg, 20 s/rev)
     ============================================================ */
  const S4 = 390 / 400;
  const DISC = { cx: 118 * S4, cy: 303 * S4, r: 234.5 * S4, labelR: 107 * S4 };
  const PIV = { x: 337.7 * S4, y: 108.2 * S4 };
  const ARM = {
    REST: -4.0, MIN: -8.0, OUT: 8.6, START: 14.1, END: 33.4, SPAN: 19.3,
    tipLocal: { x: 2.0 * S4, y: 408.0 * S4 },
    hitLocal: { x: 6.8 * S4, y: 391.6 * S4 }
  };
  let armAngle = ARM.REST;
  const armDrag = { active: false, id: null, wasPlaying: false, zone: 'off', ang: ARM.REST };

  function rotVec(v, deg) { const r = rad(deg), c = Math.cos(r), s = Math.sin(r); return { x: v.x * c - v.y * s, y: v.x * s + v.y * c }; }
  function armPoint(local, deg) { const p = rotVec(local, deg); return { x: PIV.x + p.x, y: PIV.y + p.y }; }
  function haptic(ms) { if (navigator.vibrate) { try { navigator.vibrate(ms); } catch (_) { } } }
  function applyArm() {
    armImg.style.transform = 'rotate(' + armAngle.toFixed(3) + 'deg)';
    const hp = armPoint(ARM.hitLocal, armAngle);
    armHit.style.left = hp.x.toFixed(1) + 'px';
    armHit.style.top = hp.y.toFixed(1) + 'px';
  }
  function zoneOf(ang) { if (ang >= ARM.END - 0.02) return 'end'; if (ang >= ARM.START) return 'rec'; if (ang >= ARM.OUT) return 'zone'; return 'off'; }
  function toLogical(e) { const r = stage.getBoundingClientRect(); const k = r.width / 390; return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }; }
  function updateScrubTime(ang) {
    if (ang == null) ang = armAngle;
    const t = curTrack();
    const p = ang >= ARM.START ? clamp((ang - ARM.START) / ARM.SPAN, 0, 1) : 0;
    scrubTime.textContent = fmt(p * t.dur) + ' / ' + fmt(t.dur);
  }
  function showScrubTime(on) { scrubTime.classList.toggle('on', !!on); }
  function sndTick() { if (actx) { noiseBurst(0.024, 0.2, 2600); tone(1100, 0.028, 0.05, 'square'); } }

  armHit.addEventListener('pointerdown', e => {
    if (state.screen !== 'player' || anySheetOpen()) return;
    e.preventDefault(); e.stopPropagation();
    resumeAudio();
    armDrag.active = true; armDrag.id = e.pointerId;
    armDrag.wasPlaying = state.playing; armDrag.zone = zoneOf(armAngle); armDrag.ang = armAngle;
    phone.classList.add('dragging-arm');
    phone.classList.remove('hint-on');
    needleHint.classList.add('hide');
    try { armHit.setPointerCapture(e.pointerId); } catch (_) { }
    haptic(10);
    setCrackle(false);
    showScrubTime(true);
    updateScrubTime();
  });
  armHit.addEventListener('pointermove', e => {
    if (!armDrag.active || e.pointerId !== armDrag.id) return;
    const p = toLogical(e);
    let ang = Math.atan2(PIV.x - p.x, Math.max(2, p.y - PIV.y)) * 180 / Math.PI;
    ang = clamp(ang, ARM.MIN, ARM.END);
    const z = zoneOf(ang);
    if (z !== armDrag.zone) {
      if (z === 'zone') { haptic(8); sndTick(); }
      else if (z === 'end') { haptic(14); }
      armDrag.zone = z;
    }
    armDrag.ang = ang; armAngle = ang;
    updateScrubTime(ang);
  });
  function endArmDrag(e) {
    if (!armDrag.active) return;
    if (e && e.pointerId != null && e.pointerId !== armDrag.id) return;
    armDrag.active = false;
    phone.classList.remove('dragging-arm');
    showScrubTime(false);
    haptic(10);
    const ang = armAngle, was = armDrag.wasPlaying;
    if (ang >= ARM.START) {
      state.progress = clamp((ang - ARM.START) / ARM.SPAN, 0, 1);
      if (was) { state.playing = true; state.needleOn = true; setCrackle(true, 0.22); syncPlayingUI(); }
      else { state.playing = false; startPlaying(true); }
    } else if (ang >= ARM.OUT) {
      state.progress = 0;
      if (was) { state.playing = true; state.needleOn = true; setCrackle(true, 0.22); syncPlayingUI(); }
      else { state.playing = false; startPlaying(true); }
    } else {
      if (was) { state.playing = true; pauseLift(); }
      else { state.playing = false; syncPlayingUI(); }
    }
  }
  armHit.addEventListener('pointerup', endArmDrag);
  armHit.addEventListener('pointercancel', endArmDrag);

  /* ============================================================
     PLAYBACK STATE
     ============================================================ */
  function startPlaying(withDrop) {
    resumeAudio();
    const was = state.playing;
    state.playing = true; state.needleOn = true;
    if (withDrop && !was) sndDrop();
    setCrackle(true, 0.22);
    if (!state.hintDismissed) { state.hintDismissed = true; needleHint.classList.add('hide'); phone.classList.remove('hint-on'); }
    syncPlayingUI();
  }
  function pauseLift() {
    if (!state.playing && !armDrag.active) return;
    state.playing = false; state.needleOn = false;
    setCrackle(false);
    if (actx) sndLift();
    syncPlayingUI();
  }
  function togglePlay() {
    if (state.screen === 'player' && armDrag.active) return;
    if (state.playing) pauseLift();
    else startPlaying(true);
  }
  function nextTrack(auto) {
    const ts = state.album.tracks;
    state.trackIndex = (state.trackIndex + 1) % ts.length;
    state.progress = 0;
    if (auto && actx) sndDrop();
    updateTrackUI(true);
  }
  function prevTrack() {
    const ts = state.album.tracks;
    state.trackIndex = (state.trackIndex - 1 + ts.length) % ts.length;
    state.progress = 0;
    updateTrackUI(true);
  }
  function selectTrack(i, autoplay) {
    state.trackIndex = clamp(i, 0, state.album.tracks.length - 1);
    state.progress = 0;
    if (autoplay) {
      resumeAudio();
      if (!state.playing) {
        state.playing = true; state.needleOn = true;
        if (actx) sndDrop();
        setCrackle(true, 0.22);
        if (!state.hintDismissed) { state.hintDismissed = true; needleHint.classList.add('hide'); phone.classList.remove('hint-on'); }
        syncPlayingUI();
      }
    }
    updateTrackUI(true);
  }

  $('#btnBack').addEventListener('click', () => {
    if (anySheetOpen()) return;
    setScreen('shelf');
  });
  $('#btnPlay').addEventListener('click', () => { resumeAudio(); togglePlay(); });
  $('#btnNext').addEventListener('click', () => nextTrack(false));
  $('#btnPrev').addEventListener('click', () => prevTrack());
  $('#btnSound').addEventListener('click', () => {
    state.muted = !state.muted;
    phone.classList.toggle('muted', state.muted);
    if (master && actx) master.gain.setTargetAtTime(state.muted ? 0 : 0.9, actx.currentTime, 0.03);
  });

  /* canvas: tap label opens sleeve, swipe switches track */
  let vDown = null, swipe = null;
  turntable.addEventListener('pointerdown', e => {
    if (state.screen !== 'player' || anySheetOpen()) return;
    if (e.target.closest && e.target.closest('#armHit')) return;
    swipe = { x: e.clientX, y: e.clientY, id: e.pointerId };
    if (e.target === vcan) vDown = { x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  turntable.addEventListener('pointerup', e => {
    if (swipe && swipe.id === e.pointerId) {
      const k = scaleK();
      const dx = (e.clientX - swipe.x) / k, dy = (e.clientY - swipe.y) / k;
      swipe = null;
      if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) nextTrack(false); else prevTrack();
        vDown = null;
        return;
      }
    }
    if (vDown && vDown.id === e.pointerId) {
      const dx = e.clientX - vDown.x, dy = e.clientY - vDown.y;
      vDown = null;
      if (Math.hypot(dx, dy) > 8) return;
      const p = toLogical(e);
      if (Math.hypot(p.x - DISC.cx, p.y - DISC.cy) < DISC.labelR + 8) openSleeve();
    }
  });
  turntable.addEventListener('pointercancel', () => { swipe = null; vDown = null; });

  /* ============================================================
     TRANSITIONS: shelf -> player
     ============================================================ */
  let flyEl = null;
  function enterPlayer(item, opts) {
    opts = opts || {};
    const same = item === state.album;
    if (!same) {
      state.album = item;
      state.trackIndex = 0;
      state.progress = 0;
      state.playing = false; state.needleOn = false;
      setCrackle(false);
    }
    closeSheets();
    updateAlbumUI();
    syncPlayingUI();

    const tipEl = $('#shelfTip'); if (tipEl) tipEl.classList.add('hide');
    if (opts.ceremony) {
      const pr = stage.getBoundingClientRect();
      const k = (pr.width || 390) / 390;
      const ci = Math.round(clamp(shelf.pos, 0, cardEls.length - 1));
      const card = cardEls[ci];
      const cr = card.getBoundingClientRect();
      const from = { left: (cr.left - pr.left) / k, top: (cr.top - pr.top) / k, width: cr.width / k, height: cr.height / k };
      const to = { left: DISC.cx - DISC.labelR, top: DISC.cy - DISC.labelR, width: DISC.labelR * 2, height: DISC.labelR * 2 };
      if (flyEl) flyEl.remove();
      state.labelHidden = true;
      const fly = document.createElement('div');
      fly.className = 'fly-cover';
      fly.innerHTML = `<img src="${item.coverURL}" alt="">`;
      Object.assign(fly.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', borderRadius: '13px' });
      stage.appendChild(fly);
      flyEl = fly;
      setScreen('player');
      player.classList.add('ceremony');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          fly.style.transition = 'left .8s cubic-bezier(.2,.82,.2,1), top .8s cubic-bezier(.2,.82,.2,1), width .8s cubic-bezier(.2,.82,.2,1), height .8s cubic-bezier(.2,.82,.2,1), border-radius .8s cubic-bezier(.2,.82,.2,1)';
          fly.style.left = to.left + 'px'; fly.style.top = to.top + 'px';
          fly.style.width = to.width + 'px'; fly.style.height = to.height + 'px';
          fly.style.borderRadius = '50%';
          player.classList.remove('ceremony');
        });
      });
      setTimeout(() => { state.labelHidden = false; }, 700);
      setTimeout(() => { if (flyEl === fly) { fly.remove(); flyEl = null; } }, 900);
      resumeAudio();
    } else {
      state.labelHidden = false;
      player.classList.remove('ceremony');
      setScreen('player');
    }
    if (!state.hintDismissed && phone.dataset.screen === 'player') {
      needleHint.classList.remove('hide');
      phone.classList.add('hint-on');
    }
  }
  function openPlayerDirect() {
    closeSheets();
    const tipEl2 = $('#shelfTip'); if (tipEl2) tipEl2.classList.add('hide');
    state.labelHidden = false;
    player.classList.remove('ceremony');
    if (!state.hintDismissed) { needleHint.classList.remove('hide'); phone.classList.add('hint-on'); }
    setScreen('player');
  }
  function openHome() {
    closeSheets();
    updateWidgets();
    setScreen('home');
  }
  $('#wNow').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]');
    if (b) {
      e.stopPropagation();
      resumeAudio();
      const act = b.dataset.act;
      if (act === 'play') togglePlay();
      else if (act === 'next') nextTrack(false);
      else prevTrack();
      return;
    }
    openPlayerDirect();
  });
  $('#wWide').addEventListener('click', openPlayerDirect);
  $('#wPick').addEventListener('click', () => {
    const i = ALBUMS.indexOf(state.album);
    const next = ALBUMS[(i + 1) % ALBUMS.length];
    state.album = next; state.trackIndex = 0; state.progress = 0; state.playing = false; state.needleOn = false;
    setCrackle(false);
    enterPlayer(next, {});
  });

  /* ============================================================
     SHEETS
     ============================================================ */
  let openSheetEl = null;
  const sheetBackdrop = $('#sheetBackdrop');
  function anySheetOpen() { return !!openSheetEl; }
  function openSheet(el) {
    if (openSheetEl && openSheetEl !== el) openSheetEl.classList.remove('on');
    openSheetEl = el;
    el.classList.add('on');
    sheetBackdrop.classList.add('on');
  }
  function closeSheets() {
    if (openSheetEl) openSheetEl.classList.remove('on');
    openSheetEl = null;
    sheetBackdrop.classList.remove('on');
  }
  sheetBackdrop.addEventListener('click', closeSheets);

  /* style sheet (8 styles) */
  const STYLES = [
    { id: 'classic', name: '经典黑胶' }, { id: 'transparent', name: '彩胶' }, { id: 'splash', name: '泼溅' }, { id: 'marble', name: '大理石' },
    { id: 'liquid', name: '液体' }, { id: 'glitter', name: '闪粉' }, { id: 'laser', name: '镭射' }, { id: 'pearl', name: '珠光' }
  ];
  const styleSheet = $('#styleSheet'), styleList = $('#styleList');
  function openStyleSheet() {
    const a = state.album;
    styleList.innerHTML = '';
    STYLES.forEach(s => {
      const b = document.createElement('button');
      b.className = 'style-card' + (state.material === s.id ? ' active' : '');
      b.dataset.style = s.id;
      const th = document.createElement('span'); th.className = 'thumb';
      th.appendChild(buildDiscBitmap(a, s.id, 220));
      const nm = document.createElement('span'); nm.textContent = s.name;
      b.appendChild(th); b.appendChild(nm);
      styleList.appendChild(b);
    });
    openSheet(styleSheet);
  }
  styleList.addEventListener('click', e => {
    const b = e.target.closest('.style-card');
    if (!b) return;
    if (b.dataset.style === state.material) return;
    setMaterial(b.dataset.style);
    $$('.style-card', styleList).forEach(x => x.classList.toggle('active', x === b));
  });
  function setMaterial(id) {
    state.material = id;
    $$('.style-card', styleList).forEach(x => x.classList.toggle('active', x.dataset.style === id));
    const def = STYLES.find(m => m.id === id);
    $('#matName').textContent = def ? def.name : id;
    rebuildVinyl();
  }
  $('#chipMaterial').addEventListener('click', () => {
    if (openSheetEl === styleSheet) { closeSheets(); return; }
    openStyleSheet();
  });

  /* theme sheet (6 themes) */
  const THEMES = [
    { id: 'ambient', name: '环境色', arm: 'arm_black.webp', base: 'base_glass.png' },
    { id: 'white', name: '纯白', arm: 'arm_white.webp', base: 'base_white.webp' },
    { id: 'orange', name: '橙', arm: 'arm_white.webp', base: 'base_orange.webp' },
    { id: 'black', name: '经典黑', arm: 'arm_black.webp', base: 'base_black.webp' },
    { id: 'blur', name: '模糊', arm: 'arm_white.webp', base: 'base_glass.png' },
    { id: 'pureblack', name: '纯黑', arm: 'arm_pureblack.webp', base: 'base_pureblack.webp' }
  ];
  const themeSheet = $('#themeSheet'), themeList = $('#themeList');
  function buildThemeList() {
    themeList.innerHTML = THEMES.map(t =>
      `<button class="theme-card ${state.theme === t.id ? 'active' : ''}" data-tid="${t.id}"><span class="sw sw-${t.id}"></span><span>${t.name}</span></button>`).join('');
  }
  function setTheme(id, opts) {
    if (!THEMES.find(t => t.id === id)) id = 'ambient';
    state.theme = id;
    player.dataset.ptheme = id;
    phone.dataset.ptheme = id;
    const t = THEMES.find(x => x.id === id);
    armImg.src = 'assets/' + t.arm;
    baseImg.src = 'assets/' + t.base;
    const tn = $('#themeName'); if (tn) tn.textContent = t.name;
    $$('.theme-card', themeList).forEach(x => x.classList.toggle('active', x.dataset.tid === id));
    if (!(opts && opts.silent)) haptic(10);
  }
  themeList.addEventListener('click', e => {
    const b = e.target.closest('.theme-card');
    if (!b) return;
    if (b.dataset.tid === state.theme) return;
    setTheme(b.dataset.tid);
  });
  $('#chipTheme').addEventListener('click', () => {
    if (openSheetEl === themeSheet) { closeSheets(); return; }
    buildThemeList();
    openSheet(themeSheet);
  });

  /* sleeve sheet */
  $('#chipSleeve').addEventListener('click', openSleeve);
  $('#sleeveClose').addEventListener('click', closeSheets);
  $('#sleeveArtistRow').addEventListener('click', () => toast('艺人页 · 原型未展开'));
  $('#sleeveTracks').addEventListener('click', e => {
    const row = e.target.closest('.tr-row');
    if (!row) return;
    const i = +row.dataset.tr;
    closeSheets();
    selectTrack(i, true);
  });
  function openSleeve() {
    renderSleeve();
    openSheet($('#sleeveSheet'));
  }
  function renderSleeve() {
    const a = state.album;
    $('#sleeveCover').src = a.coverURL;
    $('#sleeveTitle').textContent = a.title;
    $('#sleeveArtist').textContent = a.artist;
    $('#artistName').textContent = a.artist;
    $('#artistAva').textContent = (a.artist || 'M').trim()[0].toUpperCase();
    $('#sleeveSheet').style.setProperty('--acc', a.accent);
    renderSleeveTracks();
  }
  function renderSleeveTracks() {
    const a = state.album;
    $('#sleeveTracks').innerHTML = a.tracks.map((t, i) => `
      <button class="tr-row ${i === state.trackIndex ? 'active' : ''}" data-tr="${i}">
        <span class="tr-num">${String(i + 1).padStart(2, '0')}</span>
        <span class="tr-title">${t[0]}</span>
        <span class="tr-eq"><i></i><i></i><i></i></span>
        <span class="tr-dur">${fmt(t[1])}</span>
      </button>`).join('');
  }

  /* toast */
  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 1800);
  }

  /* ============================================================
     TILT INPUT
     ============================================================ */
  addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    const r = phone.getBoundingClientRect();
    if (!r.width) return;
    const nx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const ny = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    tilt.tx = clamp(nx, -1, 1);
    tilt.ty = clamp(ny, -1, 1);
  }, { passive: true });

  function onOrient(e) {
    if (e.gamma == null) return;
    tilt.tx = clamp(e.gamma / 28, -1, 1);
    tilt.ty = clamp(((e.beta == null ? 45 : e.beta) - 45) / 36, -1, 1);
  }
  function enableGyro() {
    if (typeof DeviceOrientationEvent !== 'undefined') {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        DeviceOrientationEvent.requestPermission().then(s => {
          if (s === 'granted') addEventListener('deviceorientation', onOrient);
        }).catch(() => { });
      } else {
        addEventListener('deviceorientation', onOrient);
      }
    }
  }
  addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') enableGyro();
  }, { capture: true });

  /* ============================================================
     KEYBOARD (desktop helpers)
     ============================================================ */
  addEventListener('keydown', e => {
    if (state.screen === 'shelf') {
      if (e.key === 'ArrowLeft') { shelf.target = clamp(Math.round(shelf.pos) - 1, 0, shelf.items.length - 1); shelf.vel = 0; }
      if (e.key === 'ArrowRight') { shelf.target = clamp(Math.round(shelf.pos) + 1, 0, shelf.items.length - 1); shelf.vel = 0; }
      if (e.key === 'Enter' && shelf.target == null) pickCenter();
    } else if (state.screen === 'player') {
      if (e.code === 'Space') { e.preventDefault(); resumeAudio(); togglePlay(); }
      if (e.key === 'ArrowLeft') prevTrack();
      if (e.key === 'ArrowRight') nextTrack(false);
      if (e.key === 'Escape') { if (anySheetOpen()) closeSheets(); else setScreen('shelf'); }
    } else if (state.screen === 'home') {
      if (e.key === 'Escape') openPlayerDirect();
    }
  });

  /* ============================================================
     MAIN LOOP
     ============================================================ */
  let lastT = performance.now(), tSec = 0;
  function frame(now) {
    let dt = (now - lastT) / 1000;
    lastT = now;
    if (dt > 0.05) dt = 0.05;
    if (dt < 0) dt = 0.016;
    tSec += dt;

    /* tilt smoothing + impulse */
    const px = tilt.x, py = tilt.y;
    tilt.x += (tilt.tx - tilt.x) * 0.072;
    tilt.y += (tilt.ty - tilt.y) * 0.072;
    const dx = tilt.x - px, dy = tilt.y - py;
    liftV.x = clamp(liftV.x * 0.93 + dx * 9, -1.5, 1.5);
    liftV.y = clamp(liftV.y * 0.93 + dy * 9, -1.5, 1.5);
    phone.style.setProperty('--tx', tilt.x.toFixed(3));
    phone.style.setProperty('--ty', tilt.y.toFixed(3));

    /* shelf */
    if (state.screen === 'shelf') updateShelf(dt);

    /* playback: progress + 20 s / rev rotation */
    if (state.playing) {
      const dur = curTrack().dur;
      state.progress += dt / dur;
      rot += dt * (TAU / 20);
      if (state.progress >= 1) {
        state.progress = 0;
        nextTrack(true);
      }
    }

    /* tonearm */
    let targetArm;
    if (armDrag.active) targetArm = armDrag.ang;
    else if (state.playing) targetArm = ARM.START + state.progress * ARM.SPAN;
    else targetArm = ARM.REST;
    const f = armDrag.active ? Math.min(1, dt * 40) : Math.min(1, dt * 13);
    armAngle += (targetArm - armAngle) * f;
    if (!armDrag.active && Math.abs(targetArm - armAngle) < 0.01) armAngle = targetArm;
    applyArm();

    /* vinyl */
    if (phone.dataset.screen === 'player') renderVinyl(tSec);

    /* widget progress */
    if (phone.dataset.screen === 'home') {
      const t = curTrack();
      $('#wwTime').textContent = fmt(state.progress * t.dur) + ' / ' + fmt(t.dur);
      $('#wwProgress').style.width = (state.progress * 100).toFixed(1) + '%';
    }

    requestAnimationFrame(frame);
  }

  /* ============================================================
     INIT
     ============================================================ */
  function init() {
    fit();
    state.album = ALBUMS[0];
    buildShelf();
    ambLayers[0].style.background = ambientCSS(ALBUMS[0]);
    ambLayers[0].style.opacity = '1';
    ambLayers[1].style.opacity = '0';
    try {
      updateAlbumUI();
      syncPlayingUI();
      setTheme('ambient', { silent: true });
      buildThemeList();
      const rt = armPoint(ARM.tipLocal, ARM.REST);
      needleHint.style.left = rt.x.toFixed(1) + 'px';
      needleHint.style.top = rt.y.toFixed(1) + 'px';
      armAngle = ARM.REST;
      applyArm();
    } catch (e) { if (window.console) console.warn('[init]', e); }
    window.__MDV = { state, shelf, armDrag, setMaterial, setTheme, openSleeve, rebuildVinyl, get armAngle() { return armAngle; }, get rot() { return rot; } };
    requestAnimationFrame(function (t) { lastT = t; requestAnimationFrame(frame); });
    loadAssets().then(() => { try { rebuildVinyl(); } catch (e) { } });
  }
  init();
})();
