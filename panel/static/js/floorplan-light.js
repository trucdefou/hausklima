// Map of the best places for a plant, on the floor plan of the plants space.
//
// An estimate, not a measurement. For today's date and the latitude of the house, the sun's path gives how much direct
// sun reaches each window, by the way it faces (the north of the plan). Inside a room the light of its own windows
// falls with the distance and the angle to them; walls block the windows of other rooms. The result, in lux of a
// bright hour, is compared with the light range of the species, best at its middle; within 60 cm of a radiator the air
// is dry and hot, so the place scores lower. Outside areas get the open sky. The usual climate of each room (median
// temperature and humidity of two weeks, so a shower doesn't count) is compared with the species' air ranges: a humid
// bathroom suits a fern better than a dry bedroom. The map can be for a species, or for one plant of the house, whose
// current place is then marked and scored.

// What the map is for: '' (a typical house plant), 'species:<id>' or 'plant:<id>'
let planLight = false, planLightPick = '', planClimate = null, planLightResult = null, planLightSeason = 'today';
// The day whose sun the map uses: today, or the middle of a season (northern hemisphere: the solstices and equinoxes)
const SEASON_DAYS = { winter: [11, 21], spring: [2, 20], summer: [5, 21], autumn: [8, 22] };
function lightDate() {
  const d = SEASON_DAYS[planLightSeason];
  return d ? new Date(new Date().getFullYear(), d[0], d[1], 12) : new Date();
}
const LIGHT_CELL = 20;                 // cm: side of a cell of the map
const LIGHT_DIFFUSE = 8000;            // lux at a window from the sky alone, on a bright day
const LIGHT_SUN = 50000;               // lux at a window that faces the sun squarely
const LIGHT_OUTSIDE = 30000;           // lux in the open
const WINDOW_HEIGHT = 130;             // cm, for the share of sky a point sees through a window
const RADIATOR_REACH = 60;             // cm
// A typical house plant, for what is not known
const LIGHT_GENERIC = { light: { min: 2000, max: 20000 }, air_temperature: { min: 15, max: 28 }, air_humidity: { min: 40, max: 70 } };

// Sun over the day for the house's latitude: samples of elevation and azimuth (degrees, azimuth from north clockwise)
function sunPath(lat, date = new Date()) {
  const day = Math.floor((date - new Date(date.getFullYear(), 0, 0)) / DAY);
  const decl = 23.44 * Math.sin(2 * Math.PI * (284 + day) / 365) * Math.PI / 180, phi = lat * Math.PI / 180;
  const out = [];
  for (let hour = 4; hour <= 20; hour += .25) {
    const h = (hour - 12) * 15 * Math.PI / 180;
    const sinEl = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(h);
    if (sinEl <= Math.sin(2 * Math.PI / 180)) continue;   // night, or the sun too low to count
    const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi)) * 180 / Math.PI + 180;
    out.push({ el: Math.asin(sinEl) * 180 / Math.PI, az });
  }
  return out;
}
// Share (0–1) of full direct sun that a window facing this bearing gets over the day: the angle of the sun on the
// window, and the air it crosses when low. Without a north, an average of all directions.
function windowSun(facing, path) {
  if (!path.length) return 0;
  const one = b => path.reduce((sum, s) => {
    const el = s.el * Math.PI / 180, cosIn = Math.cos(el) * Math.cos((s.az - b) * Math.PI / 180);
    return sum + Math.max(0, cosIn) * Math.exp(-.2 / Math.sin(el));
  }, 0) / path.length;
  return facing == null ? [0, 90, 180, 270].reduce((s, b) => s + one(b), 0) / 4 : one(facing);
}
// Light (lux) at a point of a room, in its own coordinates, from the windows of that room
function lightAt(x, y, windows) {
  let lux = 0;
  for (const w of windows) {
    const vx = x - w.cx, vy = y - w.cy, depth = vx * w.nx + vy * w.ny, side = vx * w.dx + vy * w.dy;
    if (depth <= 1) continue;
    // Share of the window's width and height that the point sees
    const across = (Math.atan((side + w.len / 2) / depth) - Math.atan((side - w.len / 2) / depth)) / Math.PI;
    const up = Math.atan(WINDOW_HEIGHT / depth) / (Math.PI / 2);
    lux += w.lux * Math.max(0, across) * up;
  }
  return lux;
}
// A plant that bears more than this (sun or bright light: a fig, a snake plant, aloe, basil, tomato, rose) grows
// better the more light it gets, up to its maximum; the others do best in the middle of their range
const SUN_PLANT_LUX = 30000;
const likesSun = range => range.max > SUN_PLANT_LUX;
// How well a light level suits a range: .7 at its ends and best at its middle (on a log scale), or at its top for a
// plant that likes sun; falling outside it to 0 ten times too dark, or four times too bright
function lightScore(lux, range) {
  if (lux < range.min) return .7 * Math.max(0, 1 - Math.log(range.min / Math.max(lux, 1)) / Math.log(10));
  if (lux > range.max) return .7 * Math.max(0, 1 - Math.log(lux / range.max) / Math.log(4));
  const span = Math.log(range.max / range.min) || 1;
  if (likesSun(range)) return .7 + .3 * Math.log(lux / range.min) / span;
  return 1 - .6 * Math.abs(Math.log(lux / Math.sqrt(range.min * range.max))) / span;
}
// How well the usual climate of a room suits the species: 1 inside both ranges, to 0 at 5 °C or 20 points of humidity
// outside them; the worse of the two counts. Without readings, it does not count.
function climateScore(climate, species) {
  if (!climate) return 1;
  const fit = (v, r, span) => v == null || !r ? 1 : Math.max(0, 1 - Math.max(r.min - v, v - r.max, 0) / span);
  return Math.min(fit(climate.temperature, species.air_temperature, 5), fit(climate.humidity, species.air_humidity, 20));
}
// Red (worse) to yellow to green (better)
function scoreColor(s) {
  const a = [217, 83, 79], b = [240, 173, 78], c = [92, 184, 92];
  const [p, q, k] = s < .5 ? [a, b, s * 2] : [b, c, (s - .5) * 2];
  return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * k)).join(',')})`;
}
const fmtLux = v => v >= 1000 ? `${num(v / 1000, v >= 10000 ? 0 : 1)}k lux` : `${num(v, 0)} lux`;
function distanceToSegment(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy || 1;
  const k = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / len2, 0, 1);
  return Math.hypot(a[0] + dx * k - x, a[1] + dy * k - y);
}

const lightPlant = () => planLightPick.startsWith('plant:') ? (state.plants || []).find(p => p.id === planLightPick.slice(6)) : null;
// The species the map is for, with its ranges; those of a typical house plant for what is not known
function lightSpecies() {
  const id = planLightPick.startsWith('species:') ? planLightPick.slice(8) : lightPlant()?.species;
  const s = (state.plant_species || []).find(x => x.id === id);
  const ranges = Object.fromEntries(Object.keys(LIGHT_GENERIC).map(k => [k, s?.[k]?.min != null ? s[k] : LIGHT_GENERIC[k]]));
  return { ...ranges, name: s ? loc(s.name) : null };
}
const roomClimateUsual = r => planClimate?.[r.sensor] || null;
// What a room gives the map: its windows with their light, its radiators and how its climate suits the species
function roomContext(r, path, species) {
  const outside = isOutside(r), walls = roomWalls(r);
  const windows = outside ? [] : plan.items.filter(i => i.room === r.id && i.kind === 'window').map(i => {
    const wl = walls[i.wall];
    if (!wl) return null;
    const mid = i.at + i.len / 2;
    return { cx: wl.a[0] + wl.dx * mid, cy: wl.a[1] + wl.dy * mid, nx: wl.nx, ny: wl.ny, dx: wl.dx, dy: wl.dy, len: i.len,
             lux: LIGHT_DIFFUSE + LIGHT_SUN * windowSun(wallFacing(wl), path) };
  }).filter(Boolean);
  const radiators = outside ? [] : plan.items.filter(i => i.room === r.id && i.kind === 'radiator').map(i => {
    const wl = walls[i.wall];
    return wl && { a: [wl.a[0] + wl.dx * i.at, wl.a[1] + wl.dy * i.at], b: [wl.a[0] + wl.dx * (i.at + i.len), wl.a[1] + wl.dy * (i.at + i.len)] };
  }).filter(Boolean);
  return { outside, windows, radiators, species, climate: climateScore(roomClimateUsual(r), species) };
}
// The light and the score of a point of a room
function placeScore(x, y, ctx) {
  const lux = ctx.outside ? LIGHT_OUTSIDE : lightAt(x, y, ctx.windows);
  let score = lightScore(lux, ctx.species.light);
  const near = Math.min(Infinity, ...ctx.radiators.map(s => distanceToSegment(x, y, s.a, s.b)));
  if (near < RADIATOR_REACH) score *= .5 + .5 * near / RADIATOR_REACH;
  return { lux, score: score * (.3 + .7 * ctx.climate) };
}
// Where a plant of the house is on the plan: placed there, or shown in its room by its location
function plantPlace(plant) {
  const it = plan.items.find(i => i.kind === 'plant' && i.plant === plant.id) || autoPoints().find(i => i.plant === plant.id);
  return it && planRoom(it.room) ? { room: planRoom(it.room), x: it.x, y: it.y } : null;
}

// The map over every room, under the plants: cells and, in each room, a star on its best place; for one plant, a
// ring on where it is
function htmlLightMap(fs) {
  planLightResult = null;
  if (!planLight || planEditing || planSpace() !== 'plants') return '';
  const path = sunPath(state.place?.lat ?? 50, lightDate()), species = lightSpecies(), contexts = new Map();
  let html = '', house = null;
  for (const r of plan.rooms) {
    const outline = roomOutline(r), ctx = roomContext(r, path, species);
    contexts.set(r.id, ctx);
    let cells = '', best = null;
    for (let y = LIGHT_CELL / 2; y < r.h; y += LIGHT_CELL) {
      for (let x = LIGHT_CELL / 2; x < r.w; x += LIGHT_CELL) {
        if (!insidePoly(outline, x, y)) continue;
        const { lux, score } = placeScore(x, y, ctx);
        if (!best || score > best.score) best = { x, y, score, lux };
        cells += `<rect x="${x - LIGHT_CELL / 2}" y="${y - LIGHT_CELL / 2}" width="${LIGHT_CELL + .5}" height="${LIGHT_CELL + .5}" fill="${scoreColor(score)}"/>`;
      }
    }
    if (!cells) continue;
    if (!house || best.score > house.score) house = { ...best, room: r };
    // A star only where one place stands out: a room with some light, not an even outside area
    const star = !ctx.outside && best.lux >= 50 && best.score > .15 ? `<g class="fp-light-best"><text x="${best.x}" y="${best.y}" dy=".35em" style="font-size:${fs * 1.3}px">★</text>
      <text class="fp-light-lux" x="${best.x}" y="${best.y + fs * 1.3}" style="font-size:${fs * .7}px">≈${fmtLux(best.lux)}</text></g>` : '';
    html += `<g class="fp-light" transform="translate(${r.x} ${r.y})"><g class="fp-light-cells">${cells}</g>${star}</g>`;
  }
  const plant = lightPlant();
  if (plant) {
    const at = plantPlace(plant);
    planLightResult = { plant, house, here: at ? placeScore(at.x, at.y, contexts.get(at.room.id)) : null };
    if (at) html += `<circle class="fp-light-here" cx="${at.room.x + at.x}" cy="${at.room.y + at.y}" r="${fs * 1.6}" style="stroke-width:${fs * .25}px"/>`;
  }
  return html;
}

// The controls in the header of the plan: the switch, what the map is for, and the legend with its notes
function renderLightControls() {
  const shown = planSpace() === 'plants' && !planEditing && plan?.rooms.length > 0;
  $('#fp-light').hidden = !shown;
  $('#fp-light-legend').hidden = !shown || !planLight;
  if (!shown) return;
  const b = $('#fp-light-toggle');
  b.classList.toggle('active', planLight);
  b.setAttribute('aria-pressed', planLight);
  const select = $('#fp-light-species'), season = $('#fp-light-season');
  select.hidden = season.hidden = !planLight;
  if (!planLight) return;
  season.innerHTML = ['today', 'winter', 'spring', 'summer', 'autumn'].map(s =>
    `<option value="${s}" ${s === planLightSeason ? 'selected' : ''}>${esc(t('plan.season_' + s))}</option>`).join('');
  // The plants of the house first, then every species of the encyclopedia
  const option = (value, text) => `<option value="${esc(value)}" ${value === planLightPick ? 'selected' : ''}>${esc(text)}</option>`;
  const plants = (state.plants || []).filter(p => p.id).sort((a, b) => a.name.localeCompare(b.name, lang));
  select.innerHTML = option('', t('plan.light_generic'))
    + (plants.length ? `<optgroup label="${esc(t('plan.light_yours'))}">${plants.map(p => option('plant:' + p.id, p.name)).join('')}</optgroup>` : '')
    + `<optgroup label="${esc(t('plan.light_all'))}">${sortedSpecies().map(s => option('species:' + s.id, loc(s.name))).join('')}</optgroup>`;
  const species = lightSpecies(), range = species.light, res = planLightResult, lines = [];
  if (res) {
    lines.push(res.here && res.house
      ? t('plan.light_here', { p: res.plant.name, a: Math.round(res.here.score * 100), b: Math.round(res.house.score * 100), r: res.house.room.name || t('plan.room') })
      : t('plan.light_not_placed', { p: res.plant.name }));
    if (!species.name) lines.push(t('plan.light_no_species'));
  }
  lines.push(t(plan.north == null ? 'plan.light_note_no_north' : 'plan.light_note',
    { a: fmtLux(range.min), b: fmtLux(range.max), when: t('plan.season_when_' + planLightSeason) })
    + ' ' + t(likesSun(range) ? 'plan.light_sun' : 'plan.light_middle'));
  // The usual climate that was compared, room by room
  const climate = plan.rooms.map(r => [r, roomClimateUsual(r)]).filter(([, c]) => c?.temperature != null)
    .map(([r, c]) => `${r.name || t('plan.room')} ${num(c.temperature, 0)} °C${c.humidity != null ? ` · ${num(c.humidity, 0)} %` : ''}${c.season ? ' ' + t('plan.season_mean') : ''}`);
  if (climate.length) {
    const air = species.air_temperature, hum = species.air_humidity;
    lines.push(t('plan.light_climate', { s: `${num(air.min, 0)}–${num(air.max, 0)} °C · ${num(hum.min, 0)}–${num(hum.max, 0)} %`, list: climate.join(' · ') }));
  }
  $('#fp-light-note').innerHTML = lines.map(l => `<div class="mb-1">${esc(l)}</div>`).join('');
}
async function loadPlanClimate() {
  const season = planLightSeason === 'today' ? '' : '?season=' + planLightSeason;
  try { planClimate = await api('/api/floorplan/climate' + season); } catch { planClimate = null; }
}
$('#fp-light-toggle').addEventListener('click', async () => {
  planLight = !planLight;
  if (planLight) await loadPlanClimate();
  renderPlan();
});
$('#fp-light-species').addEventListener('change', e => { planLightPick = e.target.value; renderPlan(); });
// A click on a plant of the plan, seen and not edited, shows the map for that plant
$('#fp-svg').addEventListener('click', async e => {
  if (planEditing || planSpace() !== 'plants' || planPressMoved) return;
  const mark = (planPressTarget || e.target).closest?.('[data-auto-kind="plant"], [data-item]');
  const id = mark?.dataset.autoKind === 'plant' ? mark.dataset.autoId : planItem(mark?.dataset.item || '')?.plant;
  if (!id) return;
  planLightPick = 'plant:' + id;
  if (!planLight) { planLight = true; await loadPlanClimate(); }
  renderPlan();
});
$('#fp-light-season').addEventListener('change', async e => { planLightSeason = e.target.value; await loadPlanClimate(); renderPlan(); });
