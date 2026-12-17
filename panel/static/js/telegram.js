// Settings of the Telegram notifications

// The server never sends the token back: the field stays empty and only says whether there is one stored
let telegram = null;
function renderTelegramToken() {
  $('#tg-token').placeholder = telegram?.has_token ? t('telegram.token_saved') : '123456789:AA…';
  $('#tg-token-delete').hidden = !telegram?.has_token;
}
function fillTelegram(settings) {
  telegram = settings;
  $('#tg-enabled').checked = settings.enabled;
  $('#tg-token').value = '';
  $('#tg-chats').value = settings.chats.join(', ');
  $('#tg-lang').value = settings.has_token ? settings.lang : lang;   // the first time, the language of the page
  document.querySelectorAll('[data-tg-event]').forEach(c => c.checked = settings.events.includes(c.dataset.tgEvent));
  renderTelegramToken();
}
async function loadTelegram() {
  try { fillTelegram(await api('/api/telegram')); } catch (err) { toast(err.message); }
}
const telegramForm = () => ({
  enabled: $('#tg-enabled').checked, token: $('#tg-token').value.trim(), lang: $('#tg-lang').value,
  chats: $('#tg-chats').value.split(/[\s,;]+/).filter(Boolean),
  events: [...document.querySelectorAll('[data-tg-event]:checked')].map(c => c.dataset.tgEvent),
});
async function telegramAction(button, action) {
  button.disabled = true;
  try { await action(); } catch (err) { toast(err.message); } finally { button.disabled = false; }
}
$('#tg-form').addEventListener('submit', e => {
  e.preventDefault();
  telegramAction($('#tg-save'), async () => {
    fillTelegram(await api('/api/telegram', { method: 'PUT', body: telegramForm() }));
    toast(t('telegram.saved'), 'success');
  });
});
$('#tg-test').addEventListener('click', e => telegramAction(e.currentTarget, async () => {
  await api('/api/telegram/test', { method: 'POST', body: telegramForm() });
  toast(t('telegram.test_sent'), 'success');
}));
$('#tg-detect').addEventListener('click', e => telegramAction(e.currentTarget, async () => {
  const form = telegramForm();
  const found = await api('/api/telegram/detect', { method: 'POST', body: form });
  $('#tg-chats').value = [...new Set([...form.chats, ...found.map(c => c.id)])].join(', ');
  toast(t('telegram.detected', { n: found.map(c => c.name ? `${c.name} (${c.id})` : c.id).join(', ') }), 'success');
}));
$('#tg-token-delete').addEventListener('click', async () => {
  if (!await confirm(t('telegram.token_delete'), { danger: true })) return;
  telegramAction($('#tg-token-delete'), async () => fillTelegram(await api('/api/telegram', { method: 'PUT', body: { token: null } })));
});
