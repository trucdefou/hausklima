// Groups of buttons where one is chosen (Temperature/Humidity, zoom axis, views, period presets; marked data-segmented)
// slide the highlight from the button chosen before to the new one, easing in and out, instead of switching at once.
// The highlight is drawn by the group (its ::before, under the buttons), so the buttons and their borders stay as they
// are. Some groups are drawn again when clicked: they are found again by their place in the same [data-controls].

const SEGMENT_MS = 220;
let segmentClick = null;

// Before the handlers of the click: where the highlight is now
document.addEventListener('click', e => {
  segmentClick = null;
  const b = e.target.closest('[data-segmented] > button');
  if (!b || b.classList.contains('active') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const group = b.parentElement, old = group.querySelector(':scope > .active');
  if (!old) return;
  const scope = group.closest('[data-controls]');
  segmentClick = { group, scope, index: scope ? [...scope.querySelectorAll('[data-segmented]')].indexOf(group) : -1,
                   oldIndex: [...group.children].indexOf(old), from: old.getBoundingClientRect() };
}, true);

// After them (this listener comes last), before the page is painted: slide from there to the new active button
document.addEventListener('click', () => {
  const c = segmentClick;
  segmentClick = null;
  const group = c && (c.group.isConnected ? c.group : c.scope?.querySelectorAll('[data-segmented]')[c.index]);
  const now = group?.querySelector(':scope > .active'), old = group?.children[c?.oldIndex];
  if (!now) return;
  // Marked before anything is measured: measuring would start CoreUI's colour fade on the two buttons
  clearTimeout(group.segmentTimer);
  group.querySelectorAll(':scope > .segment-arriving, :scope > .segment-leaving').forEach(b => b.classList.remove('segment-arriving', 'segment-leaving'));
  now.classList.add('segment-arriving');
  if (old && old !== now) old.classList.add('segment-leaving');
  const g = group.getBoundingClientRect(), to = now.getBoundingClientRect();
  for (const [name, value] of Object.entries({
    x: to.left - g.left + group.scrollLeft, y: to.top - g.top + group.scrollTop, w: to.width, h: to.height,   // a group may scroll (presets on a phone)
    dx: c.from.left - to.left, sx: c.from.width / to.width,
  })) group.style.setProperty('--segment-' + name, name === 'sx' ? value : value + 'px');
  // From the theme's variable: the button's own colour is still fading in (CoreUI transition) at this moment
  group.style.setProperty('--segment-bg', getComputedStyle(now).getPropertyValue('--cui-btn-active-bg'));
  // A button in the middle of a group has square corners: the highlight takes the rounding of the group's ends
  const radius = el => { const s = getComputedStyle(el); return Math.max(...['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map(k => parseFloat(s[`border${k}Radius`]) || 0)); };
  group.style.setProperty('--segment-radius', (radius(now) || radius(group.firstElementChild)) + 'px');
  group.classList.remove('segment-sliding');   // starts again if a slide was still running
  void group.offsetWidth;
  group.classList.add('segment-sliding');
  group.segmentTimer = setTimeout(() => endSlide(group), SEGMENT_MS + 30);
});

// The buttons take back their own colours at once, with no CoreUI fade, as the highlight under them goes away
function endSlide(group) {
  clearTimeout(group.segmentTimer);
  const buttons = group.querySelectorAll(':scope > .segment-arriving, :scope > .segment-leaving');
  buttons.forEach(b => { b.style.transition = 'none'; b.classList.remove('segment-arriving', 'segment-leaving'); });
  group.classList.remove('segment-sliding');
  void group.offsetWidth;
  buttons.forEach(b => { b.style.transition = ''; });
}
