/* Меридиан — логика прибора. */

import {
  localSolarDay,
  sunPosition,
  moonPhase,
  moonPhaseName,
  startOfLocalDay,
  timeZoneOffset,
} from './astro.js';

const STORE_KEY = 'meridian.v1';
const JERUSALEM = { lat: 31.769, lon: 35.2163, name: 'ИЕРУСАЛИМ' };
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jerusalem';

const BANDS = [
  { id: 'time', label: 'ВРЕМЯ' },
  { id: 'sky', label: 'НЕБО' },
  { id: 'notes', label: 'ЗАПИСИ' },
  { id: 'rhythm', label: 'РИТМ' },
];

const state = {
  band: 0,
  dial: 0,
  coords: { ...JERUSALEM },
  notes: [],
  bpm: 84,
  playing: false,
  reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
};

/* ---------- Хранилище ---------- */

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.coords && Number.isFinite(data.coords.lat) && Number.isFinite(data.coords.lon)) {
      state.coords = { lat: data.coords.lat, lon: data.coords.lon };
    }
    if (Array.isArray(data.notes)) {
      state.notes = data.notes.filter((n) => n && typeof n.text === 'string' && Number.isFinite(n.t));
    }
    if (Number.isFinite(data.bpm)) state.bpm = clamp(data.bpm, 40, 208);
  } catch {
    /* повреждённое хранилище — начинаем с чистого листа */
  }
}

function save() {
  try {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        coords: { lat: state.coords.lat, lon: state.coords.lon },
        notes: state.notes.slice(0, 200),
        bpm: state.bpm,
      })
    );
  } catch {
    /* приватный режим — просто не сохраняем */
  }
}

/* ---------- Утилиты ---------- */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const fmtTime = (ms) =>
  new Intl.DateTimeFormat('ru-RU', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));

const fmtClockParts = (ms) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '00';
  return { h: get('hour'), m: get('minute'), s: get('second') };
};

const fmtDate = (ms) => {
  const parts = new Intl.DateTimeFormat('ru-RU', {
    timeZone: TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('weekday')} · ${get('day')} ${get('month')} ${get('year')}`;
};

const localParts = (ms) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (t) => +parts.find((p) => p.type === t).value;
  return { y: get('year'), m: get('month'), d: get('day') };
};

function dayOfYear(ms) {
  const { y, m, d } = localParts(ms);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1;
}

function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function humanSpan(ms) {
  const total = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} мин`;
  return `${h} ч ${String(m).padStart(2, '0')} мин`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const placeLabel = () =>
  Math.abs(state.coords.lat - JERUSALEM.lat) < 0.3 && Math.abs(state.coords.lon - JERUSALEM.lon) < 0.3
    ? JERUSALEM.name
    : 'ТОЧКА НАБЛЮДЕНИЯ';

/* ---------- Астрономия для текущего момента ---------- */

function dayContext(now) {
  const { lat, lon } = state.coords;
  return localSolarDay(now, TZ, lat, lon);
}

/* ---------- Звук ---------- */

let audioCtx = null;
function audio() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function detentClick() {
  const ctx = audio();
  if (!ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(1750, t);
  osc.frequency.exponentialRampToValueAtTime(900, t + 0.02);
  gain.gain.setValueAtTime(0.02, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.04);
}

function haptic(ms = 8) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

/* ---------- Метроном ---------- */

const metro = {
  nextTime: 0,
  beat: 0,
  timer: null,
  accented: false,
};

function metroClick(when, accent) {
  const ctx = audio();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'square';
  osc.frequency.setValueAtTime(accent ? 1500 : 1000, when);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(accent ? 0.12 : 0.08, when + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
  osc.connect(gain).connect(ctx.destination);
  osc.start(when);
  osc.stop(when + 0.06);
}

function scheduleMetro() {
  const ctx = audio();
  if (!ctx || !state.playing) return;
  const spb = 60 / state.bpm;
  while (metro.nextTime < ctx.currentTime + 0.12) {
    const accent = metro.beat % 4 === 0;
    metroClick(metro.nextTime, accent);
    const beatIndex = metro.beat;
    const delay = (metro.nextTime - ctx.currentTime) * 1000;
    setTimeout(() => paintBeat(beatIndex % 4), Math.max(0, delay));
    metro.nextTime += spb;
    metro.beat += 1;
  }
}

function startMetro() {
  const ctx = audio();
  if (!ctx) return;
  state.playing = true;
  metro.beat = 0;
  metro.nextTime = ctx.currentTime + 0.08;
  metro.timer = setInterval(scheduleMetro, 25);
  scheduleMetro();
  updatePlayUI();
}

function stopMetro() {
  state.playing = false;
  clearInterval(metro.timer);
  metro.timer = null;
  document.querySelectorAll('.beat').forEach((b) => b.classList.remove('is-on'));
  updatePlayUI();
}

function paintBeat(i) {
  const dots = document.querySelectorAll('.beat');
  if (dots.length) dots.forEach((d, idx) => d.classList.toggle('is-on', idx === i));

  const swing = document.getElementById('pendulumSwing');
  if (!swing) return;
  if (i < 0) {
    swing.style.transitionDuration = '320ms';
    swing.style.transform = 'rotate(0deg)';
    return;
  }
  swing.style.transitionDuration = `${(60 / state.bpm).toFixed(2)}s`;
  swing.style.transform = `rotate(${i === 0 || i % 2 === 0 ? 17 : -17}deg)`;
}

function updatePlayUI() {
  const btn = document.getElementById('playBtn');
  if (btn) {
    btn.textContent = state.playing ? 'Стоп' : 'Пуск';
    btn.classList.toggle('ink-btn--solid', !state.playing);
  }
  const swing = document.getElementById('pendulumSwing');
  if (swing && state.playing) swing.style.transitionDuration = `${(60 / state.bpm).toFixed(2)}s`;
  if (!state.playing) paintBeat(-1);
}

/* ---------- Полоса: время ---------- */

function renderTime() {
  const now = Date.now();
  const { h, m, s } = fmtClockParts(now);
  const doy = dayOfYear(now);
  const year = localParts(now).y;
  const total = isLeap(year) ? 366 : 365;
  const day = dayContext(now);
  const dayStart = startOfLocalDay(now, TZ);
  const pct = (t) => (((t - dayStart) / 86400000) * 100).toFixed(2);
  const offset = timeZoneOffset(now, TZ) / 3600000;
  const offsetText = `UTC${offset >= 0 ? '+' : '−'}${Math.abs(offset) % 1 ? Math.abs(offset).toFixed(1) : Math.abs(offset)}`;

  let footText;
  if (day.sunset && now > day.sunset) {
    const tomorrow = dayContext(now + 86400000);
    footText = tomorrow.sunrise ? `до восхода ${humanSpan(tomorrow.sunrise - now)}` : 'полярная ночь';
  } else if (day.sunrise && now < day.sunrise) {
    footText = `до восхода ${humanSpan(day.sunrise - now)}`;
  } else if (day.sunset) {
    footText = `до заката ${humanSpan(day.sunset - now)}`;
  } else {
    footText = 'солнце над горизонтом';
  }

  const bar =
    day.sunrise && day.sunset
      ? `<div class="daybar" role="img" aria-label="Световой день с ${fmtTime(day.sunrise)} до ${fmtTime(day.sunset)}">
          <span class="daybar__lit" style="left:${pct(day.sunrise)}%;width:${(pct(day.sunset) - pct(day.sunrise)).toFixed(2)}%"></span>
          <span class="daybar__now" style="left:${clamp((now - dayStart) / 86400000 * 100, 0, 100).toFixed(2)}%"></span>
          <span class="daybar__mark" style="left:${pct(day.sunrise)}%">${fmtTime(day.sunrise)}</span>
          <span class="daybar__mark" style="left:${pct(day.sunset)}%">${fmtTime(day.sunset)}</span>
        </div>`
      : '';

  return `
    <div class="time">
      <div class="time__clock">
        <span class="time__hm" id="clockHM">${h}:${m}</span>
        <span class="time__sec" id="clockSec">${s}</span>
      </div>
      <p class="time__date" id="clockDate" data-day="${localParts(now).d}">${esc(fmtDate(now))}</p>
      <p class="time__zone">${esc(placeLabel())} · пояс ${esc(offsetText)}</p>
      <div class="time__day">
        <div class="time__daycap"><span>световой день</span><b>${day.sunrise && day.sunset ? humanSpan(day.sunset - day.sunrise) : '—'}</b></div>
        ${bar}
      </div>
      <div class="time__foot">
        <span class="time__dot" aria-hidden="true"></span>
        <span id="dayFoot">${esc(footText)}</span>
        <span style="margin-left:auto;font-family:var(--font-mono);font-size:9px;color:var(--ink-faint)">день ${doy}/${total}</span>
      </div>
    </div>`;
}

function tickTime() {
  if (BANDS[state.band].id !== 'time') return;
  const now = Date.now();
  const { h, m, s } = fmtClockParts(now);
  const hm = document.getElementById('clockHM');
  const sec = document.getElementById('clockSec');
  if (hm) hm.textContent = `${h}:${m}`;
  if (sec) sec.textContent = s;
  const dateEl = document.getElementById('clockDate');
  if (dateEl && dateEl.dataset.day !== String(localParts(now).d)) {
    dateEl.dataset.day = String(localParts(now).d);
    rerender();
  }
}

/* ---------- Полоса: небо ---------- */

function moonGlyph(phase, size = 30) {
  const r = 11;
  const c = 15;
  const th = 2 * Math.PI * phase;
  const rx = Math.abs(Math.cos(th)) * r;
  const sweepOuter = phase < 0.5 ? 1 : 0;
  let sweepInner;
  if (phase < 0.25) sweepInner = 0;
  else if (phase < 0.5) sweepInner = 1;
  else if (phase < 0.75) sweepInner = 0;
  else sweepInner = 1;

  const lit =
    rx < 0.15
      ? `<circle cx="${c}" cy="${c}" r="${r}" fill="var(--ink)" opacity="0.85"/>`
      : `<path d="M ${c} ${c - r} A ${r} ${r} 0 0 ${sweepOuter} ${c} ${c + r} A ${rx.toFixed(2)} ${r} 0 0 ${sweepInner} ${c} ${c - r} Z" fill="var(--ink)" opacity="0.85"/>`;

  return `<svg viewBox="0 0 30 30" width="${size}" height="${size}" aria-hidden="true">
    <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="rgba(36,37,29,0.22)" stroke-width="1"/>
    ${lit}
  </svg>`;
}

function skyChart(now, day) {
  const W = 340;
  const H = 118;
  const left = 8;
  const right = 332;
  const top = 8;
  const altMax = 90;
  const altMin = -20;

  const dayStart = startOfLocalDay(now, TZ);
  const x = (t) => left + clamp((t - dayStart) / 86400000, 0, 1) * (right - left);
  const y = (alt) => top + ((altMax - alt) / (altMax - altMin)) * (H - top - 10);
  const horizonY = y(0);

  const { lat, lon } = state.coords;
  const pts = [];
  for (let i = 0; i <= 96; i += 1) {
    const t = dayStart + (i / 96) * 86400000;
    pts.push([x(t), y(sunPosition(t, lat, lon).altitude)]);
  }

  const curve = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join(' ');
  const area = `${curve} L ${right} ${horizonY.toFixed(1)} L ${left} ${horizonY.toFixed(1)} Z`;

  const cur = sunPosition(now, lat, lon);
  const nowX = x(now);
  const nowY = y(cur.altitude);
  const above = cur.altitude > 0;

  const sunMark = above
    ? `<circle cx="${nowX.toFixed(1)}" cy="${nowY.toFixed(1)}" r="9" fill="var(--amber)" opacity="0.16"/>
       <circle cx="${nowX.toFixed(1)}" cy="${nowY.toFixed(1)}" r="4" fill="var(--amber)" stroke="var(--paper)" stroke-width="1.4"/>`
    : '';

  const rise = day.sunrise ? `<circle cx="${x(day.sunrise).toFixed(1)}" cy="${horizonY.toFixed(1)}" r="2.4" fill="var(--brass-d)"/>` : '';
  const set = day.sunset ? `<circle cx="${x(day.sunset).toFixed(1)}" cy="${horizonY.toFixed(1)}" r="2.4" fill="var(--brass-d)"/>` : '';

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Высота солнца в течение дня">
    <defs>
      <linearGradient id="sunFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--amber)" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="var(--amber)" stop-opacity="0.02"/>
      </linearGradient>
      <clipPath id="dayClip"><rect x="0" y="0" width="${W}" height="${horizonY.toFixed(1)}"/></clipPath>
      <clipPath id="plotClip"><rect x="0" y="0" width="${W}" height="${H}"/></clipPath>
    </defs>
    <g clip-path="url(#plotClip)">
    <line x1="${left}" y1="${horizonY.toFixed(1)}" x2="${right}" y2="${horizonY.toFixed(1)}" stroke="rgba(36,37,29,0.28)" stroke-width="1" stroke-dasharray="2 3"/>
    <path d="${area}" fill="url(#sunFill)" clip-path="url(#dayClip)"/>
    <path d="${curve}" fill="none" stroke="rgba(36,37,29,0.5)" stroke-width="1.2" stroke-linejoin="round"/>
    <line x1="${nowX.toFixed(1)}" y1="${top}" x2="${nowX.toFixed(1)}" y2="${horizonY.toFixed(1)}" stroke="rgba(176,68,42,0.35)" stroke-width="1" stroke-dasharray="2 3"/>
    ${rise}${set}${sunMark}
    </g>
  </svg>`;
}

function renderSky() {
  const now = Date.now();
  const day = dayContext(now);
  const { lat, lon } = state.coords;
  const cur = sunPosition(now, lat, lon);
  const moon = moonPhase(now);

  const dayLen = day.sunrise && day.sunset ? humanSpan(day.sunset - day.sunrise) : '—';
  const statusLine =
    cur.altitude > 0
      ? `высота ${cur.altitude.toFixed(0)}° · азимут ${cur.azimuth.toFixed(0)}°`
      : `солнце под горизонтом · ${Math.abs(cur.altitude).toFixed(0)}° ниже`;

  return `
    <div class="sky">
      <p class="view-title">Солнце сегодня</p>
      <div class="sky__chart">${skyChart(now, day)}</div>
      <div class="sky__axis" aria-hidden="true"><span>00:00</span><span>12:00</span><span>24:00</span></div>
      <div class="sky__now">
        <span class="sky__nowlbl">сейчас</span>
        <span class="sky__nownum">${esc(statusLine)}</span>
      </div>
      <div class="stat-grid">
        <div class="stat"><span class="stat__k">Восход</span><span class="stat__v">${day.sunrise ? fmtTime(day.sunrise) : '—'}</span></div>
        <div class="stat"><span class="stat__k">Закат</span><span class="stat__v">${day.sunset ? fmtTime(day.sunset) : '—'}</span></div>
        <div class="stat"><span class="stat__k">Полдень</span><span class="stat__v">${fmtTime(day.noon)}</span></div>
        <div class="stat"><span class="stat__k">Светло</span><span class="stat__v">${dayLen}</span></div>
      </div>
      <div class="sky__moon">
        <span class="sky__moonglyph">${moonGlyph(moon.phase)}</span>
        <span class="sky__moontext">
          <p class="sky__moonname">${esc(moonPhaseName(moon.phase))}</p>
          <p class="sky__moondet">${Math.round(moon.illumination * 100)}% диска · возраст ${moon.age.toFixed(0)} сут</p>
        </span>
      </div>
    </div>`;
}

/* ---------- Полоса: записи ---------- */

function renderNotes() {
  const items = state.notes
    .slice()
    .sort((a, b) => b.t - a.t)
    .map(
      (n) => `<li class="note" data-id="${esc(n.id)}">
        <span class="note__time">${fmtTime(n.t)}</span>
        <span class="note__text">${esc(n.text)}</span>
        <button class="note__del" type="button" aria-label="Удалить запись">×</button>
      </li>`
    )
    .join('');

  const empty = `<div class="notes__empty">
      <div class="notes__hint">
        <svg viewBox="0 0 60 44" fill="none" aria-hidden="true">
          <path d="M6 34c8-1 13-6 17-12" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
          <path d="M23 22l-1 7 7-2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
          <rect x="31" y="8" width="22" height="28" rx="2" stroke="currentColor" stroke-width="1.2" stroke-dasharray="3 3"/>
        </svg>
        <span>чистый лист</span>
        <p>Всё, что стоит запомнить за день, помещается в одну строку.</p>
      </div>
    </div>`;

  return `
    <div class="notes">
      <form class="notes__form" id="noteForm" autocomplete="off">
        <input class="notes__input" id="noteInput" type="text" maxlength="280" placeholder="Что запомнить?" aria-label="Новая запись" />
        <button class="ink-btn" type="submit">Записать</button>
      </form>
      ${state.notes.length ? `<ul class="notes__list">${items}</ul>` : empty}
    </div>`;
}

function wireNotes() {
  const form = document.getElementById('noteForm');
  const input = document.getElementById('noteInput');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }
      state.notes.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, t: Date.now(), text });
      save();
      rerender();
      const fresh = document.getElementById('noteInput');
      if (fresh) fresh.focus();
    });
  }
  document.querySelectorAll('.note__del').forEach((btn) => {
    btn.addEventListener('click', () => {
      const li = btn.closest('.note');
      state.notes = state.notes.filter((n) => n.id !== li.dataset.id);
      save();
      rerender();
    });
  });
}

/* ---------- Полоса: ритм ---------- */

function tempoName(bpm) {
  if (bpm < 60) return 'ларго';
  if (bpm < 76) return 'адажио';
  if (bpm < 108) return 'анданте';
  if (bpm < 120) return 'модерато';
  if (bpm < 168) return 'аллегро';
  return 'престо';
}

function renderRhythm() {
  const dots = [0, 1, 2, 3]
    .map((i) => `<span class="beat${i === 0 ? ' is-accent' : ''}" aria-hidden="true"></span>`)
    .join('');
  const markerPct = ((state.bpm - 40) / 168) * 100;

  return `
    <div class="rhythm">
      <p class="view-title">Метроном · 4/4</p>
      <div class="rhythm__top">
        <span class="rhythm__bpm" id="bpmView">${state.bpm}</span>
        <span class="rhythm__meta">
          <span class="rhythm__unit">ударов<br>в минуту</span>
          <span class="rhythm__tempo" id="tempoView">${tempoName(state.bpm)}</span>
        </span>
      </div>
      <div class="tempo-scale" aria-hidden="true">
        <div class="tempo-scale__track">
          <span class="tempo-scale__marker" id="bpmMarker" style="left:${markerPct.toFixed(2)}%"></span>
        </div>
        <div class="tempo-scale__nums"><span>40</span><span>80</span><span>120</span><span>160</span><span>208</span></div>
      </div>
      <div class="pendulum" aria-hidden="true">
        <span class="pendulum__pivot"></span>
        <span class="pendulum__swing" id="pendulumSwing">
          <span class="pendulum__arm"></span>
          <span class="pendulum__weight"></span>
        </span>
      </div>
      <div class="beats" id="beats">${dots}</div>
      <div class="rhythm__controls">
        <button class="ink-btn" type="button" id="bpmDown" aria-label="Медленнее">−</button>
        <button class="ink-btn" type="button" id="bpmUp" aria-label="Быстрее">+</button>
        <button class="ink-btn" type="button" id="tapBtn">Тап</button>
        <button class="ink-btn ink-btn--solid rhythm__play" type="button" id="playBtn">Пуск</button>
      </div>
    </div>`;
}

function setBpm(next) {
  state.bpm = clamp(Math.round(next), 40, 208);
  save();
  const bpmEl = document.getElementById('bpmView');
  const tempoEl = document.getElementById('tempoView');
  if (bpmEl) bpmEl.textContent = state.bpm;
  if (tempoEl) tempoEl.textContent = tempoName(state.bpm);
  const marker = document.getElementById('bpmMarker');
  if (marker) marker.style.left = `${(((state.bpm - 40) / 168) * 100).toFixed(2)}%`;
  if (state.playing) {
    metro.nextTime = (audio()?.currentTime ?? 0) + 0.05;
  }
}

let tapTimes = [];

function wireRhythm() {
  const play = document.getElementById('playBtn');
  if (play) play.addEventListener('click', () => (state.playing ? stopMetro() : startMetro()));

  const hold = (btn, delta) => {
    if (!btn) return;
    let timer = null;
    let repeat = null;
    const step = () => setBpm(state.bpm + delta);
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      step();
      timer = setTimeout(() => {
        repeat = setInterval(step, 70);
      }, 380);
    });
    const clear = () => {
      clearTimeout(timer);
      clearInterval(repeat);
      timer = repeat = null;
    };
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, clear));
    btn.addEventListener('click', (e) => e.preventDefault());
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        step();
      }
    });
  };

  hold(document.getElementById('bpmDown'), -1);
  hold(document.getElementById('bpmUp'), 1);

  const tap = document.getElementById('tapBtn');
  if (tap) {
    tap.addEventListener('click', () => {
      const now = performance.now();
      tapTimes = tapTimes.filter((t) => now - t < 2200);
      tapTimes.push(now);
      if (tapTimes.length >= 2) {
        const spans = [];
        for (let i = 1; i < tapTimes.length; i += 1) spans.push(tapTimes[i] - tapTimes[i - 1]);
        const avg = spans.reduce((a, b) => a + b, 0) / spans.length;
        setBpm(60000 / avg);
      }
    });
  }
  updatePlayUI();
}

/* ---------- Рендер полосы ---------- */

const VIEW_PADDING = {
  time: renderTime,
  sky: renderSky,
  notes: renderNotes,
  rhythm: renderRhythm,
};

function rerender() {
  const view = document.getElementById('view');
  if (!view) return;
  const band = BANDS[state.band];
  view.innerHTML = VIEW_PADDING[band.id]();
  view.style.animation = 'none';
  void view.offsetWidth;
  view.style.animation = state.reduced ? '' : 'view-in 0.22s var(--ease)';
  if (band.id === 'notes') wireNotes();
  if (band.id === 'rhythm') wireRhythm();
  updateStatus();
}

function updateStatus() {
  const band = BANDS[state.band];
  const left = document.getElementById('statusBand');
  const right = document.getElementById('statusPlace');
  if (left) {
    left.textContent = band.id === 'notes' && state.notes.length ? `${band.label} · ${state.notes.length}` : band.label;
  }
  if (right) {
    const ns = state.coords.lat >= 0 ? 'С' : 'Ю';
    const ew = state.coords.lon >= 0 ? 'В' : 'З';
    right.textContent = `${Math.abs(state.coords.lat).toFixed(2)}° ${ns} · ${Math.abs(state.coords.lon).toFixed(2)}° ${ew}`;
  }
  document.querySelectorAll('.dial__label').forEach((el, i) => {
    const active = i === state.band;
    el.classList.toggle('is-active', active);
    el.setAttribute('aria-pressed', String(active));
  });
  const roller = document.getElementById('roller');
  if (roller) {
    roller.setAttribute('aria-valuenow', String(state.band));
    roller.setAttribute('aria-valuetext', band.label.toLowerCase());
  }
}

/* ---------- Шкала ---------- */

const dial = {
  el: null,
  needle: null,
  knurl: null,
  dragging: false,
  startX: 0,
  startVal: 0,
  raf: null,
};

function setDialValue(v, animate = true) {
  state.dial = clamp(v, 0, BANDS.length - 1);
  const pct = 12.5 + (state.dial / (BANDS.length - 1)) * 75;
  if (dial.needle) {
    dial.needle.style.transition = animate ? '' : 'none';
    dial.needle.style.left = `${pct}%`;
  }
  if (dial.knurl) {
    dial.knurl.style.backgroundPosition = `${(-state.dial * 26).toFixed(1)}px 0`;
  }
}

function commitBand(index, { silent = false } = {}) {
  const next = clamp(index, 0, BANDS.length - 1);
  if (next === state.band) {
    setDialValue(next);
    return;
  }
  state.band = next;
  if (state.band !== 3 && state.playing) stopMetro();
  rerender();
  if (!silent) {
    detentClick();
    haptic();
  }
}

function animateDialTo(target) {
  if (dial.raf) cancelAnimationFrame(dial.raf);
  const from = state.dial;
  const delta = target - from;
  if (Math.abs(delta) < 0.001 || state.reduced) {
    setDialValue(target);
    return;
  }
  const start = performance.now();
  const dur = 200;
  const frame = (t) => {
    const k = clamp((t - start) / dur, 0, 1);
    const eased = 1 - Math.pow(1 - k, 3);
    setDialValue(from + delta * eased);
    if (k < 1) dial.raf = requestAnimationFrame(frame);
    else dial.raf = null;
  };
  dial.raf = requestAnimationFrame(frame);
}

function wireDial() {
  dial.el = document.getElementById('roller');
  dial.needle = document.getElementById('needle');
  dial.knurl = dial.el?.querySelector('.dial__knurl');
  if (!dial.el) return;

  setDialValue(state.band, false);

  dial.el.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    dial.dragging = true;
    dial.startX = e.clientX;
    dial.startVal = state.dial;
    dial.el.classList.add('is-drag');
    dial.needle?.classList.add('is-dragging');
    dial.el.setPointerCapture(e.pointerId);
  });

  dial.el.addEventListener('pointermove', (e) => {
    if (!dial.dragging) return;
    const dx = dial.startX - e.clientX;
    const next = clamp(dial.startVal + dx / 165, 0, BANDS.length - 1);
    state.dial = next;
    setDialValue(next, false);
  });

  const end = (e) => {
    if (!dial.dragging) return;
    dial.dragging = false;
    dial.el.classList.remove('is-drag');
    dial.needle?.classList.remove('is-dragging');
    const target = Math.round(state.dial);
    commitBand(target);
    animateDialTo(target);
    if (e.pointerId !== undefined && dial.el.hasPointerCapture?.(e.pointerId)) {
      dial.el.releasePointerCapture(e.pointerId);
    }
  };

  dial.el.addEventListener('pointerup', end);
  dial.el.addEventListener('pointercancel', end);

  dial.el.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      commitBand(state.band + 1);
      animateDialTo(state.band);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      commitBand(state.band - 1);
      animateDialTo(state.band);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commitBand(0);
      animateDialTo(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      commitBand(BANDS.length - 1);
      animateDialTo(BANDS.length - 1);
    }
  });

  document.querySelectorAll('.dial__label').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.band);
      commitBand(idx);
      animateDialTo(idx);
    });
  });
}

/* ---------- Свайп по экрану ---------- */

function wireSwipe() {
  const screen = document.querySelector('.screen');
  if (!screen) return;
  let x0 = null;
  let y0 = null;
  screen.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    x0 = e.clientX;
    y0 = e.clientY;
  });
  screen.addEventListener('pointerup', (e) => {
    if (x0 === null) return;
    const dx = e.clientX - x0;
    const dy = e.clientY - y0;
    x0 = y0 = null;
    if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      const next = clamp(state.band + (dx < 0 ? 1 : -1), 0, BANDS.length - 1);
      commitBand(next);
      animateDialTo(next);
    }
  });
}

/* ---------- Клавиатура ---------- */

function wireKeys() {
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA';

    if (e.key === 'Escape') {
      closeSheet();
      return;
    }
    if (typing) return;

    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const next = clamp(state.band + dir, 0, BANDS.length - 1);
      commitBand(next);
      animateDialTo(next);
    } else if (/^[1-4]$/.test(e.key)) {
      const idx = Number(e.key) - 1;
      commitBand(idx);
      animateDialTo(idx);
    } else if (e.key === ' ' && BANDS[state.band].id === 'rhythm') {
      e.preventDefault();
      state.playing ? stopMetro() : startMetro();
    }
  });
}

/* ---------- Лист «О приборе» ---------- */

let lastFocus = null;

function openSheet() {
  const sheet = document.getElementById('sheet');
  if (!sheet) return;
  lastFocus = document.activeElement;
  document.getElementById('latInput').value = state.coords.lat.toFixed(4);
  document.getElementById('lonInput').value = state.coords.lon.toFixed(4);
  document.getElementById('tzNote').textContent = `Часовой пояс: ${TZ.replace('_', ' ')} · по системным настройкам`;
  sheet.hidden = false;
  document.body.style.overflow = 'hidden';
  document.getElementById('sheetTitle').focus?.();
}

function closeSheet() {
  const sheet = document.getElementById('sheet');
  if (!sheet || sheet.hidden) return;
  sheet.hidden = true;
  document.body.style.overflow = '';
  if (lastFocus?.focus) lastFocus.focus();
}

function wireSheet() {
  document.getElementById('aboutBtn')?.addEventListener('click', openSheet);
  document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', closeSheet));

  document.getElementById('coordsForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const lat = Number(document.getElementById('latInput').value);
    const lon = Number(document.getElementById('lonInput').value);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 89.9 || Math.abs(lon) > 179.9) {
      document.getElementById('tzNote').textContent = 'Проверьте координаты: широта до ±89,9, долгота до ±179,9';
      return;
    }
    state.coords = { lat, lon };
    save();
    rerender();
    closeSheet();
  });
}

/* ---------- Запуск ---------- */

function init() {
  load();
  rerender();
  wireDial();
  wireSwipe();
  wireKeys();
  wireSheet();

  setInterval(tickTime, 1000);
  setInterval(() => {
    const id = BANDS[state.band].id;
    if (id === 'sky') rerender();
  }, 30000);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.playing) stopMetro();
    if (!document.hidden) rerender();
  });
}

init();
