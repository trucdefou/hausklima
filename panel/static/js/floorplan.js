// Floor plan of the house (tab Plan). The rooms are drawn to scale from their measurements, with their windows, doors,
// radiators and sensors. Seen, each room shows its live temperature or humidity, coloured like the cards; an open
// window turns amber and a radiator shows the level of its thermostat. Editing (administrators) moves the rooms and
// what is in them with the pointer or the arrow keys, and every change is stored a moment later, with no Save button.
// Lengths are in centimetres everywhere (the server keeps the same); the fields show and take metres. A room is a
// rectangle, an L (a rectangle without one corner) or a polygon, drawn corner by corner and then measured side by side.

// planEditing: the plan is being changed, in one of three modes (planMode). 'place' only puts what the space shows in
// its rooms, so a room is never moved by mistake; 'north' only takes the bearing of a wall; 'build' draws the rooms,
// their walls, windows and doors.
let planMode = null;
let plan = null, planEditing = false, planSel = null, planDrag = null, planSaveTimer = null, planMetric = 'temperature', planView = null;
let planDraw = null;   // a polygon room being drawn: { name, sensor, pts (plan points), hover }
const planPointers = new Map();   // the pointers down on the drawing, for a pinch with two fingers
const PLAN_SNAP = 5, PLAN_MAGNET = 15, PLAN_PAD = 70, PLAN_WORK_PAD = 100, PLAN_VIEW_MIN = 150, PLAN_VIEW_MAX = 12000;
const PLAN_DEFAULT_LEN = { window: 100, door: 80, radiator: 80 };
// A climate sensor, a plant or a plug is a point in a room; the field named like its kind says which one it is
const POINT_KINDS = ['sensor', 'plant', 'plug'];
const isPoint = it => POINT_KINDS.includes(it.kind);
// The plan is in every space, and each one shows what it measures: the climate of the rooms, the plants or the plugs.
// Windows and doors are in all of them. Editing too shows only what belongs to the space, and adds it.
const SPACE_KINDS = { home: ['window', 'door', 'radiator', 'sensor'], plants: ['window', 'door', 'plant'], power: ['window', 'door', 'plug'] };
const planSpace = () => Object.hasOwn(SPACE_KINDS, currentSpace()) ? currentSpace() : 'home';
const BUILD_KINDS = ['window', 'door'];
// What the current mode adds and moves: the walls' windows and doors, or what the space measures
const modeKinds = () => planMode === 'north' ? [] : SPACE_KINDS[planSpace()].filter(k => BUILD_KINDS.includes(k) === (planMode === 'build'));
const planBuilding = () => planEditing && planMode === 'build';
function setPlanMode(mode) {
  closeWallEdit();
  planMode = mode;
  planEditing = !!mode;
  planSel = null; planDraw = null; planView = null;
  renderPlan();
}
const PLAN_DRAG_PX = 4;   // a press that moves less than this only selects

async function loadPlan() {
  plan = await api('/api/floorplan');
  if (!plan.rooms.length && !isViewer()) { planMode = 'build'; planEditing = true; }
  renderPlan();
}

// ---------- geometry ----------

// North: plan.north is the compass bearing of "up" on the drawing (null: not known). An angle on the drawing is
// measured clockwise from up, so the bearing of a direction is north plus its angle
const screenAngle = (dx, dy) => (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
const bearingOf = (dx, dy) => plan.north == null ? null : Math.round(plan.north + screenAngle(dx, dy)) % 360;
// The way a wall faces: its normal out of the room
const wallFacing = wl => bearingOf(-wl.nx, -wl.ny);
const compassPoint = deg => t('plan.dirs').split(',')[Math.round(deg / 45) % 8];

// Corners clockwise from the top left one, as floorplan.py numbers the walls
function roomOutline(r) {
  if (r.points) return r.points;
  const { w, h, cut } = r;
  if (!cut) return [[0, 0], [w, 0], [w, h], [0, h]];
  const cw = cut.w, ch = cut.h;
  return {
    ne: [[0, 0], [w - cw, 0], [w - cw, ch], [w, ch], [w, h], [0, h]],
    se: [[0, 0], [w, 0], [w, h - ch], [w - cw, h - ch], [w - cw, h], [0, h]],
    sw: [[0, 0], [w, 0], [w, h], [cw, h], [cw, h - ch], [0, h - ch]],
    nw: [[cw, 0], [w, 0], [w, h], [0, h], [0, ch], [cw, ch]],
  }[cut.corner];
}
function roomWalls(r) {
  const c = roomOutline(r);
  return c.map((a, i) => {
    const b = c[(i + 1) % c.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
    return { a, b, len, dx, dy, nx: -dy, ny: dx };   // n: the normal that points into the room
  });
}
// The two rectangles of an L (the larger first); a rectangle is one
function roomParts(r) {
  if (r.points) return [labelRect(r.points)];
  const { w, h, cut } = r;
  if (!cut) return [[0, 0, w, h]];
  const cw = cut.w, ch = cut.h;
  const parts = {
    ne: [[0, ch, w, h - ch], [0, 0, w - cw, ch]], se: [[0, 0, w, h - ch], [0, h - ch, w - cw, ch]],
    sw: [[0, 0, w, h - ch], [cw, h - ch, w - cw, ch]], nw: [[0, ch, w, h - ch], [cw, 0, w - cw, ch]],
  }[cut.corner];
  return parts.sort((p, q) => q[2] * q[3] - p[2] * p[3]);
}
// Twice the area of a polygon, positive when its corners go clockwise on screen (y grows downwards)
const polyArea2 = pts => pts.reduce((sum, a, i) => { const b = pts[(i + 1) % pts.length]; return sum + a[0] * b[1] - b[0] * a[1]; }, 0);
const roomArea = r => (r.points ? polyArea2(r.points) / 2 : r.w * r.h - (r.cut ? r.cut.w * r.cut.h : 0)) / 1e4;   // m²
const roomVolume = r => roomArea(r) * (r.height || plan.height) / 100;          // m³
// An area outside (a balcony, a terrace, the garden) is a room linked to the outdoor sensor: its plants show there, it
// is drawn without walls of its own, and it adds nothing to the area and volume of the house
const isOutside = r => r.sensor === 'outdoor';
const roomClimate = r => isOutside(r) ? state.outdoor : state.sensors.find(x => x.id === r.sensor);
const roomSizes = r => isOutside(r) ? `${num(roomArea(r), 2)} m²` : `${num(roomArea(r), 2)} m² · ${num(roomVolume(r), 1)} m³`;
const wallSide = wl => Math.abs(wl.dx) >= Math.abs(wl.dy) ? (wl.dx > 0 ? 'top' : 'bottom') : (wl.dy > 0 ? 'right' : 'left');
// The name of a wall in the lists: its side for a rectangle or an L, its number for a polygon
const wallName = (r, wl, i) => r.points ? t('plan.side_n', { n: i + 1 }) : t('plan.side_' + wallSide(wl));
const snap = v => Math.round(v / PLAN_SNAP) * PLAN_SNAP;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const fmtM = cm => num(cm / 100, 2);
const parseM = v => { const n = Number(String(v).trim().replace(',', '.')); return isFinite(n) && n > 0 ? Math.round(n * 100) : null; };
const planId = () => Math.random().toString(36).slice(2, 10);
const planRoom = id => plan.rooms.find(r => r.id === id);
const planItem = id => plan.items.find(i => i.id === id);

// ---------- polygons ----------

function insidePoly(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// The largest rectangle, not too narrow, that fits in a polygon: its name and figures go there. It is searched on a
// grid made of the corners' coordinates and some lines between them.
const labelCache = new Map();
function labelRect(pts) {
  const key = JSON.stringify(pts);
  if (labelCache.has(key)) return labelCache.get(key);
  const lines = (vals, max) => [...new Set([...vals, ...Array.from({ length: 9 }, (_, i) => max * i / 8)])].sort((a, b) => a - b);
  const W = Math.max(...pts.map(p => p[0])), H = Math.max(...pts.map(p => p[1]));
  const xs = lines(pts.map(p => p[0]), W), ys = lines(pts.map(p => p[1]), H), nx = xs.length - 1, ny = ys.length - 1;
  // sum[j][i]: how many cells above and left of (i, j) lie outside, to test a rectangle at once
  const sum = Array.from({ length: ny + 1 }, () => new Array(nx + 1).fill(0));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const out = insidePoly(pts, (xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2) ? 0 : 1;
    sum[j + 1][i + 1] = out + sum[j][i + 1] + sum[j + 1][i] - sum[j][i];
  }
  let best = [0, 0, W, H], score = -1;
  for (let j0 = 0; j0 < ny; j0++) for (let i0 = 0; i0 < nx; i0++) for (let j1 = j0 + 1; j1 <= ny; j1++) {
    for (let i1 = i0 + 1; i1 <= nx; i1++) {
      if (sum[j1][i1] - sum[j0][i1] - sum[j1][i0] + sum[j0][i0]) break;   // a wider one would hold this outside cell too
      const w = xs[i1] - xs[i0], h = ys[j1] - ys[j0], sc = w * h * Math.min(1, 2 * Math.min(w, h) / Math.max(w, h));
      if (sc > score) { score = sc; best = [xs[i0], ys[j0], w, h]; }
    }
  }
  if (labelCache.size > 200) labelCache.clear();
  labelCache.set(key, best);
  return best;
}
// Whether the segments ab and cd cross or touch (the same test as floorplan.py)
function segmentsCross(a, b, c, d) {
  const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const within = (p, q, r) => Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
  const s1 = side(a, b, c), s2 = side(a, b, d), s3 = side(c, d, a), s4 = side(c, d, b);
  if (s1 !== s2 && s3 !== s4) return true;
  return (!s1 && within(a, b, c)) || (!s2 && within(a, b, d)) || (!s3 && within(c, d, a)) || (!s4 && within(c, d, b));
}
// At least 3 corners, no wall of no length, and no wall that crosses another
function polyValid(pts) {
  const n = pts.length;
  if (n < 3) return false;
  const walls = pts.map((a, i) => [a, pts[(i + 1) % n]]);
  if (walls.some(([a, b]) => a[0] === b[0] && a[1] === b[1])) return false;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segmentsCross(...walls[i], ...walls[j])) return false;
  }
  return polyArea2(pts) > 0;
}
// Gives a polygon room new corners: they are moved so the box around them starts at the room's x and y
function setPoints(r, pts) {
  const mx = Math.min(...pts.map(p => p[0])), my = Math.min(...pts.map(p => p[1]));
  r.points = pts.map(([x, y]) => [Math.round(x - mx), Math.round(y - my)]);
  r.x = Math.round(r.x + mx); r.y = Math.round(r.y + my);
  r.w = Math.max(...r.points.map(p => p[0])); r.h = Math.max(...r.points.map(p => p[1]));
  for (const it of plan.items) if (it.room === r.id && isPoint(it)) { it.x -= mx; it.y -= my; }
  fitItems(r);
}
// Changes the length of wall i of any room. A rectangle or an L changes the one measurement that wall stands for,
// the missing corner first, so the outer size of an L stays.
function setWallLength(r, i, len) {
  if (r.points) return setSideLength(r, i, len);
  const cur = roomWalls(r)[i].len, keys = r.cut ? ['cut.w', 'cut.h', 'w', 'h'] : ['w', 'h'];
  const get = (o, k) => k.startsWith('cut.') ? o.cut[k.slice(4)] : o[k];
  const put = (o, k, v) => { if (k.startsWith('cut.')) o.cut[k.slice(4)] = v; else o[k] = v; };
  for (const key of keys) {
    const test = { ...r, cut: r.cut && { ...r.cut } };
    put(test, key, get(r, key) + 1);
    const sign = roomWalls(test)[i].len - cur;
    if (Math.abs(Math.abs(sign) - 1) > 1e-6) continue;   // this measurement does not make this wall
    put(test, key, get(r, key) + (len - cur) * sign);
    if (test.w < 20 || test.h < 20) return toast(t('plan.err_size'));
    if (test.cut && (test.cut.w < 10 || test.cut.h < 10 || test.cut.w > test.w - 10 || test.cut.h > test.h - 10)) return toast(t('plan.err_cut'));
    Object.assign(r, { w: test.w, h: test.h, cut: test.cut });
    fitItems(r);
    return true;
  }
  return false;
}
// Changes the length of side i of a polygon room. Its end corner moves along it, and so do the walls after it, whole,
// up to the first one that may take the difference: not locked, and not at a right angle to side i (that one would
// lean). So right angles and locked walls keep their shape.
function setSideLength(r, i, len) {
  const pts = r.points.map(p => [...p]), n = pts.length, walls = roomWalls(r), wl = walls[i];
  const d = len - wl.len, mv = k => { pts[k][0] += wl.dx * d; pts[k][1] += wl.dy * d; };
  const locked = new Set(r.locked || []), square = w => Math.abs(w.dx * wl.dx + w.dy * wl.dy) < 1e-6;
  const after = Array.from({ length: n - 1 }, (_, k) => (i + 1 + k) % n);   // the walls after side i, back to it
  const k = after.find(j => !locked.has(j) && !square(walls[j])) ?? after.find(j => !locked.has(j));
  if (k == null) return toast(t('plan.err_locked'));
  for (let j = (i + 1) % n; ; j = (j + 1) % n) { mv(j); if (j === k) break; }
  if (!polyValid(pts)) return toast(t('plan.err_shape'));
  setPoints(r, pts);
  return true;
}
// Splits side i in two with a corner in its middle; what was on its second half goes to the new side
function splitSide(r, i) {
  const walls = roomWalls(r), wl = walls[i], half = wl.len / 2;
  const pts = r.points.map(p => [...p]);
  pts.splice(i + 1, 0, [Math.round(wl.a[0] + wl.dx * half), Math.round(wl.a[1] + wl.dy * half)]);
  r.locked = (r.locked || []).filter(j => j !== i).map(j => j > i ? j + 1 : j);   // a split side is not locked
  for (const it of plan.items) {
    if (it.room !== r.id || isPoint(it)) continue;
    if (it.wall > i) it.wall++;
    else if (it.wall === i && it.at + it.len / 2 > half) { it.wall = i + 1; it.at = Math.max(0, it.at - half); }
  }
  setPoints(r, pts);
}
// Removes the corner at the end of side i: side i and the next become one wall
function removeCorner(r, i) {
  const n = r.points.length, k = (i + 1) % n, pts = r.points.filter((_, j) => j !== k);
  if (!polyValid(pts)) return toast(t('plan.err_shape'));
  const lenI = roomWalls(r)[i].len;
  r.locked = (r.locked || []).filter(j => j !== i && j !== k).map(j => j > k ? j - 1 : j);
  for (const it of plan.items) {
    if (it.room !== r.id || isPoint(it)) continue;
    if (it.wall === k) { it.wall = k === 0 ? n - 2 : i; it.at += k === 0 ? 0 : lenI; }
    else if (it.wall > k) it.wall--;
  }
  setPoints(r, pts);
}
// Drags corner i of a polygon room; it lines up with the corners next to it when it comes near their x or y
function moveCorner(r, i, p) {
  const n = r.points.length, abs = r.points.map(([x, y]) => [x + r.x, y + r.y]);
  const near = [abs[(i + n - 1) % n], abs[(i + 1) % n]];
  const x = magnet(p.x, near.map(q => q[0])) ?? snap(p.x), y = magnet(p.y, near.map(q => q[1])) ?? snap(p.y);
  abs[i] = [Math.max(0, x), Math.max(0, y)];
  if (!polyValid(abs)) return;
  // A locked wall on either side of the corner keeps its length, so the corner does not move
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), walls = roomWalls(r), prev = (i + n - 1) % n;
  if ((r.locked || []).includes(prev) && Math.abs(len(abs[prev], abs[i]) - walls[prev].len) > .5) return;
  if ((r.locked || []).includes(i) && Math.abs(len(abs[i], abs[(i + 1) % n]) - walls[i].len) > .5) return;
  setPoints(r, abs.map(([x, y]) => [x - r.x, y - r.y]));
}

// Keeps the items of a room on its walls after it changed size or shape
function fitItems(r) {
  const walls = roomWalls(r);
  for (const it of plan.items.filter(i => i.room === r.id)) {
    if (isPoint(it)) { it.x = clamp(it.x, 0, r.w); it.y = clamp(it.y, 0, r.h); continue; }
    if (it.wall >= walls.length) it.wall = 0;
    it.len = Math.max(10, it.len);
    const len = walls[it.wall].len;
    it.len = Math.min(it.len, len);
    it.at = clamp(it.at, 0, len - it.len);
  }
}

// ---------- drawing ----------

// The part of the plan the rooms take, with a margin
function planContentBox() {
  if (!plan.rooms.length) return { x: 0, y: 0, w: 800, h: 450 };
  const xs = plan.rooms.flatMap(r => [r.x, r.x + r.w]), ys = plan.rooms.flatMap(r => [r.y, r.y + r.h]);
  const x = Math.min(...xs) - PLAN_PAD, y = Math.min(...ys) - PLAN_PAD;
  return { x, y, w: Math.max(...xs) + PLAN_PAD - x, h: Math.max(...ys) + PLAN_PAD - y };
}
// What the drawing shows. Editing, it is a view of the plan that zooms and pans, with the shape of the drawing on
// screen. It stays where it is until it is zoomed, panned or fitted again, so it does not jump after each change.
function planRatio() {
  const svg = $('#fp-svg');
  return svg.clientWidth && svg.clientHeight ? svg.clientWidth / svg.clientHeight : 16 / 9;
}
function planBox() {
  if (planDrag?.box) return planDrag.box;
  const c = planContentBox();
  if (!planEditing && !planView) return c;
  const ratio = planRatio();
  if (planView) {   // keeps its centre and width when the screen changes shape
    const h = planView.w / ratio;
    if (Math.abs(h - planView.h) > 0.5) planView = { ...planView, y: planView.y + (planView.h - h) / 2, h };
    return planView;
  }
  let w = Math.max(c.w + 2 * PLAN_WORK_PAD, PLAN_VIEW_MIN * 4), h = c.h + 2 * PLAN_WORK_PAD;
  if (w / h < ratio) w = h * ratio; else h = w / ratio;
  return planView = { x: c.x + c.w / 2 - w / 2, y: c.y + c.h / 2 - h / 2, w, h };
}
// Zooms the view by a factor, keeping the plan point (cx, cy) where it is on screen
function zoomPlan(factor, cx, cy) {
  const v = planBox(), w = clamp(v.w * factor, PLAN_VIEW_MIN, PLAN_VIEW_MAX), k = w / v.w;
  if (cx == null) { cx = v.x + v.w / 2; cy = v.y + v.h / 2; }
  planView = { x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k, w, h: v.h * k };
  renderPlanSvg();
}
// The plan point under a point of the screen, for a view
function viewPoint(v, clientX, clientY) {
  const b = $('#fp-svg').getBoundingClientRect();
  return { x: v.x + (clientX - b.left) * v.w / b.width, y: v.y + (clientY - b.top) * v.h / b.height };
}

const pts = (list, dx = 0, dy = 0) => list.map(([x, y]) => `${x + dx},${y + dy}`).join(' ');
function rangeClass(s) {
  const v = s?.[planMetric];
  return { 'text-success': 'fp-ok', 'text-warning': 'fp-warn', 'text-danger': 'fp-bad' }[clsRange(planMetric, v)] || '';
}

function htmlWallItem(it, r, fs, open) {
  const wl = roomWalls(r)[it.wall];
  if (!wl) return '';
  const sx = wl.a[0] + wl.dx * it.at, sy = wl.a[1] + wl.dy * it.at;
  const ex = sx + wl.dx * it.len, ey = sy + wl.dy * it.len;
  const sel = planSel?.item === it.id ? ' selected' : '';
  const hit = planEditing && modeKinds().includes(it.kind) ? `<line class="fp-hit" x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" style="stroke-width:${fs * 1.6}"/>` : '';
  let body = '';
  if (it.kind === 'window') {
    body = `<line class="fp-window${open ? ' open' : ''}" x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}"/>
      <line class="fp-glass" x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}"/>`;
  } else if (it.kind === 'door') {
    const n = it.inward ? 1 : -1, nx = wl.nx * n, ny = wl.ny * n;
    const [hx, hy, ox, oy] = it.flip ? [ex, ey, sx, sy] : [sx, sy, ex, ey];   // hinge, and the other side of the opening
    const lx = hx + nx * it.len, ly = hy + ny * it.len;
    const sweep = (lx - hx) * (oy - hy) - (ly - hy) * (ox - hx) > 0 ? 1 : 0;
    body = `<line class="fp-opening" x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}"/>
      <path class="fp-door" d="M${hx},${hy} L${lx},${ly} A${it.len},${it.len} 0 0 ${sweep} ${ox},${oy}"/>`;
  } else {
    const p = d => [[sx + wl.nx * d, sy + wl.ny * d], [ex + wl.nx * d, ey + wl.ny * d]];
    const [a, b] = p(6), [c, d] = p(16);
    const s = state.sensors.find(x => x.id === r.sensor), level = s?.thermostat ? Number(s.thermostat.level) : null;
    const label = !planEditing && level != null
      ? `<text class="fp-level" x="${(sx + ex) / 2 + wl.nx * (16 + fs * .9)}" y="${(sy + ey) / 2 + wl.ny * (16 + fs * .9)}" style="font-size:${fs * .8}px">${esc(fmtLevel(level, false))}</text>` : '';
    body = `<polygon class="fp-radiator${level ? ' on' : ''}" points="${pts([a, b, d, c])}"/>${label}`;
  }
  return `<g class="fp-item${sel}" data-item="${esc(it.id)}">${body}${hit}</g>`;
}

function htmlRoom(r, fs) {
  const s = roomClimate(r), open = !!s?.open_window;
  const sel = planSel?.room === r.id && !planSel.item, outline = roomOutline(r), walls = roomWalls(r);
  const [px, py, pw, ph] = roomParts(r)[0], cx = px + pw / 2, cy = py + ph / 2;
  const name = r.name || (r.sensor ? nameOf(r.sensor) : t('plan.room'));
  // The texts shrink to fit a small room: about 0.6 of the font size per letter of the name, 0.5 for the line below it
  const longest = Math.max(name.length * .6, (planEditing ? 17 : 7) * .5 * .75);
  const tfs = Math.min(fs, (pw - 24) / longest, (ph - 16) / 3.4);
  let text;
  if (planEditing) {
    text = `<text class="fp-name" x="${cx}" y="${cy - tfs * .2}" style="font-size:${tfs}px">${esc(name)}</text>
      <text class="fp-sub" x="${cx}" y="${cy + tfs * 1.05}" style="font-size:${tfs * .75}px">${roomSizes(r)}</text>`;
  } else {
    // Home: the climate of the room. Power: what its plugs draw now. Plants: only its name, as the plants show theirs.
    const space = planSpace(), plugs = space === 'power' ? roomPlugs(r) : [];
    let value = null, cls = 'fp-none';
    if (space === 'home') {
      const v = s?.[planMetric];
      value = v == null ? '–' : num(v) + (planMetric === 'temperature' ? ' °C' : ' %');
      cls = rangeClass(s) || 'fp-none';
    } else if (plugs.length) {
      const watts = plugs.map(g => g.power).filter(v => v != null);
      value = watts.length ? fmtWatts(watts.reduce((a, b) => a + b, 0)) : '–';
    }
    text = value == null
      ? `<text class="fp-name" x="${cx}" y="${cy - tfs * .1}" style="font-size:${tfs * .85}px">${esc(name)}</text>
        <text class="fp-sub" x="${cx}" y="${cy + tfs * .9}" style="font-size:${tfs * .65}px">${num(roomArea(r), 1)} m²</text>`
      : `<text class="fp-name" x="${cx}" y="${cy - tfs * .9}" style="font-size:${tfs * .85}px">${esc(name)}</text>
        <text class="fp-value ${cls}" x="${cx}" y="${cy + tfs * .55}" style="font-size:${tfs * 1.5}px">${value}</text>
        <text class="fp-sub" x="${cx}" y="${cy + tfs * 1.6}" style="font-size:${tfs * .65}px">${num(roomArea(r), 1)} m²</text>`;
  }
  // The measurement of each wall, just inside it: outside it would fall into the room next door
  const dfs = fs, dims = planBuilding() ? walls.map(wl => {
    const mx = (wl.a[0] + wl.b[0]) / 2 + wl.nx * dfs * .9, my = (wl.a[1] + wl.b[1]) / 2 + wl.ny * dfs * .9;
    // Along the wall, never upside down
    let deg = Math.atan2(wl.dy, wl.dx) * 180 / Math.PI;
    if (deg > 90.5) deg -= 180; else if (deg <= -90.5) deg += 180;
    const rot = Math.abs(deg) > .5 ? ` transform="rotate(${deg.toFixed(2)} ${mx} ${my})"` : '';
    // A polygon room being edited numbers its sides, as the list of sides does
    const label = r.points && planSel?.room === r.id ? `${walls.indexOf(wl) + 1} · ${fmtM(wl.len)}` : fmtM(wl.len);
    const locked = (r.locked || []).includes(walls.indexOf(wl)) ? ' locked' : '';
    return `<text class="fp-dim${locked}" x="${mx}" y="${my}" dy=".35em" style="font-size:${dfs * .62}px"${rot}>${label}</text>`;
  }).join('') : '';
  const tip = `${name} · ${roomSizes(r)}`;
  return `<g class="fp-room ${planEditing || planSpace() !== 'home' || isOutside(r) ? '' : rangeClass(s)}${isOutside(r) ? ' fp-outside' : ''}${sel ? ' selected' : ''}${open ? ' open' : ''}" data-room="${esc(r.id)}" transform="translate(${r.x} ${r.y})">
    <title>${esc(tip)}</title>
    <polygon class="fp-floor" points="${pts(outline)}"/>
    <polygon class="fp-walls" points="${pts(outline)}"/>
    ${text}${dims}</g>`;
}
// The windows, doors, radiators and sensors of a room. They are drawn over all the rooms, so a door between two rooms
// opens both walls: one door is enough.
function htmlRoomItems(r, fs) {
  const s = state.sensors.find(x => x.id === r.sensor), open = !!s?.open_window, kinds = SPACE_KINDS[planSpace()];
  const items = [...plan.items.filter(i => i.room === r.id), ...autoPoints().filter(i => i.room === r.id)]
    .filter(it => kinds.includes(it.kind))
    .map(it => isPoint(it) ? htmlPoint(it, fs) : htmlWallItem(it, r, fs, open)).join('');
  return items ? `<g transform="translate(${r.x} ${r.y})">${items}</g>` : '';
}
const plantOf = id => state.plants?.find(p => p.id && p.id === id);
const plugOf = id => state.plugs?.find(g => g.id === id);
// The plugs in a room, as the dashboard knows them: placed there, or set to that room and not placed elsewhere
const roomPlugs = r => [...plan.items.filter(i => i.room === r.id && i.kind === 'plug'), ...autoPoints().filter(i => i.room === r.id)]
  .map(i => plugOf(i.plug)).filter(Boolean);
// A plant or a plug whose room is set (the plant's location, the plug's room: the climate sensor of a room of the plan)
// shows in that room even before it is placed: in a row near the bottom of the room's middle. Dragged while editing,
// it becomes an item of its own.
function autoPoints() {
  const kind = { plants: 'plant', power: 'plug' }[planSpace()];
  if (!kind) return [];
  const list = kind === 'plant' ? (state.plants || []).filter(p => p.id).map(p => ({ id: p.id, room: p.location }))
    : (state.plugs || []).map(g => ({ id: g.id, room: g.room }));
  const placed = new Set(plan.items.filter(i => i.kind === kind).map(i => i[kind])), out = [];
  for (const r of plan.rooms) {
    if (!r.sensor) continue;
    const here = list.filter(x => x.room === r.sensor && !placed.has(x.id));
    const [px, py, pw, ph] = roomParts(r)[0];
    here.forEach((x, k) => out.push({ id: 'auto-' + x.id, auto: true, kind, [kind]: x.id, room: r.id,
      x: Math.round(px + pw * (k + 1) / (here.length + 1)), y: Math.round(py + ph * .8) }));
  }
  return out;
}
// A sensor is a dot. A plant or a plug is a larger mark with its name, and, seen, its moisture or its power.
function htmlPoint(it, fs) {
  const sel = planSel?.item === it.id ? ' selected' : '', hit = planEditing && modeKinds().includes(it.kind) ? `<circle class="fp-hit" cx="${it.x}" cy="${it.y}" r="${fs * .9}"/>` : '';
  const attr = it.auto ? `data-auto-kind="${it.kind}" data-auto-id="${esc(it[it.kind])}" data-room-of="${esc(it.room)}" data-x="${it.x}" data-y="${it.y}"` : `data-item="${esc(it.id)}"`;
  if (it.kind === 'sensor') return `<g class="fp-item${sel}" ${attr}><circle class="fp-sensor" cx="${it.x}" cy="${it.y}" r="${fs * .32}"/>${hit}</g>`;
  let name, value = null, cls = '', icon;
  if (it.kind === 'plant') {
    const p = plantOf(it.plant);
    name = p?.name || t('plan.kind_plant');
    if (p?.moisture != null) { value = `${num(p.moisture, 0)} %`; cls = { 'text-danger': 'fp-bad', 'text-success': 'fp-ok' }[plantCls(p, 'moisture')] || ''; }
    icon = `<path class="fp-mark-icon" d="M0,${fs * .34} C${-fs * .36},${fs * .05} ${-fs * .22},${-fs * .25} 0,${-fs * .3} C${fs * .22},${-fs * .25} ${fs * .3},${fs * .05} 0,${fs * .28} Z" transform="translate(${it.x} ${it.y})"/>`;
  } else {
    const g = plugOf(it.plug);
    name = g?.name || t('plan.kind_plug');
    if (g?.power != null) { value = fmtWatts(g.power); cls = g.power >= 1 ? 'fp-on' : ''; }
    icon = `<path class="fp-mark-icon" d="M${fs * .06},${-fs * .32} L${-fs * .16},${fs * .04} L${fs * .02},${fs * .04} L${-fs * .06},${fs * .32} L${fs * .16},${-fs * .04} L${-fs * .02},${-fs * .04} Z" transform="translate(${it.x} ${it.y})"/>`;
  }
  const labels = `<text class="fp-mark-name" x="${it.x}" y="${it.y + fs * 1.4}" style="font-size:${fs * .7}px">${esc(name)}</text>`
    + (!planEditing && value ? `<text class="fp-mark-value ${cls}" x="${it.x}" y="${it.y + fs * 2.3}" style="font-size:${fs * .85}px">${value}</text>` : '');
  return `<g class="fp-item fp-mark-${it.kind}${sel}" ${attr}><title>${esc(name + (value ? ' · ' + value : ''))}</title>
    <circle class="fp-mark ${cls}" cx="${it.x}" cy="${it.y}" r="${fs * .62}"/>${icon}${labels}${hit}</g>`;
}
// The handles that resize the selected room, over everything else
function htmlHandles(r, fs) {
  if (r.points) {   // a polygon room changes shape by its corners
    return `<g transform="translate(${r.x} ${r.y})">${r.points.map(([x, y], i) =>
      `<g class="fp-handle fp-corner" data-corner="${i}"><circle cx="${x}" cy="${y}" r="${fs * 1.1}" class="fp-hit"/><circle cx="${x}" cy="${y}" r="${fs * .38}"/></g>`).join('')}</g>`;
  }
  return `<g transform="translate(${r.x} ${r.y})">${['n', 'e', 's', 'w'].map(h => {
    const [x1, y1, x2, y2] = { n: [0, 0, r.w, 0], e: [r.w, 0, r.w, r.h], s: [0, r.h, r.w, r.h], w: [0, 0, 0, r.h] }[h];
    return `<g class="fp-handle" data-handle="${h}"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" style="stroke-width:${fs * 1.2}"/>
      <circle cx="${(x1 + x2) / 2}" cy="${(y1 + y2) / 2}" r="${fs * .32}"/></g>`;
  }).join('')}</g>`;
}

// The polygon being drawn: its corners, its walls with their lengths, and the next wall to the pointer
function htmlDraw(fs) {
  const pts = planDraw.pts, all = planDraw.hover ? [...pts, planDraw.hover] : pts;
  const walls = all.slice(1).map((b, i) => {
    const a = all[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return `<line class="fp-draw-wall${i === pts.length - 1 ? ' next' : ''}" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/>
      ${len ? `<text class="fp-dim" x="${(a[0] + b[0]) / 2}" y="${(a[1] + b[1]) / 2 - fs * .5}" style="font-size:${fs * .7}px">${fmtM(len)}</text>` : ''}`;
  }).join('');
  const dots = pts.map(([x, y], i) => `<circle class="fp-draw-corner${i === 0 && pts.length >= 3 ? ' first' : ''}" cx="${x}" cy="${y}" r="${fs * (i === 0 && pts.length >= 3 ? .6 : .35)}"/>`).join('');
  return `<g class="fp-draw">${walls}${dots}</g>`;
}

function renderPlanSvg() {
  if (!plan) return;
  const svg = $('#fp-svg');
  svg.classList.toggle('editing', planEditing);   // first, as it sets the size of the drawing that planBox reads
  const box = planBox(), content = planContentBox();
  // The viewBox first: seen, not edited, the drawing takes its height from it, and the scale below reads that height
  svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
  // The texts keep the same size on screen at every zoom: fs is about 14 px, in centimetres of the plan. The drawing
  // keeps its shape inside the element, so the scale is that of the side that fills it
  const scale = Math.max(box.w / (svg.clientWidth || 800), box.h / (svg.clientHeight || 450));
  const fs = (planEditing ? 13 : 15) * scale;
  const grid = planEditing ? `<defs><pattern id="fp-grid" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M50 0H0V50" class="fp-gridline"/></pattern></defs>
    <rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="url(#fp-grid)"/>` : '';
  // The room being moved goes last, so it is drawn over the others
  const order = [...plan.rooms].sort((a, b) => (a.id === planSel?.room) - (b.id === planSel?.room));
  const selRoom = planBuilding() && planSel && !planSel.item ? planRoom(planSel.room) : null;
  svg.innerHTML = grid + order.map(r => htmlRoom(r, fs)).join('') + htmlLightMap(fs) + order.map(r => htmlRoomItems(r, fs)).join('')
    + (selRoom ? htmlHandles(selRoom, fs) : '') + (planDraw ? htmlDraw(fs) : '');
  svg.classList.toggle('drawing', !!planDraw);
  const inside = plan.rooms.filter(r => !isOutside(r));
  const total = inside.reduce((sum, r) => sum + roomArea(r), 0), volume = inside.reduce((sum, r) => sum + roomVolume(r), 0);
  $('#fp-totals').textContent = plan.rooms.length ? `${num(total, 1)} m² · ${num(volume, 0)} m³` : '';
  $('#fp-empty').hidden = plan.rooms.length > 0 || planEditing;
  // The controls of the map of best places follow every drawing: they belong to the plants space only, and the note
  // tells the score of the chosen plant, which the drawing has just computed
  renderLightControls();
  const north = $('#fp-north');
  north.hidden = plan.north == null || !plan.rooms.length;
  if (!north.hidden) {
    // Compass north on the drawing is at minus north degrees from up; the letter sits on the ring, past the tip of the needle
    const a = -plan.north * Math.PI / 180;
    $('#fp-north-needle').setAttribute('transform', `rotate(${-plan.north})`);
    const label = $('#fp-north-label');
    label.textContent = compassPoint(0);
    label.setAttribute('x', (Math.sin(a) * 15).toFixed(1));
    label.setAttribute('y', (-Math.cos(a) * 15).toFixed(1));
  }
}

function renderPlan() {
  if (!plan) return;
  // Two buttons, one per mode; in a mode, only its button is left, as "Done"
  for (const [id, mode, label] of [['#fp-place', 'place', 'plan.place_' + planSpace()], ['#fp-orient', 'north', 'plan.orient'], ['#fp-edit', 'build', 'plan.edit_plan']]) {
    const b = $(id), on = planMode === mode;
    b.hidden = isViewer() || (planEditing && !on) || (mode !== 'build' && !plan.rooms.length);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on);
    b.querySelector('span').textContent = t(on ? 'plan.done' : label);
  }
  $('#fp-metric').hidden = planEditing || planSpace() !== 'home';
  $('#fp-zoom').hidden = !plan.rooms.length && !planEditing;
  $('#fp-side').hidden = !planEditing;
  renderPlanSvg();
  if (planEditing) renderPlanSide();
}

// ---------- side panel: what is selected, or a new room ----------

const sensorOptions = selected => `<option value="">${esc(t('plan.no_sensor'))}</option>`
  + `<option value="outdoor" ${selected === 'outdoor' ? 'selected' : ''}>${esc(t('plan.outside'))}</option>` + state.sensors.map(s =>
  `<option value="${esc(s.id)}" ${s.id === selected ? 'selected' : ''}>${esc(nameOf(s.id))}</option>`).join('');
const linkOptions = (list, selected, none) => `<option value="">${esc(t(none))}</option>` + list.map(x =>
  `<option value="${esc(x.id)}" ${x.id === selected ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
const field = (key, label, value, extra = '') => `<div class="col-6"><label class="form-label small mb-1" for="fp-f-${key}">${esc(label)}</label>
  <input class="form-control form-control-sm" id="fp-f-${key}" data-field="${key}" inputmode="decimal" value="${esc(value)}" ${extra}></div>`;
const cornerOptions = selected => ['nw', 'ne', 'se', 'sw'].map(c =>
  `<option value="${c}" ${c === selected ? 'selected' : ''}>${esc(t('plan.corner_' + c))}</option>`).join('');

// Which shape a room has: rect, l or poly. Fields with data-shapes show only for the shapes they list.
const roomShape = r => r?.points ? 'poly' : r?.cut ? 'l' : 'rect';
function lockButton(r, i) {
  const on = (r.locked || []).includes(i), label = t(on ? 'plan.unlock' : 'plan.lock');
  return `<button type="button" class="btn btn-outline-secondary${on ? ' active' : ''}" data-fp-lock="${i}" aria-pressed="${on}" title="${esc(label)}" aria-label="${esc(label)}"><i class="${on ? 'cil-lock-locked' : 'cil-lock-unlocked'}"></i></button>`;
}
function toggleLock(r, i) {
  const set = new Set(r.locked || []);
  if (set.has(i)) set.delete(i); else set.add(i);
  r.locked = [...set].sort((a, b) => a - b);
}
function htmlSides(r) {
  return `<div class="col-12 mt-2"><div class="small fw-semibold mb-1">${esc(t('plan.sides'))}</div>
    ${roomWalls(r).map((wl, i) => `<div class="input-group input-group-sm mb-1">
      <span class="input-group-text fp-side-n">${i + 1}</span>
      <input class="form-control" data-field="side" data-i="${i}" inputmode="decimal" value="${esc(fmtM(wl.len))}" aria-label="${esc(t('plan.side_n', { n: i + 1 }))}">
      <button type="button" class="btn btn-outline-secondary" data-fp-split="${i}" title="${esc(t('plan.split'))}" aria-label="${esc(t('plan.split'))}"><i class="cil-plus"></i></button>
      ${lockButton(r, i)}
      <button type="button" class="btn btn-outline-secondary" data-fp-uncorner="${i}" title="${esc(t('plan.unpoint'))}" aria-label="${esc(t('plan.unpoint'))}" ${r.points.length <= 3 ? 'disabled' : ''}><i class="cil-minus"></i></button>
    </div>`).join('')}
    <div class="form-text mt-1">${esc(t('plan.sides_help'))}</div></div>`;
}
function htmlRoomFields(r) {
  const cut = r?.cut, shape = roomShape(r), show = list => `data-shapes="${list}" ${list.split(',').includes(shape) ? '' : 'hidden'}`;
  return `<div class="row g-2">
    <div class="col-12"><label class="form-label small mb-1" for="fp-f-name">${esc(t('plan.name'))}</label>
      <input class="form-control form-control-sm" id="fp-f-name" data-field="name" maxlength="40" value="${esc(r?.name || '')}"></div>
    <div class="col-12"><label class="form-label small mb-1" for="fp-f-sensor">${esc(t('plan.sensor'))}</label>
      <select class="form-select form-select-sm" id="fp-f-sensor" data-field="sensor">${sensorOptions(r?.sensor)}</select></div>
    <div class="col-12"><label class="form-label small mb-1" for="fp-f-shape">${esc(t('plan.shape'))}</label>
      <select class="form-select form-select-sm" id="fp-f-shape" data-field="shape">
        <option value="rect">${esc(t('plan.shape_rect'))}</option><option value="l" ${shape === 'l' ? 'selected' : ''}>${esc(t('plan.shape_l'))}</option>
        <option value="poly" ${shape === 'poly' ? 'selected' : ''}>${esc(t('plan.shape_poly'))}</option></select></div>
    <div class="col-12" ${show('rect,l')}><div class="row g-2">${field('w', t('plan.width'), r ? fmtM(r.w) : '')}${field('h', t('plan.length'), r ? fmtM(r.h) : '')}</div></div>
    ${r ? '' : `<div class="col-12" ${show('poly')}><div class="form-text mt-0">${esc(t('plan.poly_help'))}</div></div>`}
    <div class="col-12" ${show('l')}><div class="form-text mt-0 mb-1">${esc(t('plan.l_help'))}</div>
      <label class="form-label small mb-1" for="fp-f-corner">${esc(t('plan.corner'))}</label>
      <select class="form-select form-select-sm" id="fp-f-corner" data-field="corner">${cornerOptions(cut?.corner || 'ne')}</select></div>
    <div class="col-12" ${show('l')}><div class="row g-2">${field('cw', t('plan.cut_width'), cut ? fmtM(cut.w) : '')}${field('ch', t('plan.cut_length'), cut ? fmtM(cut.h) : '')}</div></div>
    ${shape === 'poly' ? htmlSides(r) : ''}
    ${r && !isOutside(r) ? field('height', t('plan.own_height'), r.height ? fmtM(r.height) : '', `placeholder="${esc(fmtM(plan.height))}"`) : ''}
  </div>`;
}

function renderPlanSide() {
  if (planWallEdit && (planSel?.room !== planWallEdit.room || planSel.item)) closeWallEdit();
  const side = $('#fp-side'), r = planSel && planRoom(planSel.room), it = planSel?.item && planItem(planSel.item);
  let html;
  if (planDraw) {
    const n = planDraw.pts.length;
    html = `<h3 class="h6 mb-2">${esc(t('plan.drawing', { name: planDraw.name || t('plan.room') }))}</h3>
      <p class="small text-body-secondary">${esc(t('plan.draw_help'))}</p>
      <p class="small fw-semibold">${esc(t('plan.draw_count', { n }))}</p>
      <div class="d-flex flex-wrap gap-2">
        <button type="button" class="btn btn-sm btn-primary" data-fp-draw="finish" ${n < 3 ? 'disabled' : ''}><i class="cil-check-alt"></i> ${esc(t('plan.draw_finish'))}</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-fp-draw="undo" ${n ? '' : 'disabled'}><i class="cil-action-undo"></i> ${esc(t('plan.draw_undo'))}</button>
        <button type="button" class="btn btn-sm btn-outline-secondary ms-auto" data-fp-draw="cancel"><i class="cil-x"></i> ${esc(t('plan.draw_cancel'))}</button></div>`;
  } else if (it) {
    const room = planRoom(it.room), walls = roomWalls(room);
    const wallOptions = walls.map((wl, i) => `<option value="${i}" ${i === it.wall ? 'selected' : ''}>${esc(wallName(room, wl, i))} · ${fmtM(wl.len)} m</option>`).join('');
    const from = isPoint(it) ? '' : room.points ? t('plan.from_start') : t('plan.from_' + wallSide(walls[it.wall]));
    const facing = isPoint(it) ? null : wallFacing(walls[it.wall]);
    html = `<h3 class="h6 mb-3">${esc(t('plan.kind_' + it.kind))} <span class="text-body-secondary fw-normal">· ${esc(room.name || t('plan.room'))}</span></h3>
      ${it.kind === 'sensor' ? `<label class="form-label small mb-1" for="fp-f-isensor">${esc(t('plan.sensor'))}</label>
        <select class="form-select form-select-sm mb-3" id="fp-f-isensor" data-field="isensor">${sensorOptions(it.sensor || room.sensor)}</select>`
      : it.kind === 'plant' ? `<label class="form-label small mb-1" for="fp-f-iplant">${esc(t('plan.kind_plant'))}</label>
        <select class="form-select form-select-sm mb-3" id="fp-f-iplant" data-field="iplant">${linkOptions((state.plants || []).filter(p => p.id), it.plant, 'plan.no_plant')}</select>`
      : it.kind === 'plug' ? `<label class="form-label small mb-1" for="fp-f-iplug">${esc(t('plan.kind_plug'))}</label>
        <select class="form-select form-select-sm mb-3" id="fp-f-iplug" data-field="iplug">${linkOptions(state.plugs || [], it.plug, 'plan.no_plug')}</select>`
      : `<div class="row g-2 mb-3">
        <div class="col-12"><label class="form-label small mb-1" for="fp-f-wall">${esc(t('plan.wall'))}</label>
          <select class="form-select form-select-sm" id="fp-f-wall" data-field="wall">${wallOptions}</select></div>
        ${field('at', from, fmtM(it.at))}${field('len', t('plan.item_width'), fmtM(it.len))}
        ${it.kind === 'door' ? `<div class="col-12 d-flex flex-wrap gap-3 mt-2">
          <div class="form-check"><input class="form-check-input" type="checkbox" id="fp-f-flip" data-field="flip" ${it.flip ? 'checked' : ''}><label class="form-check-label small" for="fp-f-flip">${esc(t('plan.flip'))}</label></div>
          <div class="form-check"><input class="form-check-input" type="checkbox" id="fp-f-outward" data-field="outward" ${it.inward ? '' : 'checked'}><label class="form-check-label small" for="fp-f-outward">${esc(t('plan.outward'))}</label></div></div>` : ''}
      </div>`}
      ${facing != null ? `<p class="small text-body-secondary mb-3"><i class="cil-compass me-1"></i>${esc(t('plan.faces', { d: compassPoint(facing), b: facing }))}</p>` : ''}
      <div class="d-flex gap-2"><button type="button" class="btn btn-sm btn-outline-secondary" data-fp-back><i class="cil-arrow-left"></i> ${esc(room.name || t('plan.room'))}</button>
      <button type="button" class="btn btn-sm btn-outline-danger ms-auto" data-hold data-fp-delete><i class="cil-trash"></i> ${esc(t('plan.delete'))}</button></div>`;
  } else if (planMode === 'north') {
    html = `<h3 class="h6 mb-2">${esc(t('plan.orient'))}</h3>
      <ol class="small ps-3 mb-3">${t('plan.orient_steps').split('|').map(x => `<li class="mb-1">${esc(x)}</li>`).join('')}</ol>
      <p class="small mb-2"><i class="cil-compass me-1"></i>${esc(plan.north == null ? t('plan.north_none') : t('plan.north_known', { b: plan.north }))}</p>
      ${plan.north == null ? '' : `<button type="button" class="btn btn-sm btn-outline-danger" data-hold data-fp-north-clear><i class="cil-x"></i> ${esc(t('plan.north_clear'))}</button>`}`;
  } else if (r && planMode === 'place') {
    html = `<h3 class="h6 mb-1">${esc(r.name || t('plan.room'))}</h3>
      <p class="small text-body-secondary mb-3">${num(roomArea(r), 2)} m²</p>
      <div class="small fw-semibold mb-2">${esc(t('plan.add_to_room'))}</div>
      <div class="d-flex flex-wrap gap-2 mb-3">${modeKinds().map(k =>
        `<button type="button" class="btn btn-sm btn-outline-primary" data-fp-add="${k}"><i class="cil-plus"></i> ${esc(t('plan.kind_' + k))}</button>`).join('')}</div>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-fp-back><i class="cil-x"></i> ${esc(t('plan.deselect'))}</button>`;
  } else if (planMode === 'place') {
    html = `<h3 class="h6 mb-2">${esc(t('plan.place_' + planSpace()))}</h3>
      <p class="form-text mb-0">${esc(t('plan.place_help'))}</p>`;
  } else if (r) {
    html = `<h3 class="h6 mb-1">${esc(r.name || t('plan.room'))}</h3>
      <p class="small text-body-secondary mb-3">${roomSizes(r)}</p>
      ${htmlRoomFields(r)}
      <div class="small fw-semibold mt-3 mb-2">${esc(t('plan.add_to_room'))}</div>
      <div class="d-flex flex-wrap gap-2 mb-3">${modeKinds().map(k =>
        `<button type="button" class="btn btn-sm btn-outline-primary" data-fp-add="${k}"><i class="cil-plus"></i> ${esc(t('plan.kind_' + k))}</button>`).join('')}</div>
      <div class="d-flex gap-2"><button type="button" class="btn btn-sm btn-outline-secondary" data-fp-back><i class="cil-x"></i> ${esc(t('plan.deselect'))}</button>
      <button type="button" class="btn btn-sm btn-outline-danger ms-auto" data-hold data-fp-delete><i class="cil-trash"></i> ${esc(t('plan.delete'))}</button></div>`;
  } else {
    html = `<h3 class="h6 mb-2">${esc(t('plan.new_room'))}</h3>
      <form id="fp-new" novalidate>${htmlRoomFields(null)}
        <button class="btn btn-sm btn-primary mt-3" type="submit"><i class="cil-plus"></i> ${esc(t('plan.add_room'))}</button></form>
      <hr>
      <div class="row g-2">${field('ceiling', t('plan.ceiling'), fmtM(plan.height))}</div>
      <p class="form-text mt-3 mb-0">${esc(t('plan.help'))}</p>`;
  }
  side.innerHTML = html;
}

// ---------- changes ----------

function planChanged() {
  $('#fp-status').textContent = t('plan.saving');
  clearTimeout(planSaveTimer);
  planSaveTimer = setTimeout(savePlan, 600);
}
async function savePlan() {
  try {
    await api('/api/floorplan', { method: 'PUT', body: plan });
    $('#fp-status').textContent = t('plan.saved');
  } catch (e) {
    $('#fp-status').textContent = t('plan.not_saved');
  }
}

// ---------- drawing a polygon room ----------

// Where a click puts the next corner: on the 5 cm grid, lined up with the corner before it when the wall is nearly
// straight, and on the edges of other rooms or of the first corner when it comes near them
function drawPoint(p) {
  const pts = planDraw.pts, last = pts[pts.length - 1];
  let x = snap(p.x), y = snap(p.y);
  if (last) {
    const dx = x - last[0], dy = y - last[1];
    if (Math.abs(dy) < Math.abs(dx) * Math.tan(Math.PI / 20)) y = last[1];
    else if (Math.abs(dx) < Math.abs(dy) * Math.tan(Math.PI / 20)) x = last[0];
  }
  const xs = [...plan.rooms.flatMap(o => [o.x, o.x + o.w]), ...(pts[0] ? [pts[0][0]] : [])];
  const ys = [...plan.rooms.flatMap(o => [o.y, o.y + o.h]), ...(pts[0] ? [pts[0][1]] : [])];
  if (!last || x !== last[0]) x = magnet(x, xs) ?? x;
  if (!last || y !== last[1]) y = magnet(y, ys) ?? y;
  return [Math.max(0, x), Math.max(0, y)];
}
// A click on the plan while drawing: a new corner, or the end when it lands on the first corner
function drawClick(e) {
  const pts = planDraw.pts;
  if (pts.length >= 3) {
    const first = $('#fp-svg').querySelector('.fp-draw-corner.first')?.getBoundingClientRect();
    if (first && Math.hypot(e.clientX - (first.x + first.width / 2), e.clientY - (first.y + first.height / 2)) < 16) return finishDraw();
  }
  const q = drawPoint(svgPoint(e)), last = pts[pts.length - 1];
  if (last && last[0] === q[0] && last[1] === q[1]) return;
  pts.push(q);
  renderPlanSvg();
  renderPlanSide();
}
function finishDraw() {
  let pts = planDraw.pts.map(p => [...p]);
  if (polyArea2(pts) < 0) pts.reverse();   // corners go clockwise, whichever way they were drawn
  if (!polyValid(pts)) return toast(t('plan.err_draw'));
  const r = { id: planId(), name: planDraw.name, sensor: planDraw.sensor, x: 0, y: 0, w: 0, h: 0, height: null, cut: null };
  setPoints(r, pts);
  plan.rooms.push(r);
  planDraw = null;
  planSel = { room: r.id };
  planChanged();
  renderPlan();
}
function drawAction(action) {
  if (action === 'finish') return finishDraw();
  if (action === 'undo') planDraw.pts.pop();
  else planDraw = null;
  renderPlanSvg();
  renderPlanSide();
}

// A new room goes to the right of the others, at the top
function addRoom(form) {
  const get = k => form.querySelector(`[data-field="${k}"]`).value;
  if (get('shape') === 'poly') {   // drawn corner by corner on the plan
    planDraw = { name: get('name').trim(), sensor: get('sensor'), pts: [], hover: null };
    if (!planDraw.name && planDraw.sensor) planDraw.name = nameOf(planDraw.sensor);
    planSel = null;
    renderPlanSvg();
    renderPlanSide();
    return;
  }
  const w = parseM(get('w')), h = parseM(get('h'));
  if (!w || !h) return toast(t('plan.err_size'));
  const r = { id: planId(), name: get('name').trim(), sensor: get('sensor'), w, h, height: null, cut: null };
  if (get('shape') === 'l') {
    const cw = parseM(get('cw')), ch = parseM(get('ch'));
    if (!cw || !ch || cw > w - 10 || ch > h - 10) return toast(t('plan.err_cut'));
    r.cut = { corner: get('corner'), w: cw, h: ch };
  }
  r.x = plan.rooms.length ? Math.max(...plan.rooms.map(o => o.x + o.w)) + 60 : 0;
  r.y = plan.rooms.length ? Math.min(...plan.rooms.map(o => o.y)) : 0;
  if (!r.name && r.sensor) r.name = nameOf(r.sensor);
  plan.rooms.push(r);
  const v = planView;   // a new room out of the view shows the whole plan again
  if (v && (r.x < v.x || r.y < v.y || r.x + r.w > v.x + v.w || r.y + r.h > v.y + v.h)) planView = null;
  planSel = { room: r.id };
  planChanged();
  renderPlan();
}

function applyField(input) {
  const key = input.dataset.field, v = input.type === 'checkbox' ? input.checked : input.value;
  if (key === 'ceiling') {
    // The side panel is not drawn again: that would drop the click on its button and the fields of a new room
    const h = parseM(v);
    if (!(h >= 150 && h <= 600)) return toast(t('plan.err_height'));
    plan.height = h;
    planChanged();
    renderPlanSvg();
    return;
  } else if (planSel?.item) {
    const it = planItem(planSel.item), room = planRoom(it.room);
    if (key === 'isensor') it.sensor = v;
    else if (key === 'iplant') it.plant = v;
    else if (key === 'iplug') it.plug = v;
    else if (key === 'flip') it.flip = v;
    else if (key === 'outward') it.inward = !v;
    else if (key === 'wall') it.wall = Number(v);
    else { const n = key === 'at' ? Math.round(Number(String(v).replace(',', '.')) * 100) : parseM(v); if (n == null || isNaN(n)) return toast(t('plan.err_size')); it[key] = n; }
    fitItems(room);
  } else if (planSel?.room) {
    const r = planRoom(planSel.room);
    if (key === 'name') r.name = v.trim();
    else if (key === 'sensor') r.sensor = v;
    else if (key === 'shape') {
      if (v === 'poly') { const pts = roomOutline(r).map(p => [...p]); r.cut = null; r.locked = []; setPoints(r, pts); }
      else { r.points = null; delete r.locked; r.cut = v === 'l' ? { corner: 'ne', w: snap(r.w / 3), h: snap(r.h / 3) } : null; }
    }
    else if (key === 'side') {
      const n = parseM(v);
      if (!n) return toast(t('plan.err_size'));
      if (!setWallLength(r, Number(input.dataset.i), n)) { renderSideSoon(); return; }
    }
    else if (key === 'corner') r.cut.corner = v;
    else if (key === 'height') { const h = v.trim() ? parseM(v) : null; if (h != null && (h < 150 || h > 600)) return toast(t('plan.err_height')); r.height = h; }
    else {
      const n = parseM(v);
      if (!n) return toast(t('plan.err_size'));
      if (key === 'cw' || key === 'ch') {
        const lim = key === 'cw' ? r.w : r.h;
        if (n > lim - 10) return toast(t('plan.err_cut'));
        r.cut[key === 'cw' ? 'w' : 'h'] = n;
      } else {
        r[key] = Math.max(20, n);
        if (r.cut) { r.cut.w = Math.min(r.cut.w, r.w - 10); r.cut.h = Math.min(r.cut.h, r.h - 10); }
      }
    }
    fitItems(r);
  } else return;   // the fields of the new room wait for its button
  planChanged();
  renderPlanSvg();
  renderSideSoon();
}

// A change event fires when a field loses focus, often because a button of the side panel was just pressed. Drawing
// the panel again at that moment removes the button before its click, so it waits until the press is over.
let planSidePress = false, planSidePending = false;
function renderSideSoon() {
  if (planSidePress) planSidePending = true;
  else renderPlanSide();
}
function endSidePress() {
  planSidePress = false;
  if (!planSidePending) return;
  planSidePending = false;
  setTimeout(renderPlanSide);
}

function addItem(kind) {
  const r = planRoom(planSel.room), walls = roomWalls(r);
  let it;
  // A sensor starts near a corner of the room, away from its name in the middle
  if (POINT_KINDS.includes(kind)) {
    const [px, py] = roomParts(r)[0];
    it = { kind, x: px + 30, y: py + 30 };
    // Linked to start with: the room's sensor, a plant of this room not placed yet, or a plug not placed yet
    const placed = new Set(plan.items.filter(i => i.kind === kind).map(i => i[kind]));
    if (kind === 'sensor') it.sensor = r.sensor;
    else if (kind === 'plant') it.plant = (state.plants || []).find(p => p.id && !placed.has(p.id) && p.location === r.sensor)?.id
      || (state.plants || []).find(p => p.id && !placed.has(p.id))?.id || '';
    else it.plug = (state.plugs || []).find(g => !placed.has(g.id) && g.room === r.sensor)?.id
      || (state.plugs || []).find(g => !placed.has(g.id))?.id || '';
  }
  else {
    const wall = kind === 'radiator' ? Math.max(0, walls.findIndex(wl => wl.dy === 0 && wl.dx > 0)) : 0;   // on the top wall to begin with
    const len = Math.min(PLAN_DEFAULT_LEN[kind], walls[wall].len);
    it = { kind, wall, len, at: snap((walls[wall].len - len) / 2), flip: false, inward: true };
  }
  it.id = planId();
  it.room = r.id;
  plan.items.push(it);
  planSel = { room: r.id, item: it.id };
  planChanged();
  renderPlanSvg();
  renderPlanSide();
}

function deleteSelected() {
  if (planSel?.item) plan.items = plan.items.filter(i => i.id !== planSel.item);
  else if (planSel?.room) {
    plan.rooms = plan.rooms.filter(r => r.id !== planSel.room);
    plan.items = plan.items.filter(i => i.room !== planSel.room);
  }
  planSel = null;
  planChanged();
  renderPlanSvg();
  renderPlanSide();
}

// ---------- pointer: select, move rooms and items, resize rooms ----------

function svgPoint(e) {
  const svg = $('#fp-svg'), p = svg.createSVGPoint();
  p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
// The nearest edge of another room within reach, for one edge of the moving room
function magnet(value, edges) {
  let best = null;
  for (const e of edges) if (Math.abs(e - value) < PLAN_MAGNET && (best == null || Math.abs(e - value) < Math.abs(best - value))) best = e;
  return best;
}
function moveRoom(r, x, y) {
  const others = plan.rooms.filter(o => o !== r);
  const xs = others.flatMap(o => [o.x, o.x + o.w]), ys = others.flatMap(o => [o.y, o.y + o.h]);
  const left = magnet(x, xs), right = magnet(x + r.w, xs), top = magnet(y, ys), bottom = magnet(y + r.h, ys);
  x = left != null ? left : right != null ? right - r.w : snap(x);
  y = top != null ? top : bottom != null ? bottom - r.h : snap(y);
  r.x = clamp(x, 0, 10000 - r.w); r.y = clamp(y, 0, 10000 - r.h);
}
function resizeRoom(r, side, p) {
  const others = plan.rooms.filter(o => o !== r);
  const edge = (v, list) => magnet(v, list) ?? snap(v);
  const xs = others.flatMap(o => [o.x, o.x + o.w]), ys = others.flatMap(o => [o.y, o.y + o.h]);
  if (side === 'e') r.w = Math.max(20, edge(p.x, xs) - r.x);
  if (side === 's') r.h = Math.max(20, edge(p.y, ys) - r.y);
  if (side === 'w') { const right = r.x + r.w, x = Math.max(0, Math.min(edge(p.x, xs), right - 20)); r.x = x; r.w = right - x; }
  if (side === 'n') { const bottom = r.y + r.h, y = Math.max(0, Math.min(edge(p.y, ys), bottom - 20)); r.y = y; r.h = bottom - y; }
  if (r.cut) { r.cut.w = Math.min(r.cut.w, r.w - 10); r.cut.h = Math.min(r.cut.h, r.h - 10); }
  fitItems(r);
}
function moveItem(it, p) {
  const r = planRoom(it.room), lx = p.x - r.x, ly = p.y - r.y;
  if (isPoint(it)) { it.x = clamp(snap(lx), 0, r.w); it.y = clamp(snap(ly), 0, r.h); return; }
  // The wall nearest to the pointer, and the place on it
  let best = null;
  roomWalls(r).forEach((wl, i) => {
    const t = clamp((lx - wl.a[0]) * wl.dx + (ly - wl.a[1]) * wl.dy, 0, wl.len);
    const d = Math.hypot(wl.a[0] + wl.dx * t - lx, wl.a[1] + wl.dy * t - ly);
    if (!best || d < best.d) best = { i, t, d, len: wl.len };
  });
  it.wall = best.i;
  it.len = Math.min(it.len, best.len);
  it.at = clamp(snap(best.t - it.len / 2), 0, best.len - it.len);
}

// What the last press touched, and whether it became a drag: with the pointer captured, the click that follows lands on
// the drawing itself
let planPressTarget = null, planPressMoved = false;
function planPointerDown(e) {
  planPressTarget = e.target;
  planPressMoved = false;
  if (planWallEdit) closeWallEdit();
  // Seen, not edited, a mouse pans the plan; a finger scrolls the page, and the buttons zoom
  if (e.button > 0 || (!planEditing && e.pointerType === 'touch')) return;
  planPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  $('#fp-svg').setPointerCapture(e.pointerId);
  e.preventDefault();
  if (planPointers.size === 2) {   // a second finger: pinch to zoom and pan, and what the first one moved stays
    if (planDrag?.moved && planDrag.kind !== 'pan') planChanged();
    const [a, b] = [...planPointers.values()], v = planBox();
    planDrag = { kind: 'pinch', view0: v, dist0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
                 at: viewPoint(v, (a.x + b.x) / 2, (a.y + b.y) / 2), moved: true };
    return;
  }
  if (planPointers.size > 2) return;
  if (!planEditing || planDraw) {   // while drawing, a click puts a corner and a drag pans
    planDrag = { kind: 'pan', view0: planBox(), x0: e.clientX, y0: e.clientY, moved: false };
    return;
  }
  const corner = e.target.closest('[data-corner]');
  if (corner) {
    planDrag = { kind: 'corner', room: planSel.room, i: Number(corner.dataset.corner), x0: e.clientX, y0: e.clientY, moved: false, box: planBox() };
    return;
  }
  const handle = e.target.closest('[data-handle]'), roomEl = e.target.closest('[data-room]');
  let itemEl = e.target.closest('[data-item]'), autoEl = e.target.closest('[data-auto-kind]');
  if (itemEl && !modeKinds().includes(planItem(itemEl.dataset.item)?.kind)) itemEl = null;
  if (autoEl && planMode !== 'place') autoEl = null;
  if (!itemEl && !autoEl && planMode !== 'build') {   // placing, a room is only chosen, and a drag on it moves the view
    planDrag = { kind: 'pan', view0: planBox(), x0: e.clientX, y0: e.clientY, moved: false, select: roomEl?.dataset.room };
    return;
  }
  const p = svgPoint(e);
  if (handle) planDrag = { kind: 'resize', side: handle.dataset.handle, room: planSel.room };
  else if (itemEl) { const it = planItem(itemEl.dataset.item); planSel = { room: it.room, item: it.id }; planDrag = { kind: 'item', item: it.id }; }
  else if (autoEl) {   // a plant or plug shown in its room by its setting becomes an item of the plan when touched
    const kind = autoEl.dataset.autoKind;
    const it = { id: planId(), kind, room: autoEl.dataset.roomOf, [kind]: autoEl.dataset.autoId,
                 x: Number(autoEl.dataset.x), y: Number(autoEl.dataset.y) };
    plan.items.push(it);
    planSel = { room: it.room, item: it.id };
    planDrag = { kind: 'item', item: it.id, created: true };
  }
  else if (roomEl) { const r = planRoom(roomEl.dataset.room); planSel = { room: r.id }; planDrag = { kind: 'room', room: r.id, dx: p.x - r.x, dy: p.y - r.y }; }
  else {   // the background pans the view; a plain click on it clears the selection
    planDrag = { kind: 'pan', view0: planBox(), x0: e.clientX, y0: e.clientY, moved: false };
    return;
  }
  Object.assign(planDrag, { x0: e.clientX, y0: e.clientY, moved: false, box: planBox() });
  renderPlanSvg();
  renderPlanSide();
}
function planPointerMove(e) {
  if (planPointers.has(e.pointerId)) planPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const d = planDrag;
  if (planDraw && !d && e.pointerType === 'mouse' && planDraw.pts.length) {   // the next wall follows the mouse
    planDraw.hover = drawPoint(svgPoint(e));
    renderPlanSvg();
  }
  if (!d) return;
  if (d.kind === 'pinch') {
    const [a, b] = [...planPointers.values()];
    if (!b) return;
    const v = d.view0, w = clamp(v.w * d.dist0 / (Math.hypot(a.x - b.x, a.y - b.y) || 1), PLAN_VIEW_MIN, PLAN_VIEW_MAX), k = w / v.w;
    // The plan point first under the middle of the fingers stays under it
    const box = $('#fp-svg').getBoundingClientRect(), mx = (a.x + b.x) / 2 - box.left, my = (a.y + b.y) / 2 - box.top;
    planView = { x: d.at.x - mx * w / box.width, y: d.at.y - my * v.h * k / box.height, w, h: v.h * k };
    renderPlanSvg();
    return;
  }
  if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < PLAN_DRAG_PX) return;
  d.moved = true;
  if (d.kind === 'pan') {
    const box = $('#fp-svg').getBoundingClientRect(), v = d.view0;
    planView = { ...v, x: v.x - (e.clientX - d.x0) * v.w / box.width, y: v.y - (e.clientY - d.y0) * v.h / box.height };
    renderPlanSvg();
    return;
  }
  const p = svgPoint(e);
  if (d.kind === 'corner') moveCorner(planRoom(d.room), d.i, p);
  else if (d.kind === 'room') moveRoom(planRoom(d.room), p.x - d.dx, p.y - d.dy);
  else if (d.kind === 'resize') resizeRoom(planRoom(d.room), d.side, p);
  else moveItem(planItem(d.item), p);
  renderPlanSvg();
}
function planPointerUp(e) {
  planPointers.delete(e.pointerId);
  const d = planDrag;
  if (!d) return;
  planPressMoved = !!d.moved;
  if (d.kind === 'pinch') {   // lifting one finger ends the pinch; the other one does nothing more
    if (!planPointers.size) planDrag = null;
    return;
  }
  planDrag = null;
  if (d.kind === 'pan') {
    if (d.moved || !planEditing) return;
    if (planDraw) return drawClick(e);
    if (planMode === 'north') {   // the wall nearest to the click, of any room
      const hit = anyWallAt(e);
      planSel = hit ? { room: hit.room } : null;
      renderPlanSvg();
      renderPlanSide();
      if (hit) openWallEdit(planRoom(hit.room), hit.i);
      else closeWallEdit();
      return;
    }
    planSel = d.select ? { room: d.select } : null;
    renderPlanSvg();
    renderPlanSide();
    return;
  }
  if (d.moved || d.created) planChanged();
  renderPlanSvg();
  renderPlanSide();
  // A click, not a drag, on a wall of the selected room opens the field for its length
  if (e.type === 'pointerup' && !d.moved && (d.kind === 'room' || d.kind === 'resize')) {
    const i = wallAt(e);
    if (i != null) openWallEdit(planRoom(planSel.room), i);
  }
}
// The wheel, or a pinch on a touchpad, zooms around the pointer
function planWheel(e) {
  if (!planEditing && !e.ctrlKey) return;   // seen, the wheel scrolls the page; a touchpad pinch still zooms
  e.preventDefault();
  const p = svgPoint(e);
  zoomPlan(Math.exp(clamp(e.deltaY, -100, 100) * (e.ctrlKey ? 0.01 : 0.002)), p.x, p.y);
}

// ---------- the length of one wall, typed next to it ----------

let planWallEdit = null;   // { room, i }: the wall whose length is being typed
// The wall of the selected room under a click, if one is close enough
// The wall of any room nearest to the pointer, if it is close enough: { room, i }
function anyWallAt(e) {
  let best = null;
  for (const r of plan.rooms) {
    const i = wallAt(e, r);
    if (i == null) continue;
    const d = wallDistance(e, r, i);
    if (!best || d < best.d) best = { room: r.id, i, d };
  }
  return best;
}
function wallDistance(e, r, i) {
  const p = svgPoint(e), wl = roomWalls(r)[i], lx = p.x - r.x, ly = p.y - r.y;
  const at = clamp((lx - wl.a[0]) * wl.dx + (ly - wl.a[1]) * wl.dy, 0, wl.len);
  return Math.hypot(wl.a[0] + wl.dx * at - lx, wl.a[1] + wl.dy * at - ly);
}
function wallAt(e, room) {
  const r = room || (planSel && planRoom(planSel.room));
  if (!r) return null;
  const p = svgPoint(e), box = planBox(), tol = 14 * box.w / ($('#fp-svg').clientWidth || 800);
  let best = null;
  roomWalls(r).forEach((wl, i) => {
    const lx = p.x - r.x, ly = p.y - r.y, at = clamp((lx - wl.a[0]) * wl.dx + (ly - wl.a[1]) * wl.dy, 0, wl.len);
    const d = Math.hypot(wl.a[0] + wl.dx * at - lx, wl.a[1] + wl.dy * at - ly);
    if (d < tol && (!best || d < best.d)) best = { i, d };
  });
  return best && best.i;
}
function openWallEdit(r, i) {
  planWallEdit = { room: r.id, i };
  const wl = roomWalls(r)[i], form = $('#fp-wall-edit');
  $('#fp-wall-name').textContent = `${wallName(r, wl, i)}${r.name ? ' · ' + r.name : ''}`;
  $('#fp-wall-len').value = fmtM(wl.len);
  const north = planMode === 'north';
  $('#fp-wall-len-row').hidden = north;
  $('#fp-wall-bearing-row').hidden = !north;
  const facing = wallFacing(wl);
  $('#fp-wall-bearing').value = facing ?? '';
  $('#fp-wall-bearing').dataset.was = facing ?? '';
  $('#fp-wall-compass').hidden = !compassAvailable();
  renderWallLock();
  form.hidden = false;
  // Next to the middle of the wall, inside the drawing
  const svg = $('#fp-svg'), pt = svg.createSVGPoint();
  pt.x = r.x + (wl.a[0] + wl.b[0]) / 2; pt.y = r.y + (wl.a[1] + wl.b[1]) / 2;
  const q = pt.matrixTransform(svg.getScreenCTM()), host = form.offsetParent.getBoundingClientRect();
  form.style.left = clamp(q.x - host.left - form.offsetWidth / 2, 8, host.width - form.offsetWidth - 8) + 'px';
  form.style.top = clamp(q.y - host.top + 14, 8, host.height - form.offsetHeight - 8) + 'px';
  const focus = north ? $('#fp-wall-bearing') : $('#fp-wall-len');
  focus.focus();
  focus.select();
}
function renderWallLock() {
  const r = planRoom(planWallEdit.room), b = $('#fp-wall-lock');
  b.hidden = !r.points;   // only the walls of a polygon lock
  if (b.hidden) return;
  const on = (r.locked || []).includes(planWallEdit.i), label = t(on ? 'plan.unlock' : 'plan.lock');
  b.classList.toggle('active', on);
  b.setAttribute('aria-pressed', on);
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = `<i class="${on ? 'cil-lock-locked' : 'cil-lock-unlocked'}"></i>`;
}
function closeWallEdit() {
  planWallEdit = null;
  $('#fp-wall-edit').hidden = true;
}
$('#fp-wall-edit').addEventListener('submit', e => {
  e.preventDefault();
  const r = planWallEdit && planRoom(planWallEdit.room), n = parseM($('#fp-wall-len').value);
  if (!r) return closeWallEdit();
  if (planMode !== 'north' && !n) return toast(t('plan.err_size'));
  // The bearing out of this wall, read on a compass, sets where north is for the whole plan
  const typed = $('#fp-wall-bearing').value.trim();
  if (typed !== $('#fp-wall-bearing').dataset.was) {
    const b = Number(typed.replace(',', '.'));
    if (typed && !(b >= 0 && b <= 360)) return toast(t('plan.err_bearing'));
    const wl = roomWalls(r)[planWallEdit.i];
    plan.north = typed ? Math.round(((b - screenAngle(-wl.nx, -wl.ny)) % 360 + 360) % 360) : null;
  }
  if (planMode !== 'north' && Math.abs(n - roomWalls(r)[planWallEdit.i].len) >= .5 && !setWallLength(r, planWallEdit.i, n)) return;
  closeWallEdit();
  planChanged();
  renderPlanSvg();
  renderPlanSide();
});
// The compass of a phone: the bearing the top of the phone points to, held flat. iOS gives it as webkitCompassHeading
// (after asking), Android as the alpha of deviceorientationabsolute, counted the other way round.
// On every phone the button shows; if the compass can't be read, it says why
const compassAvailable = () => matchMedia('(pointer: coarse)').matches;
async function readCompass() {
  // Browsers give the compass only to pages opened over https
  if (!window.isSecureContext) throw new Error(t('plan.err_compass_https'));
  if (!('DeviceOrientationEvent' in window)) throw new Error(t('plan.err_compass'));
  if (typeof DeviceOrientationEvent.requestPermission === 'function' && await DeviceOrientationEvent.requestPermission() !== 'granted') {
    throw new Error(t('plan.err_compass'));
  }
  return new Promise((resolve, reject) => {
    let last = null;
    const take = e => {
      const heading = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? (360 - e.alpha) % 360 : null);
      if (heading != null) last = heading;
    };
    const type = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    addEventListener(type, take);
    // A second of readings, so the needle settles; the last one counts
    setTimeout(() => {
      removeEventListener(type, take);
      last == null ? reject(new Error(t('plan.err_compass'))) : resolve(Math.round(last) % 360);
    }, 1200);
  });
}
$('#fp-wall-compass').addEventListener('click', async () => {
  const b = $('#fp-wall-compass');
  b.disabled = true;
  try { $('#fp-wall-bearing').value = await readCompass(); }
  catch (err) { toast(err.message); }
  finally { b.disabled = false; }
});
$('#fp-wall-lock').addEventListener('click', () => {
  toggleLock(planRoom(planWallEdit.room), planWallEdit.i);
  renderWallLock();
  planChanged();
  renderPlanSvg();
  renderPlanSide();
});
$('#fp-wall-edit').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeWallEdit(); } });

// Arrow keys move what is selected by 5 cm, or 50 cm with Shift
function planKey(e) {
  if (planDraw && planEditing && currentTab() === 'plan' && !e.target.closest('input, select, textarea')) {
    const action = { Enter: 'finish', Backspace: 'undo', Escape: 'cancel' }[e.key];
    if (!action) return;
    e.preventDefault();
    if (action !== 'finish' || planDraw.pts.length >= 3) drawAction(action);
    return;
  }
  if (!planEditing || !planSel || currentTab() !== 'plan' || e.target.closest('input, select, textarea')) return;
  const step = e.shiftKey ? 50 : PLAN_SNAP, dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return;
  e.preventDefault();
  const [dx, dy] = dir.map(v => v * step);
  if (planSel.item) {
    const it = planItem(planSel.item), room = planRoom(it.room);
    if (isPoint(it)) { it.x = clamp(it.x + dx, 0, room.w); it.y = clamp(it.y + dy, 0, room.h); }
    else { const wl = roomWalls(room)[it.wall]; it.at = clamp(it.at + dx * wl.dx + dy * wl.dy, 0, wl.len - it.len); }
  } else {
    if (!planBuilding()) return;
    const r = planRoom(planSel.room);
    r.x = clamp(r.x + dx, 0, 10000 - r.w); r.y = clamp(r.y + dy, 0, 10000 - r.h);
  }
  planChanged();
  renderPlanSvg();
  renderPlanSide();
}

$('#fp-svg').addEventListener('pointerdown', planPointerDown);
$('#fp-svg').addEventListener('pointermove', planPointerMove);
for (const type of ['pointerup', 'pointercancel']) $('#fp-svg').addEventListener(type, planPointerUp);
$('#fp-svg').addEventListener('wheel', planWheel, { passive: false });
$('#fp-zoom').addEventListener('click', e => {
  const b = e.target.closest('[data-fp-zoom]');
  if (!b) return;
  if (b.dataset.fpZoom === 'fit') { planView = null; renderPlanSvg(); }
  else zoomPlan(b.dataset.fpZoom === 'in' ? 1 / 1.4 : 1.4);
});
document.addEventListener('keydown', planKey);
$('#fp-edit').addEventListener('click', () => setPlanMode(planMode === 'build' ? null : 'build'));
$('#fp-place').addEventListener('click', () => setPlanMode(planMode === 'place' ? null : 'place'));
$('#fp-orient').addEventListener('click', () => setPlanMode(planMode === 'north' ? null : 'north'));
// When the drawing changes size (the page is shown, the window or the sidebar changes) its texts are sized again
let planSize = '';
new ResizeObserver(([entry]) => {
  const { width, height } = entry.contentRect, size = `${Math.round(width)}x${Math.round(height)}`;
  if (!width || size === planSize) return;
  planSize = size;
  if (plan && !planDrag) renderPlanSvg();
}).observe($('#fp-svg'));
$('#fp-metric').addEventListener('click', e => {
  const b = e.target.closest('[data-fp-metric]');
  if (!b) return;
  planMetric = b.dataset.fpMetric;
  $('#fp-metric').querySelectorAll('[data-fp-metric]').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', x === b); });
  renderPlanSvg();
});
$('#fp-side').addEventListener('change', e => {
  const input = e.target.closest('[data-field]');
  if (!input) return;
  if (input.closest('#fp-new')) {   // the form of a new room only shows or hides the fields of an L
    if (input.dataset.field === 'shape') input.form.querySelectorAll('[data-shapes]').forEach(el => el.hidden = !el.dataset.shapes.split(',').includes(input.value));
    return;
  }
  applyField(input);
});
$('#fp-side').addEventListener('pointerdown', () => { planSidePress = true; });
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, endSidePress);
$('#fp-side').addEventListener('submit', e => { e.preventDefault(); addRoom(e.target); });
$('#fp-side').addEventListener('click', e => {
  const add = e.target.closest('[data-fp-add]');
  if (add) return addItem(add.dataset.fpAdd);
  const draw = e.target.closest('[data-fp-draw]');
  if (draw) return drawAction(draw.dataset.fpDraw);
  const lock = e.target.closest('[data-fp-lock]');
  if (lock) {
    toggleLock(planRoom(planSel.room), Number(lock.dataset.fpLock));
    planChanged();
    renderPlanSvg();
    renderPlanSide();
    return;
  }
  const split = e.target.closest('[data-fp-split], [data-fp-uncorner]');
  if (split) {
    const r = planRoom(planSel.room);
    if (split.dataset.fpSplit != null) splitSide(r, Number(split.dataset.fpSplit));
    else removeCorner(r, Number(split.dataset.fpUncorner));
    planChanged();
    renderPlanSvg();
    renderPlanSide();
    return;
  }
  if (e.target.closest('[data-fp-delete]')) return deleteSelected();
  if (e.target.closest('[data-fp-north-clear]')) { plan.north = null; closeWallEdit(); planChanged(); renderPlanSvg(); renderPlanSide(); return; }
  if (e.target.closest('[data-fp-back]')) { planSel = planSel?.item ? { room: planSel.room } : null; renderPlanSvg(); renderPlanSide(); }
});
