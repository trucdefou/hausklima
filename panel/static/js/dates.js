// Date fields

// Date fields: the browser picker uses the format of its configuration (e.g. MM/DD/YYYY);
// replaced by flatpickr to always show DD.MM.YYYY and 24 h. The internal value is still ISO
// (YYYY-MM-DD or YYYY-MM-DDTHH:MM), so the rest of the code reads and writes .value as before.
const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
const calendarLocale = () => ({ ...((window.flatpickr && flatpickr.l10ns[lang]) || {}), firstDayOfWeek: 1 });
function prepareDate(el) {
  if (!window.flatpickr || el._flatpickr || !['date', 'datetime-local'].includes(el.type)) return;
  const withTime = el.type === 'datetime-local';
  flatpickr(el, {
    altInput: true, allowInput: true, disableMobile: true, time_24hr: true, enableTime: withTime,
    // in 1-minute steps: with the default step (5) the calendar minutes field, which inside a modal
    // ends up inside the <form>, is invalid if the time is not a multiple of 5 and the browser blocks submission silently
    minuteIncrement: 1,
    dateFormat: withTime ? 'Y-m-d\\TH:i' : 'Y-m-d', altFormat: withTime ? 'd.m.Y H:i' : 'd.m.Y',
    locale: calendarLocale(),
    static: !!el.closest('.modal'),          // inside a modal, the calendar goes next to the field
  });
  // if the code assigns .value, the visible field updates by itself
  let syncing = false;
  Object.defineProperty(el, 'value', {
    configurable: true,
    get() { return nativeValue.get.call(this); },
    set(v) {
      nativeValue.set.call(this, v);
      if (syncing || !this._flatpickr) return;
      syncing = true;
      try { this._flatpickr.setDate(v || null, false); } finally { syncing = false; }
    },
  });
}
function prepareDates(root = document) {
  root.querySelectorAll?.('input[type=date], input[type=datetime-local]').forEach(prepareDate);
}
new MutationObserver(changes => changes.forEach(c => c.addedNodes.forEach(n => {
  if (n.nodeType !== 1) return;
  if (n.matches('input[type=date], input[type=datetime-local]')) prepareDate(n); else prepareDates(n);
}))).observe(document.body, { childList: true, subtree: true });
