// Numbers that count to their new value when it changes. count() writes a number like num(), inside a span with a key
// that stays the same between renders (such as 'room-t-<sensor>'). When a render brings a different value for that key,
// the span counts from the value shown before to the new one. The first time, and with reduced motion, it just shows it.
// It works on any render, however the HTML is built: an observer picks up the spans as they are added to the page.
// A render in the middle of a count goes on with it: the same target keeps its course, a new one starts from where it is.

const COUNT_MS = 600;
const shownCount = {};   // key -> last value rendered
const counting = {};     // key -> { from, to, start } while it counts
const count = (key, v, dec = 1) => (v === '' || v == null || isNaN(v)) ? num(v, dec)
  : `<span class="tabular" data-count="${esc(key)}" data-value="${Number(v)}" data-dec="${dec}">${num(v, dec)}</span>`;

const countProgress = (run, now) => run.start == null ? 0 : Math.min(1, (now - run.start) / COUNT_MS);
const countValue = (run, now) => run.from + (run.to - run.from) * (1 - (1 - countProgress(run, now)) ** 3);

function runCount(el, key, run, dec) {
  const step = now => {
    if (!el.isConnected || counting[key] !== run) return;   // replaced by a newer render or count, which goes on
    run.start ??= now;   // timed from the first frame: its timestamp can be earlier than the moment it was asked for
    el.textContent = num(countValue(run, now), dec);
    if (countProgress(run, now) < 1) requestAnimationFrame(step); else delete counting[key];
  };
  el.textContent = num(countValue(run, performance.now()), dec);   // before the page is painted: the new value never flashes
  requestAnimationFrame(step);
}

function startCounts(root) {
  const found = root.matches('[data-count]') ? [root] : root.querySelectorAll('[data-count]');
  for (const el of found) {
    const key = el.dataset.count, to = Number(el.dataset.value), dec = Number(el.dataset.dec);
    const previous = shownCount[key], run = counting[key];
    shownCount[key] = to;
    if (run && run.to === to) { runCount(el, key, run, dec); continue; }
    if (previous == null || previous === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { delete counting[key]; continue; }
    const from = run ? countValue(run, performance.now()) : previous;
    runCount(el, key, counting[key] = { from, to, start: null }, dec);
  }
}
new MutationObserver(changes => changes.forEach(c => c.addedNodes.forEach(n => { if (n.nodeType === 1) startCounts(n); })))
  .observe(document.body, { childList: true, subtree: true });
