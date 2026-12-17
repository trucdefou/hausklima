// Charts on touch screens and in full screen

// A transparent "veil" sits on top of each chart so the page can be scrolled. Touching it activates the chart
// (two-finger zoom, drag, view values) until "Done" is touched or anywhere outside its card.
document.querySelectorAll('.chart').forEach(g => g.insertAdjacentHTML('beforeend',
  `<div class="chart-veil"><span class="badge text-bg-secondary fw-normal"><i class="cil-touch-app me-1"></i><span data-i18n="chart.touch"></span></span></div>
   <button type="button" class="btn btn-sm btn-primary chart-done"><i class="cil-check-alt"></i><span data-i18n="chart.done"></span></button>`));
// ---------- Full screen ----------
// Button in the header of each card with a chart. Tries real full screen + rotating to landscape
// (Android/Chrome); where the browser does not allow it (iPhone) the card still fills the screen and,
// if the phone is in portrait, it asks to rotate it.
document.querySelectorAll('.chart').forEach(g => {
  const card = g.closest('.card'), cab = card?.querySelector(':scope > .card-header');
  if (!cab) return;
  cab.classList.add('d-flex', 'align-items-center', 'gap-2');
  cab.insertAdjacentHTML('beforeend', `<button type="button" class="btn btn-sm btn-ghost-secondary ${cab.querySelector('.ms-auto, .flex-grow-1') ? '' : 'ms-auto'}" data-screen
      data-i18n-aria="chart.screen" data-i18n-title="chart.screen"><i class="cil-fullscreen"></i></button>`);
  g.insertAdjacentHTML('beforeend', `<span class="toast-rotate badge text-bg-dark fw-normal"><i class="cil-screen-smartphone"></i><span data-i18n="chart.rotate"></span></span>`);
});
const fullElement = () => document.fullscreenElement || document.webkitFullscreenElement;
async function enterFullScreen(card) {
  card.classList.add('screen-full');
  document.body.classList.add('conn-screen-full');
  card.querySelector('.chart')?.classList.add('active');   // in full screen the chart is used directly
  updateFullScreenButton(card);
  try {
    if (card.requestFullscreen) await card.requestFullscreen({ navigationUI: 'hide' });
    else if (card.webkitRequestFullscreen) card.webkitRequestFullscreen();
  } catch (e) { /* no real full screen: the card keeps filling the whole window */ }
  try { await screen.orientation?.lock?.('landscape'); } catch (e) { /* cannot rotate by itself: the notice is shown */ }
}
function exitFullScreen(card) {
  card.classList.remove('screen-full');
  document.body.classList.remove('conn-screen-full');
  const g = card.querySelector('.chart');
  if (g) deactivateChart(g);
  updateFullScreenButton(card);
  try { screen.orientation?.unlock?.(); } catch (e) {}
  if (fullElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document).catch?.(() => {});
}
function updateFullScreenButton(card) {
  const b = card.querySelector('[data-screen]'), on = card.classList.contains('screen-full');
  b.dataset.i18nAria = b.dataset.i18nTitle = on ? 'chart.exit_fullscreen' : 'chart.screen';
  b.title = t(b.dataset.i18nTitle);
  b.setAttribute('aria-label', b.title);
  b.innerHTML = `<i class="cil-${on ? 'fullscreen-exit' : 'fullscreen'}"></i>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-screen]');
  if (!b) return;
  const card = b.closest('.card');
  if (card.classList.contains('screen-full')) exitFullScreen(card); else enterFullScreen(card);
});
// Leaving with the browser "back" button/Esc also closes the view
['fullscreenchange', 'webkitfullscreenchange'].forEach(ev => document.addEventListener(ev, () => {
  if (fullElement()) return;
  document.querySelectorAll('.card.screen-full').forEach(exitFullScreen);
}));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !document.querySelector('.modal.show')) document.querySelectorAll('.card.screen-full').forEach(exitFullScreen);
});

function deactivateChart(g) {
  g.classList.remove('active');
  const ch = Chart.getChart(g.querySelector('canvas'));
  if (ch) { ch.setActiveElements([]); ch.tooltip?.setActiveElements([], { x: 0, y: 0 }); ch.update('none'); }   // no stuck tooltip
}
document.addEventListener('click', e => {
  const veil = e.target.closest('.chart-veil');
  if (veil) {
    document.querySelectorAll('.chart.active').forEach(deactivateChart);
    veil.closest('.chart').classList.add('active');
    return;
  }
  const done = e.target.closest('.chart-done');
  if (done) deactivateChart(done.closest('.chart'));
});
document.addEventListener('pointerdown', e => {
  document.querySelectorAll('.chart.active').forEach(g => {
    if (!(g.closest('.card') || g).contains(e.target)) deactivateChart(g);   // controls in the same card do not close it
  });
});

function translatePage() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach(el => el.textContent = t(el.dataset.i18n));
  document.querySelectorAll('[data-i18n-ph]').forEach(el => el.placeholder = t(el.dataset.i18nPh));
  document.querySelectorAll('[data-i18n-aria]').forEach(el => el.setAttribute('aria-label', t(el.dataset.i18nAria)));
  document.querySelectorAll('[data-i18n-title]').forEach(el => el.title = t(el.dataset.i18nTitle));
  document.querySelectorAll('[data-i18n-tip]').forEach(el => {
    coreui.Tooltip.getInstance(el)?.dispose();   // it would keep the previous language
    el.dataset.tip = esc(t(el.dataset.i18nTip));
    el.setAttribute('aria-label', t(el.dataset.i18nTip));
  });
  document.querySelectorAll('[data-lang]').forEach(b => b.classList.toggle('active', b.dataset.lang === lang));
  $('#lang-current').textContent = lang.toUpperCase();
  renderControls();
  document.title = t('app.title');
}
