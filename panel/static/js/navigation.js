// Sidebar, tabs and spaces

$('#toggle-sidebar').addEventListener('click', () => sidebar().toggle());
$('#close-sidebar').addEventListener('click', () => sidebar().toggle());

// The hash is "#tab" or, for Settings, "#settings/section"
const hashParts = () => location.hash.slice(1).split('/');
function currentTab() { const x = hashParts()[0]; return TABS.includes(x) ? x : 'panel'; }
// Signed-in user, their agents and tokens, and the address of the MCP server (/api/account)
let account = null;
const isViewer = () => account?.user.role === 'viewer';
// Settings sections and the spaces they belong to
const SETTINGS_SECTIONS = {
  general: ['home', 'plants', 'power'],
  climate: ['home'], sensors: ['home'], home: ['home'], references: ['home'],
  plantsensors: ['plants'],
  notifications: ['home', 'plants'],
  tariff: ['power'], plugs: ['power'],
  access: ['home', 'plants', 'power'],
};
function settingsSection() { if (isViewer()) return 'access'; const x = hashParts()[1]; return Object.hasOwn(SETTINGS_SECTIONS, x) ? x : 'general'; }
// Three spaces share the page: home climate, plants and power. A Settings section shared by several spaces keeps the
// one it was opened from.
// The sidebar only shows the items of the current space. The first tab of each space is its dashboard. The floor plan
// belongs to every space (SHARED_TABS): it stays in the one it was opened from, and shows what that space measures.
const SPACES = {
  home: { icon: 'cil-home', title: 'app.title', tabs: ['panel'] },   // and every tab that no other space lists
  plants: { icon: 'cil-leaf', title: 'space.plants', tabs: ['plants', 'planthistory', 'encyclopedia'] },
  power: { icon: 'cil-bolt', title: 'space.power', tabs: ['power', 'powerhistory', 'powerperiods'] },
};
function readSpace() {
  const s = remembered('space');
  return Object.hasOwn(SPACES, s) ? s : 'home';
}
const SHARED_TABS = ['plan'];
function currentSpace() {
  const tab = currentTab();
  if (SHARED_TABS.includes(tab)) return readSpace();
  if (tab === 'settings') {
    const spaces = SETTINGS_SECTIONS[settingsSection()], space = readSpace();
    return spaces.includes(space) ? space : spaces[0];
  }
  return Object.keys(SPACES).find(s => SPACES[s].tabs.includes(tab)) || 'home';
}
function applySpace() {
  const space = currentSpace();
  remember('space', space);
  document.querySelectorAll('[data-space]').forEach(el => el.hidden = !el.dataset.space.split(' ').includes(space));
  $('#space-icon').className = 'fs-5 ' + SPACES[space].icon;
  $('#space-title').textContent = t(SPACES[space].title);
  document.querySelectorAll('[data-space-icon]').forEach(i => i.className = 'fs-5 ' + SPACES[space].icon);
  document.querySelectorAll('[data-space-title]').forEach(s => s.textContent = t(SPACES[space].title));
  document.querySelectorAll('[data-space-link]').forEach(a => a.classList.toggle('active', a.dataset.spaceLink === space));
}
// Bottom bar on phones: the three main tabs of the space within reach of the thumb, and "More" for the rest (the sidebar)
const BOTTOM_TABS = {
  // Home: the pages where values are typed in (the meters and the water)
  home: [['panel', 'cil-speedometer', 'nav.panel'], ['readings', 'cil-notes', 'nav.readings_short'], ['water', 'cil-shower', 'nav.water_short']],
  plants: [['plants', 'cil-speedometer', 'nav.plant_panel'], ['planthistory', 'cil-chart-line', 'nav.history'], ['encyclopedia', 'cil-book', 'nav.encyclopedia']],
  power: [['power', 'cil-speedometer', 'nav.power'], ['powerhistory', 'cil-chart-line', 'nav.history'], ['powerperiods', 'cil-calendar', 'nav.powerperiods']],
};
function renderBottomNav() {
  const tab = currentTab(), items = BOTTOM_TABS[currentSpace()], inBar = items.some(([x]) => x === tab);
  $('#bottom-nav').innerHTML = items.map(([x, icon, key]) =>
    `<a href="#${x}" class="${x === tab ? 'active' : ''}" ${x === tab ? 'aria-current="page"' : ''}><i class="${icon}"></i><span data-i18n="${key}">${t(key)}</span></a>`).join('') +
    `<button type="button" class="${inBar ? '' : 'active'}" data-more aria-controls="sidebar"><i class="cil-menu"></i><span data-i18n="nav.more">${t('nav.more')}</span></button>`;
}
$('#bottom-nav').addEventListener('click', e => { if (e.target.closest('[data-more]')) sidebar().show(); });
function updateTitle() {
  applySpace();
  renderBottomNav();
  const tab = currentTab();
  $('#title-tab').textContent = t('nav.' + tab) + (tab === 'settings' ? ' · ' + t('settings.sec_' + settingsSection()) : '');
  saveShell();
}

// The frame of the page (header buttons, bottom bar, the space and the title) as the scripts left it. A small script at
// the end of index.html puts it back on a reload before the page is first painted, so the header buttons do not shift
// and the bottom bar does not flash in when the scripts arrive. Each entry: selector, what is kept, value.
const SHELL_PARTS = [['#bottom-nav', 'html'], ['#title-tab', 'text'], ['#lang-current', 'text'], ['#icon-theme', 'class'],
  ['#time-outdoor', 'html'], ['#backup', 'hidden'], ['#backup-warning', 'hidden'], ['#space-icon', 'class'], ['#space-title', 'text'],
  ['[data-space-icon]', 'class'], ['[data-space-title]', 'text']];
function saveShell() {
  const items = SHELL_PARTS.map(([sel, kind]) => {
    const el = document.querySelector(sel);
    return el && [sel, kind, kind === 'html' ? el.innerHTML : kind === 'text' ? el.textContent : kind === 'class' ? el.className : el.hidden];
  }).filter(Boolean);
  remember('shellSnapshot', JSON.stringify({ lang, items }));
}
// The Settings group of the sidebar. Opened or closed by its own toggle, it rolls like the controls of a chart (roller);
// opened because a Settings page is shown, it is simply there.
function toggleSettingsMenu(open, animate = false) {
  const group = $('#nav-settings'), items = $('#nav-settings-items'), was = group.classList.contains('show');
  $('#nav-settings .nav-group-toggle').setAttribute('aria-expanded', open);
  if (!animate || was === open) {
    items.getAnimations().forEach(a => a.cancel());
    group.classList.toggle('show', open);
    items.hidden = false;
    return;
  }
  if (open) {
    group.classList.add('show');
    roller(items, true);
    return;
  }
  roller(items, false);
  const done = () => { if (items.hidden) { group.classList.remove('show'); items.hidden = false; } };
  const anim = items.getAnimations()[0];
  if (anim) anim.addEventListener('finish', done); else done();
}
$('#nav-settings .nav-group-toggle').addEventListener('click', e => {
  e.preventDefault();
  toggleSettingsMenu(e.currentTarget.getAttribute('aria-expanded') !== 'true', true);   // closing, it says false already
});
// Old addresses (bookmarks, home screen shortcuts) of tabs merged into Energy: [tab, view]
const OLD_TABS = { consumption: ['energy', 'heating'], metrics: ['energy', 'annual'] };
let previousTab = null;
// What each tab loads when it is opened. Functions, because they are defined in the scripts that come later
const TAB_LOADERS = {
  panel: () => loadPanelChart().catch(err => toast(err.message)),
  temperatures: () => loadTemperatures(),
  windows: () => loadWindows(),
  thermostats: () => loadThermostats(),
  climate: () => loadClimate(),
  energy: () => showEnergy(),
  readings: () => showReadings(),
  water: () => showWater(),
  periods: () => showPeriods(),
  planthistory: () => loadPlants(),
  encyclopedia: () => showEncyclopedia(),
  power: () => loadPowerPanel(),
  powerhistory: () => loadPowerHistory(),
  powerperiods: () => loadPowerPeriods(),
  plan: () => loadPlan(),
  settings: () => { renderSettings(); loadAccess(); if (!isViewer()) loadTelegram(); },
};
// A page shown without a transition rises into place (CSS animation "entry"); one that came in with a transition has
// "slid-in", which keeps that animation off until it is hidden again. Taken off at the end of the transition instead,
// the animation would start then, and the page would blink once it was already there.
const showSection = tab => TABS.forEach(x => { const page = $('#tab-' + x); page.classList.remove('slid-in'); page.hidden = x !== tab; });

// Clicking a link to another tab slides the pages sideways: forward when the new tab comes later in the menu, back when
// it comes earlier. Both move at once, easing in and out. The browser's back/forward and the first load just show it.
let linkClickedAt = 0, stopSlide = null;
document.addEventListener('click', e => { if (e.target.closest('a[href^="#"]:not([href="#"])')) linkClickedAt = Date.now(); }, true);
const menuOrder = tab => [...document.querySelectorAll('.sidebar-nav a[data-tab]')].findIndex(a => a.dataset.tab === tab);
// Shared axis: the old page leaves first (fading while it moves 30 px aside), then the new one comes in from the other
// side. 120 ms out; the new one starts at 80 ms, when the old one is nearly gone, so there is no blank gap between them
// That is on a phone, where the tabs sit side by side in the bottom bar. The sidebar's sections have no such order on
// screen, so there the cards cascade instead: the old page fades out where it is in 90 ms, then the cards of the new
// one rise 10 px and appear one after another, 35 ms apart. Only the cards on screen take part, and the wait stops
// growing after the eighth, so a long page does not keep the last ones waiting
const SLIDE_PX = 30, SLIDE_OUT_MS = 120, SLIDE_IN_DELAY_MS = 80, SLIDE_IN_MS = 330;
const FADE_OUT_MS = 90, CASCADE_IN_MS = 260, CASCADE_STEP_MS = 35, CASCADE_STEPS = 8, CASCADE_PX = 10;
// The cards of a page that are on screen, outermost only, in reading order
function cascadeCards(page) {
  return [...page.querySelectorAll('.card')].filter(c => !c.parentElement.closest('.card') && c.offsetParent
    && c.getBoundingClientRect().top < innerHeight);
}
const sidebarShown = () => matchMedia('(min-width: 992px)').matches;
function slideToTab(from, to) {
  stopSlide?.();
  const out = $('#tab-' + from), into = $('#tab-' + to), box = into.parentElement;
  const dir = menuOrder(to) > menuOrder(from) ? 1 : -1;
  // The old page stays exactly where it was, on top, while it leaves. Taken out of the flow it would move (its margins
  // no longer collapse, the new page goes in above it…), so it is measured on screen before and after, and put back.
  // What is measured is its first visible child: a .row's negative top margin collapses through the page while it is in
  // the flow, and once out the page itself would stay put while its content jumped up by the gutter
  const mark = [...out.children].find(e => e.offsetParent) || out, outBox = out.getBoundingClientRect();
  const before = mark.getBoundingClientRect();
  showSection(to);
  into.classList.add('slid-in');
  out.hidden = false;
  out.classList.add('tab-leaving');
  Object.assign(out.style, { top: out.offsetTop + 'px', left: out.offsetLeft + 'px', width: outBox.width + 'px' });
  const after = mark.getBoundingClientRect();
  out.style.top = parseFloat(out.style.top) + before.top - after.top + 'px';
  out.style.left = parseFloat(out.style.left) + before.left - after.left + 'px';
  box.classList.add('sliding');
  let leaving, entering;
  if (sidebarShown()) {
    leaving = out.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_OUT_MS, fill: 'forwards' });
    const cards = cascadeCards(into), parts = cards.length ? cards : [into];
    // What is not in a card (a heading, a button) fades in with the first card instead of showing at once
    const page = cards.length ? [into.animate([{ opacity: 0 }, { opacity: 1 }],
      { duration: CASCADE_IN_MS, delay: FADE_OUT_MS, easing: 'cubic-bezier(.2, 0, 0, 1)', fill: 'backwards' })] : [];
    entering = page.concat(parts.map((el, k) => el.animate(
      [{ opacity: 0, transform: `translateY(${CASCADE_PX}px)` }, { opacity: 1, transform: 'none' }],
      { duration: CASCADE_IN_MS, delay: FADE_OUT_MS + Math.min(k, CASCADE_STEPS) * CASCADE_STEP_MS,
        easing: 'cubic-bezier(.2, 0, 0, 1)', fill: 'backwards' })));
  } else {
    leaving = out.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${-dir * SLIDE_PX}px)`, opacity: 0 }],
      { duration: SLIDE_OUT_MS, easing: 'cubic-bezier(.3, 0, 1, 1)', fill: 'forwards' });
    const away = { transform: `translateX(${dir * SLIDE_PX}px)`, opacity: 0 };
    // The easing goes on the keyframe that starts the move: on the whole animation it would also stretch the wait
    entering = [into.animate([away, { ...away, offset: SLIDE_IN_DELAY_MS / SLIDE_IN_MS, easing: 'cubic-bezier(.2, 0, 0, 1)' }, { transform: 'none', opacity: 1 }],
      { duration: SLIDE_IN_MS })];
  }
  stopSlide = () => {
    stopSlide = null;
    leaving.cancel(); entering.forEach(a => a.cancel());
    out.classList.remove('tab-leaving');
    out.style.top = out.style.left = out.style.width = '';
    out.hidden = currentTab() !== from;
    box.classList.remove('sliding');
  };
  // Done when the last card is in
  entering.reduce((a, b) => (b.effect.getComputedTiming().endTime > a.effect.getComputedTiming().endTime ? b : a)).onfinish = () => stopSlide?.();
}
// The highlight of the sidebar moves from the old item to the new one, with the pages, instead of jumping there: a copy
// of it glides between the two while the items themselves show none
let stopGlide = null;
function glideMenuMark(from, to) {
  stopGlide?.();
  const nav = $('.sidebar-nav');
  if (!sidebarShown() || !from || !to || from === to || !from.offsetParent || !to.offsetParent) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(), base = nav.getBoundingClientRect();
  if (!a.height || !b.height) return;
  const mark = document.createElement('li');
  mark.className = 'nav-mark'; mark.ariaHidden = 'true';
  Object.assign(mark.style, { top: b.top - base.top + nav.scrollTop + 'px', left: b.left - base.left + 'px', width: b.width + 'px',
    height: b.height + 'px' });
  nav.classList.add('nav-gliding');
  nav.prepend(mark);
  const glide = mark.animate([{ transform: `translateY(${a.top - b.top}px)` }, { transform: 'none' }],
    { duration: SLIDE_IN_MS, easing: 'cubic-bezier(.4, 0, .2, 1)' });
  // The items fade their background in and out: when the copy goes, the new item takes it at once, with no fade
  stopGlide = () => {
    stopGlide = null; glide.cancel(); mark.remove();
    nav.classList.replace('nav-gliding', 'nav-settled');
    void nav.offsetWidth;
    requestAnimationFrame(() => nav.classList.remove('nav-settled'));
  };
  glide.onfinish = () => stopGlide?.();
}
function showTab() {
  const old = OLD_TABS[location.hash.slice(1)];
  if (old) { saveEnergyView(old[1]); history.replaceState(null, '', '#' + old[0]); }
  const tab = currentTab(), section = settingsSection();
  const enteringTab = tab !== previousTab;
  disposeTips(document);   // a tooltip open on a link that changed the tab would stay floating
  const slide = enteringTab && previousTab && Date.now() - linkClickedAt < 300 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (slide) slideToTab(previousTab, tab); else { stopSlide?.(); showSection(tab); }
  previousTab = tab;
  document.querySelectorAll('[data-settings-section]').forEach(d => d.hidden = d.dataset.settingsSection !== section);
  // A shared tab has a link in each space: the one shown is the one that counts
  const shownActive = () => [...document.querySelectorAll('.sidebar-nav a[data-tab].active')].find(a => a.offsetParent);
  const wasActive = shownActive();
  document.querySelectorAll('.sidebar-nav a[data-tab]').forEach(a =>
    a.classList.toggle('active', a.dataset.tab === tab && (!a.dataset.section || a.dataset.section === section)));
  if (slide) glideMenuMark(wasActive, shownActive());
  if (tab === 'settings') toggleSettingsMenu(true);
  updateTitle();
  if (innerWidth < 992 && $('#sidebar').classList.contains('show')) sidebar().hide();
  // Moving between Settings sections keeps the page as it is, so unsaved edits are not lost
  if (tab === 'settings' && !enteringTab) return scrollTo(0, 0);
  const loading = tab !== 'temperatures' || !temperaturesLoaded ? TAB_LOADERS[tab]?.() : null;
  placeScroll(slide || Date.now() - linkClickedAt < 300, loading);
}

// Where each tab was scrolled to. The browser does not put it back by itself (index.html turns that off, so a reload
// starts at the top): going back or forward returns to where that tab was left, once more after its data has arrived
// (until then the page may be too short), unless the user has scrolled meanwhile; a tab opened from the menu starts at
// the top. The page that slides out is moved by as much, so it leaves from where it was seen.
const scrollOf = {};
let scrollKey = location.hash, userScrolled = false;
addEventListener('scroll', () => { scrollOf[scrollKey] = scrollY; }, { passive: true });
for (const type of ['wheel', 'touchstart', 'keydown']) addEventListener(type, () => { userScrolled = true; }, { passive: true, capture: true });
function placeScroll(fromLink, loading) {
  scrollKey = location.hash;
  const y = fromLink ? 0 : scrollOf[scrollKey] || 0, before = scrollY;
  scrollTo(0, y);
  const leaving = document.querySelector('.tab-leaving');
  if (leaving && scrollY !== before) leaving.style.top = parseFloat(leaving.style.top) + scrollY - before + 'px';
  scrollOf[scrollKey] = y;
  if (fromLink || !y || !loading?.then) return;
  userScrolled = false;
  loading.then(() => requestAnimationFrame(() => { if (!userScrolled && scrollKey === location.hash) scrollTo(0, y); }));
}
window.addEventListener('hashchange', showTab);
