// Swipe actions on table rows (a table marked data-swipe-rows, rows data-swipe-row), on a phone, where the table is
// laid out as a list (app.css, .swipe-table). Swiping a row to the left slides it aside and brings in its action
// buttons (its last cell) from the right edge; let go past half of them and they stay open, else the row slides back.
// One row is open at a time; a tap elsewhere or a vertical scroll closes it. With a mouse the buttons are always there.

const SWIPE_START_PX = 10, SWIPE_MS = 220;
const swipeOn = () => matchMedia('(max-width: 767.98px)').matches;
let swipe = null, openRow = null;

function setSwipe(row, x, animate) {
  row.classList.toggle('swipe-snap', !!animate);
  row.style.setProperty('--swipe', x + 'px');
  row.classList.toggle('swiped', x < 0);
}
function closeSwipe(row = openRow, animate = true) {
  if (!row) return;
  setSwipe(row, 0, animate && !matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (row === openRow) openRow = null;
}
// Room for the buttons when open: a block of 4.5rem each, and the gaps around them
const trayWidth = row => {
  const n = row.querySelectorAll('.col-actions > .btn').length, rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return n ? Math.round(n * 4.5 * rem + (n - 1) * .4 * rem + .9 * rem) : 0;
};

document.addEventListener('pointerdown', e => {
  const row = e.target.closest('[data-swipe-rows] [data-swipe-row]');
  if (openRow && openRow !== row) closeSwipe();
  if (!row || e.pointerType === 'mouse' || !swipeOn() || e.target.closest('.col-actions')) return;
  const start = parseFloat(row.style.getPropertyValue('--swipe')) || 0;
  swipe = { row, id: e.pointerId, x: e.clientX, y: e.clientY, start, active: false };
});
document.addEventListener('pointermove', e => {
  const s = swipe;
  if (!s || e.pointerId !== s.id) return;
  const dx = e.clientX - s.x, dy = e.clientY - s.y;
  if (!s.active) {
    if (Math.abs(dy) > SWIPE_START_PX && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; }   // a scroll
    if (Math.abs(dx) < SWIPE_START_PX) return;
    s.width = trayWidth(s.row);
    if (!s.width) { swipe = null; return; }   // nothing to do on this row
    s.active = true;
  }
  // Past the buttons it only stretches a little further, with resistance
  let x = s.start + dx;
  if (x < -s.width) x = -s.width - Math.sqrt(-s.width - x) * 3;
  setSwipe(s.row, Math.min(0, x));
});
function endSwipe(e) {
  const s = swipe;
  if (!s || e.pointerId !== s.id) return;
  swipe = null;
  if (!s.active) return;
  const x = parseFloat(s.row.style.getPropertyValue('--swipe')) || 0, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (-x > s.width / 2) { setSwipe(s.row, -s.width, !reduce); openRow = s.row; navigator.vibrate?.(6); }
  else closeSwipe(s.row);
  swipeEndedAt = Date.now();
}
// The click that ends a swipe is not a tap on the row or on a button under the finger
let swipeEndedAt = 0;
document.addEventListener('click', e => { if (Date.now() - swipeEndedAt < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
document.addEventListener('pointerup', endSwipe);
document.addEventListener('pointercancel', e => { if (swipe?.active && e.pointerId === swipe.id) endSwipe(e); else if (swipe?.id === e.pointerId) swipe = null; });
addEventListener('scroll', () => { if (openRow && !swipe) closeSwipe(); }, { passive: true });
// After an action the table is drawn again: nothing stays open
new MutationObserver(() => { if (openRow && !openRow.isConnected) openRow = null; }).observe(document.body, { childList: true, subtree: true });
