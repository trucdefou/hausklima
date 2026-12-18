// Backups

let backup = null;   // /api/backup
let backupTimer;

function renderBackup() {
  const b = backup;
  $('#backup').hidden = !b?.available;
  saveShell();
  if (!b?.available) return;
  $('#backup-warning').hidden = !b.problem;
  const last = b.last_success ? fmtDateTime(b.last_success) : t('backup.none');
  const label = `${t('backup.last')}: ${last}${b.problem ? ` · ${t('backup.' + b.problem)}` : ''}`;
  $('#backup-button').title = label;
  $('#backup-button').setAttribute('aria-label', label);
  $('#backup-info').innerHTML = `<div class="small text-body-secondary">${t('backup.last')}</div><div class="fw-semibold">${esc(last)}</div>
    ${b.problem ? `<div class="small text-danger mt-1"><i class="cil-warning me-1"></i>${esc(t('backup.' + b.problem))}</div>` : ''}
    ${b.copies ? `<div class="small text-body-secondary mt-1">${esc(t('backup.copies', { n: b.copies, s: num(b.size_bytes / 1e6) }))}</div>` : ''}
    <div class="small text-body-secondary mt-1">${t('backup.next')}: ${esc(b.next_run ? fmtDateTime(b.next_run) : t('backup.off'))}</div>
    ${isViewer() ? '' : `<div class="d-flex align-items-center gap-2 mt-3"><button type="button" class="btn btn-sm btn-primary" data-backup-now${b.running ? ' disabled' : ''}>${b.running ? `<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>${t('backup.running')}` : t('backup.now')}</button>
      <a class="btn btn-sm btn-ghost-secondary" href="#settings/general">${t('backup.settings')}</a></div>`}`;
}
function fillBackup() {
  renderBackup();
  $('#bk-form').hidden = !backup?.available;
  if (!backup?.available) return;
  $('#bk-enabled').checked = backup.enabled;
  $('#bk-every').innerHTML = [6, 12, 24, 168].map(h => `<option value="${h}">${t('backup.h' + h)}</option>`).join('');
  $('#bk-every').value = backup.every_hours;
  $('#bk-time').value = backup.time;
}
function setBackup(data) {
  backup = data;
  renderBackup();
  clearTimeout(backupTimer);
  backupTimer = setTimeout(loadBackup, backup.running ? 3000 : 5 * 60000);
}
async function loadBackup() {
  try { setBackup(await api('/api/backup', { silent: true })); }
  catch { clearTimeout(backupTimer); backupTimer = setTimeout(loadBackup, 5 * 60000); }
}
$('#backup').addEventListener('show.coreui.dropdown', loadBackup);
$('#backup-info').addEventListener('click', async e => {
  if (!e.target.closest('[data-backup-now]')) return;
  try { setBackup(await api('/api/backup/run', { method: 'POST' })); toast(t('backup.started'), 'success'); } catch (err) { toast(err.message); }
});
$('#bk-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    setBackup(await api('/api/backup', { method: 'PUT', body: { enabled: $('#bk-enabled').checked, every_hours: Number($('#bk-every').value), time: $('#bk-time').value } }));
    fillBackup();
    toast(t('settings.saved'), 'success');
    setTimeout(loadBackup, 7000);   // the service needs a moment to work out the next date
  } catch (err) { toast(err.message); }
});
