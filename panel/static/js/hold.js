// Deleting and opening a window start with a long press: holding the button (mouse, finger, or Enter/Space) fills it
// with its own colour from left to right, at a steady pace so the fill reads as the time left. When it is full the
// button is clicked, and its handler asks for confirmation as before, with the details. Letting go earlier empties it
// and a note says to hold: the text whose key is the value of data-hold (by default the one for deleting).
// A plain click on these buttons does nothing else.

const HOLD_MS = 900;
let holding = null, holdTimer = null, holdHintAt = 0;
// After a hold made with the keyboard the key is still down: its repeats must not answer the dialog that opens
let holdKeyDown = false;

function startHold(b) {
  cancelHold(false);
  holding = b;
  b.style.setProperty('--hold-ms', HOLD_MS + 'ms');
  b.classList.toggle('hold-icon', !b.textContent.trim());   // an icon alone fills solid; CSS cannot see text nodes
  b.classList.remove('held');
  b.classList.add('holding');
  holdTimer = setTimeout(finishHold, HOLD_MS);
}
function cancelHold(hint) {
  const b = holding;
  if (!b) return;
  clearTimeout(holdTimer);
  holding = null;
  b.classList.remove('holding');
  if (hint && Date.now() - holdHintAt > 2500) {   // one note at a time, not one per tap
    holdHintAt = Date.now();
    toast(t(b.dataset.hold || 'hold.hint'), 'secondary');
  }
}
function finishHold() {
  const b = holding;
  holding = null;
  b.classList.replace('holding', 'held');
  navigator.vibrate?.(20);
  b.dataset.holdDone = '';
  b.click();
  delete b.dataset.holdDone;
  setTimeout(() => b.classList.remove('held'), 400);
}

// Only the click made by a completed hold reaches the handlers of the button
document.addEventListener('click', e => {
  const b = e.target.closest('[data-hold]');
  if (b && !('holdDone' in b.dataset)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('[data-hold]');
  if (b && e.button === 0 && !b.disabled) startHold(b);
});
document.addEventListener('pointerup', () => cancelHold(true));
document.addEventListener('pointercancel', () => cancelHold(false));   // the finger started scrolling
document.addEventListener('pointerout', e => { if (holding && e.target.closest('[data-hold]') === holding && !holding.contains(e.relatedTarget)) cancelHold(false); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const b = e.target.closest?.('[data-hold]');
  if (b) {
    e.preventDefault();   // no click from the key itself
    if (!e.repeat) { holdKeyDown = true; startHold(b); }
  } else if (holdKeyDown) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
document.addEventListener('keyup', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (holdKeyDown && !e.target.closest?.('[data-hold]')) e.preventDefault();   // Space would click on keyup
  holdKeyDown = false;
  if (holding) cancelHold(true);
}, true);
document.addEventListener('contextmenu', e => { if (e.target.closest('[data-hold]')) e.preventDefault(); });   // long press on phones
