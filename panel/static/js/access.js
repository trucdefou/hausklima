// Users and access of AI agents

let usersData = null;   // /api/users, only for administrators
let agentLog = [];      // /api/users/agent_log, likewise
const fmtEpoch = s => s ? fmtDateTime(isoLocal(new Date(s * 1000))) : t('access.never');
const roleOptions = selected => ['viewer', 'admin'].map(r => `<option value="${r}"${r === selected ? ' selected' : ''}>${esc(t('access.role_' + r))}</option>`).join('');
const accessRow = (a, withUser) => `<tr>${withUser ? `<td>${esc(a.username)}</td>` : ''}<td>${esc(a.name)}</td><td>${esc(t('access.kind_' + a.kind))}</td>
  <td class="text-nowrap">${esc(fmtEpoch(a.created_at))}</td><td class="text-nowrap">${esc(fmtEpoch(a.last_used))}</td><td class="text-nowrap">${esc(fmtEpoch(a.expires_at))}</td>
  <td class="text-end">${deleteButton('revoke', a.id)}</td></tr>`;

function renderAccess() {
  const days = $('#ac-token-days').value || '90', role = $('#ac-user-role').value || 'viewer';
  $('#ac-token-days').innerHTML = [30, 90, 365, 0].map(n => `<option value="${n}">${esc(n ? t('access.days', { n }) : t('access.no_expiry'))}</option>`).join('');
  $('#ac-token-days').value = days;
  $('#ac-user-role').innerHTML = roleOptions(role);
  if (!account) return;
  $('#ac-me').textContent = `${account.user.username} · ${t('access.role_' + account.user.role)}`;
  $('#ac-url').innerHTML = account.mcp_url ? `${esc(t('access.url'))}: <code class="user-select-all">${esc(account.mcp_url)}</code>` : esc(t('access.no_url'));
  $('#ac-own').innerHTML = account.access.map(a => accessRow(a)).join('') || `<tr><td colspan="6" class="text-body-secondary">${esc(t('access.none'))}</td></tr>`;
  $('#ac-users-card').hidden = $('#ac-log-card').hidden = !usersData;
  if (!usersData) return;
  $('#ac-users').innerHTML = usersData.users.map(u => {
    const own = u.id === account.user.id, off = own ? ' disabled' : '';
    return `<tr data-user="${esc(u.id)}"><td>${esc(u.username)}${own ? ` <span class="text-body-secondary">(${esc(t('access.you'))})</span>` : ''}</td>
      <td><select class="form-select form-select-sm w-auto" data-user-role aria-label="${esc(t('access.role'))}"${off}>${roleOptions(u.role)}</select></td>
      <td><div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" role="switch" data-user-active aria-label="${esc(t('access.active'))}"${u.active ? ' checked' : ''}${off}></div></td>
      <td class="text-nowrap">${esc(fmtEpoch(u.last_login))}</td>
      <td class="text-end text-nowrap">${own ? '' : `<button type="button" class="btn btn-sm btn-ghost-secondary" data-user-password title="${esc(t('access.reset'))}" aria-label="${esc(t('access.reset'))}"><i class="cil-lock-locked"></i></button><button type="button" class="btn btn-sm btn-ghost-danger" data-hold data-user-delete title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}"><i class="cil-trash"></i></button>`}</td></tr>`;
  }).join('');
  const others = usersData.access.filter(a => a.username !== account.user.username);
  $('#ac-others').hidden = !others.length;
  $('#ac-others-rows').innerHTML = others.map(a => accessRow(a, true)).join('');
  $('#ac-log').innerHTML = `<thead><tr><th>${t('log.when')}</th><th>${t('access.username')}</th><th>${t('access.agent')}</th><th>${t('access.query')}</th><th>${t('log.detail')}</th></tr></thead><tbody>` +
    (agentLog.map(l => `<tr><td class="text-nowrap">${esc(fmtEpoch(l.timestamp))}</td><td>${esc(l.username)}</td><td>${esc(l.agent)}</td>
      <td class="text-nowrap"><code>${esc(l.tool)}</code>${l.ok ? '' : ` <span class="badge text-bg-warning">${esc(t('access.query_failed'))}</span>`}</td>
      <td class="small text-break">${esc(l.arguments)}</td></tr>`).join('') || emptyRow(5)) + '</tbody>';
  paginateTable('#ac-log');
}
async function loadAccess() {
  try {
    account = await api('/api/account');
    [usersData, agentLog] = isViewer() ? [null, []] : await Promise.all([api('/api/users'), api('/api/users/agent_log')]);
    renderAccess();
  } catch (err) { toast(err.message); }
}
// Runs a change and reloads the lists, also when it fails, so that the controls show what is stored
async function accessAction(action, message) {
  try { await action(); if (message) toast(t(message), 'success'); } catch (err) { toast(err.message); }
  await loadAccess();
}
$('#ac-password-form').addEventListener('submit', e => {
  e.preventDefault();
  accessAction(async () => {
    await api('/api/account/password', { method: 'PUT', body: { current: $('#ac-current').value, new: $('#ac-new').value } });
    e.target.reset();
  }, 'access.password_saved');
});
$('#ac-token-form').addEventListener('submit', e => {
  e.preventDefault();
  accessAction(async () => {
    const created = await api('/api/account/tokens', { method: 'POST', body: { name: $('#ac-token-name').value, days: Number($('#ac-token-days').value) } });
    $('#ac-token-name').value = '';
    $('#ac-token-value').value = created.token;
    $('#ac-token-new').hidden = false;
  });
});
$('#ac-token-copy').addEventListener('click', async () => {
  const field = $('#ac-token-value');
  field.select();
  // The clipboard API only exists over HTTPS
  try { if (navigator.clipboard) await navigator.clipboard.writeText(field.value); else document.execCommand('copy'); toast(t('access.copied'), 'success'); } catch (err) { toast(err.message); }
});
const revokeFrom = (selector, url) => $(selector).addEventListener('click', async e => {
  const b = e.target.closest('[data-revoke]');
  if (!b || !await confirm(t('access.revoke'), { danger: true })) return;
  accessAction(() => api(url + b.dataset.revoke, { method: 'DELETE' }), 'access.revoked');
});
revokeFrom('#ac-own', '/api/account/access/');
revokeFrom('#ac-others-rows', '/api/users/access/');
$('#ac-user-form').addEventListener('submit', e => {
  e.preventDefault();
  accessAction(async () => {
    await api('/api/users', { method: 'POST', body: { username: $('#ac-username').value, password: $('#ac-user-password').value, role: $('#ac-user-role').value } });
    $('#ac-username').value = $('#ac-user-password').value = '';
  }, 'access.user_created');
});
$('#ac-users').addEventListener('change', async e => {
  const id = e.target.closest('tr').dataset.user, save = body => accessAction(() => api('/api/users/' + id, { method: 'PUT', body }), 'access.user_saved');
  if (e.target.matches('[data-user-role]')) save({ role: e.target.value });
  if (e.target.matches('[data-user-active]')) {
    if (!e.target.checked && !await confirm(t('access.deactivate'))) return renderAccess();
    save({ active: e.target.checked });
  }
});
$('#ac-users').addEventListener('submit', e => {
  e.preventDefault();
  const id = e.target.closest('tr').dataset.user, password = e.target.querySelector('input').value;
  accessAction(() => api('/api/users/' + id, { method: 'PUT', body: { password } }), 'access.password_saved');
});
$('#ac-users').addEventListener('click', async e => {
  const row = e.target.closest('tr');
  if (e.target.closest('[data-user-password]')) {
    row.lastElementChild.innerHTML = `<form class="input-group input-group-sm"><input type="password" class="form-control" minlength="10" maxlength="200" autocomplete="new-password" required aria-label="${esc(t('access.new'))}" placeholder="${esc(t('access.new'))}"><button class="btn btn-primary">${esc(t('save'))}</button></form>`;
    row.querySelector('input[type=password]').focus();
  } else if (e.target.closest('[data-user-delete]')) {
    if (await confirm(t('access.user_delete'), { detail: row.cells[0].textContent, danger: true }))
      accessAction(() => api('/api/users/' + row.dataset.user, { method: 'DELETE' }));
  }
});
