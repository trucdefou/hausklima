// Language of the texts and small shared functions

const LANGS = Object.keys(I18N);

// Choices kept in this browser. They are lost, without failing, where storage is blocked
function remembered(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function remember(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }

function initialLang() {
  const i = remembered('lang');
  if (LANGS.includes(i)) return i;
  for (const l of navigator.languages || [navigator.language]) {
    const short = (l || '').slice(0, 2).toLowerCase();
    if (LANGS.includes(short)) return short;
  }
  return 'es';
}
let lang = initialLang();

function t(key, params = {}) {
  const txt = I18N[lang][key] ?? I18N.es[key] ?? key;
  return txt.replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');
}

const $ = s => document.querySelector(s);

// Chart palettes, chosen in the theme menu and kept in this browser. Always 8 colors of 6 digits (some charts append
// the opacity), in this order: neighbors are the most distinct. 'balanced' and 'vivid' are validated for color-vision
// deficiency on both themes; 'classic' is the one of the first version, and its red and green are hard to tell apart.
const PALETTES = {
  classic: { light: ['#5856d6', '#e55353', '#2eb85c', '#f9b115', '#3399ff', '#9c27b0', '#e83e8c', '#20c997'] },
  balanced: { light: ['#1e9dc8', '#d0457c', '#63a402', '#7e68e3', '#a35e16', '#3774b5', '#228653', '#bc71ab'] },
  vivid: { light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
           dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'] },
};
const DEFAULT_PALETTE = 'classic';
let COLORS = PALETTES[DEFAULT_PALETTE].light;   // the chosen palette on the current theme
const OUTDOOR_COLOR = '#8a93a2';
const DAY = 864e5;
const TABS = ['panel', 'temperatures', 'windows', 'plan', 'thermostats', 'plants', 'planthistory', 'encyclopedia', 'power', 'powerhistory', 'powerperiods', 'climate', 'energy', 'readings', 'water', 'periods', 'settings'];
// Dial positions: 0, ❄ (0.5, frost protection) and from 1 to 5 in half points
const LEVEL_MARKS = [0, 0.5, 1, 2, 3, 4, 5];   // those carrying a number (or ❄) on the scale
const FROST = 0.5;
const FROST_ICON = '\uf16a';                  // cil-snowflake in the CoreUI icon font
// Level for display: in HTML the snowflake is an icon; in plain text (tooltip) the word is used
function fmtLevel(n, html = true) {
  n = Number(n);
  if (n === FROST) return html ? `<i class="cil-snowflake" title="${esc(t('thermo.frost'))}" aria-label="${esc(t('thermo.frost'))}"></i>` : t('thermo.frost');
  return num(n, Number.isInteger(n) ? 0 : 1);
}

let state = { sensors: [], outdoor: {}, plants: [], plant_species: [], plant_sensors: [], plugs: [] };
let colorDe = { outdoor: OUTDOOR_COLOR };
let windowList = [];
let temperaturesLoaded = false;
let tableRows = [], idxTable = {};
let pendingPlace = null;
const charts = {};
const modal = coreui.Modal.getOrCreateInstance($('#dlg'));
const modalReading = coreui.Modal.getOrCreateInstance($('#dlg-reading'));
const modalThermo = coreui.Modal.getOrCreateInstance($('#dlg-thermo'));
let signatureWindows = null;
const sidebar = () => coreui.Sidebar.getOrCreateInstance($('#sidebar'));

const pad = n => String(n).padStart(2, '0');
const isoLocal = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const dateInput = d => isoLocal(d).slice(0, 10);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, dec = 1) => (v === '' || v == null || isNaN(v)) ? '–'
  : Number(v).toLocaleString(lang, { minimumFractionDigits: dec, maximumFractionDigits: dec });
const whole = n => Number(n).toLocaleString(lang);
// Dates always in German format (DD.MM.YYYY, 24 h), regardless of the language
const fmtDate = d => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
const fmtDay = day => day ? fmtDate(new Date(day + 'T12:00:00')) : '';   // from YYYY-MM-DD
const fmtDayMonth = d => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`;
const fmtTime24 = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmtDateTime = s => { if (!s) return ''; const d = new Date(s); return `${fmtDate(d)} ${fmtTime24(d)}`; };
function minutesText(min) {
  min = Math.max(0, Math.round(min));
  return min < 60 ? t('t.min', { n: min }) : t('t.hmin', { h: Math.floor(min / 60), m: pad(min % 60) });
}
const durationText = (a, b) => minutesText(((b ? new Date(b) : new Date()) - new Date(a)) / 6e4);
function agoText(s) {
  const min = Math.round((Date.now() - new Date(s)) / 6e4);
  if (min < 1) return t('t.recent');
  if (min < 60 * 24) return t('t.ago', { x: minutesText(min) });
  return t('t.ago', { x: t('t.days', { n: Math.floor(min / 1440) }) });
}
// "Live" versions: they return a <span> that updateLiveTimes() refreshes without reloading the page
// Stopwatch for what is still open: m:ss, or h:mm:ss from one hour on
function stopwatch(a) {
  const sec = Math.max(0, Math.floor((Date.now() - new Date(a)) / 1000));
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, ss = pad(sec % 60);
  return h ? `${h}:${pad(m)}:${ss}` : `${m}:${ss}`;
}
const duration = (a, b) => b ? durationText(a, b)
  : `<span class="tabular" data-live="dur" data-since="${esc(a)}">${stopwatch(a)}</span>`;
const ago = s => `<span data-live="ago" data-since="${esc(s)}">${agoText(s)}</span>`;
function updateLiveTimes() {
  for (const el of document.querySelectorAll('[data-live]')) {
    const txt = el.dataset.live === 'dur' ? stopwatch(el.dataset.since) : agoText(el.dataset.since);
    if (el.textContent !== txt) el.textContent = txt;
  }
}
// Place name in the active language (old configurations only have "name")
const placeName = () => state.place?.names?.[lang] || state.place?.name || '';

function nameOf(id) {
  if (id === 'outdoor') return t('outdoor');
  const plug = (state.plugs || []).find(p => p.id === id);   // plugs share the outage log with the sensors
  if (plug) return plug.name;
  const contact = (state.window_sensors || []).find(c => c.id === id);
  if (contact) return contact.name || `${t('contact.window')} · ${contact.room ? nameOf(contact.room) : id.slice(-4)}`;
  return state.sensors.find(s => s.id === id)?.configured_name || `${t('sensor')} ${id.slice(-4)}`;
}
const isManual = id => !!state.sensors.find(s => s.id === id)?.manual;
const manual_sensors = () => state.sensors.filter(s => s.manual);
const point = id => `<span class="point" style="background:${colorDe[id] || '#999'}"></span>`;

function weather(c) {
  const f = (icon, key) => `<i class="${icon}"></i> ${t(key)}`;
  if (c == null) return '';
  if (c === 0) return f('cil-sun', 'w.0');
  if (c === 1) return f('cil-sun', 'w.1');
  if (c === 2) return f('cil-cloudy', 'w.2');
  if (c === 3) return f('cil-cloud', 'w.3');
  if (c === 45 || c === 48) return f('cil-blur-linear', 'w.fog');
  if (c >= 51 && c <= 57) return f('cil-rain', 'w.drizzle');
  if (c >= 61 && c <= 67) return f('cil-rain', 'w.rain');
  if (c >= 71 && c <= 77) return f('cil-snowflake', 'w.snow');
  if (c >= 80 && c <= 82) return f('cil-rain', 'w.showers');
  if (c >= 85 && c <= 86) return f('cil-snowflake', 'w.showers_snow');
  if (c >= 95) return f('cil-bolt', 'w.storm');
  return '';
}
