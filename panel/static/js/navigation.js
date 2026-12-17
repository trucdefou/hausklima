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
// The sidebar only shows the items of the current space. The first tab of each space is its dashboard.
const SPACES = {
  home: { icon: 'cil-home', title: 'app.title', tabs: ['panel'] },   // and every tab that no other space lists
  plants: { icon: 'cil-leaf', title: 'space.plants', tabs: ['plants', 'planthistory', 'encyclopedia'] },
  power: { icon: 'cil-bolt', title: 'space.power', tabs: ['power', 'powerhistory', 'powerperiods'] },
};
function readSpace() {
  const s = remembered('space');
  return Object.hasOwn(SPACES, s) ? s : 'home';
}
function currentSpace() {
  const tab = currentTab();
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
  document.querySelectorAll('[data-space-link]').forEach(a => a.classList.toggle('active', a.dataset.spaceLink === space));
}
function updateTitle() {
  applySpace();
  const tab = currentTab();
  $('#title-tab').textContent = t('nav.' + tab) + (tab === 'settings' ? ' · ' + t('settings.sec_' + settingsSection()) : '');
}
function toggleSettingsMenu(open) {
  $('#nav-settings').classList.toggle('show', open);
  $('#nav-settings .nav-group-toggle').setAttribute('aria-expanded', open);
}
$('#nav-settings .nav-group-toggle').addEventListener('click', e => {
  e.preventDefault();
  toggleSettingsMenu(!$('#nav-settings').classList.contains('show'));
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
  settings: () => { renderSettings(); loadAccess(); if (!isViewer()) loadTelegram(); },
};
const showSection = tab => TABS.forEach(x => $('#tab-' + x).hidden = x !== tab);
function showTab() {
  const old = OLD_TABS[location.hash.slice(1)];
  if (old) { saveEnergyView(old[1]); history.replaceState(null, '', '#' + old[0]); }
  const tab = currentTab(), section = settingsSection();
  const enteringTab = tab !== previousTab;
  disposeTips(document);   // a tooltip open on a link that changed the tab would stay floating
  previousTab = tab;
  showSection(tab);
  document.querySelectorAll('[data-settings-section]').forEach(d => d.hidden = d.dataset.settingsSection !== section);
  document.querySelectorAll('.sidebar-nav a[data-tab]').forEach(a =>
    a.classList.toggle('active', a.dataset.tab === tab && (!a.dataset.section || a.dataset.section === section)));
  if (tab === 'settings') toggleSettingsMenu(true);
  updateTitle();
  if (innerWidth < 992 && $('#sidebar').classList.contains('show')) sidebar().hide();
  // Moving between Settings sections keeps the page as it is, so unsaved edits are not lost
  if (tab === 'settings' && !enteringTab) return scrollTo(0, 0);
  if (tab !== 'temperatures' || !temperaturesLoaded) TAB_LOADERS[tab]?.();
}
window.addEventListener('hashchange', showTab);
