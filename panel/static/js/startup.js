// Startup: first load and regular refresh

// Tabs that show what the sensors send or what the dialogs change
const RELOADED_TABS = ['panel', 'windows', 'thermostats', 'temperatures', 'planthistory', 'power', 'powerhistory', 'powerperiods'];
async function refresh() {
  await loadState();
  if (RELOADED_TABS.includes(currentTab())) TAB_LOADERS[currentTab()]();
}

(async () => {
  prepareDates();
  translatePage();
  saveLang();
  applyTheme(readTheme());
  $('#t-until').value = $('#v-until').value = dateInput(new Date());
  $('#t-since').value = dateInput(new Date(Date.now() - 6 * DAY));
  $('#v-since').value = dateInput(new Date(Date.now() - 29 * DAY));
  $('#tm-until').value = dateInput(new Date());
  $('#tm-since').value = dateInput(new Date(Date.now() - 29 * DAY));
  $('#pl-until').value = dateInput(new Date());
  $('#pl-since').value = dateInput(new Date(Date.now() - 6 * DAY));
  $('#pw-until').value = dateInput(new Date());
  $('#pw-since').value = dateInput(new Date(Date.now() - 6 * DAY));
  $('#en-until').value = dateInput(new Date());
  $('#en-since').value = `${new Date().getFullYear()}-01-01`;
  if (!location.hash && readSpace() !== 'home') history.replaceState(null, '', '#' + SPACES[readSpace()].tabs[0]);   // reopen where it was left
  showSection(currentTab());   // the menu and the outlines of the tab are visible while the first data arrives
  if (currentTab() !== 'settings') updateTitle();   // the section of Settings depends on the user, not known yet
  try {
    [account] = await Promise.all([api('/api/account'), loadState()]);
    document.body.classList.toggle('viewer', isViewer());
  } catch (err) { toast(err.message); }
  loadBackup().then(fillBackup);
  showTab();
  scheduleLive();
  setInterval(() => { if (!document.hidden) updateLiveTimes(); }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) updateLiveTimes(); });
  setInterval(() => { if (!document.hidden && currentTab() === 'panel') loadPanelChart().catch(() => {}); }, 5 * 60000);
  setInterval(() => { if (!document.hidden && currentTab() === 'power') loadPowerPanel(); }, 5 * 60000);
})();
