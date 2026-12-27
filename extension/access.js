// Permission requests must be made directly from a click, before confirm or await.
let accessRevision = 0;
let accessReady = false;
let pendingAccess;
let granting = false;
let currentPage = '';

function syncScope() {
  const all = ui('delivery').value === 'all';
  const inbox = all || currentPage !== 'chat';
  ui('scope').value = inbox ? 'inbox' : 'one';
  ui('oneMode').disabled = all || currentPage !== 'chat';
  ui('inboxMode').disabled = !inbox;
  ui('scope').disabled = all || !currentPage;
  ui('scopeInfo').hidden = !inbox || all;
  ui('allInfo').hidden = !all;
  ui('remote').disabled = inbox;
  ui('toggle').textContent = all ? 'Открыть сообщения и запустить ИИ' :
    inbox ? 'Проверять входящие' : 'Подготовить ответ и следить за чатом';
}
ui('delivery').onchange = syncScope;

function requiredAccess() {
  const origins = ['https://avito.ru/*', 'https://www.avito.ru/*'];
  if (ui('ai').checked) origins.push('https://chatgpt.com/*');
  return { origins, permissions: ui('notify').checked ? ['notifications'] : [] };
}

function canStart() {
  const mode = ui('delivery').value;
  return accessReady && !granting && (mode === 'draft' ||
    (!ui('remote').checked && (mode === 'all' && ui('ai').checked ||
      mode === 'rules' && rules.some(r => !r.manual))));
}

async function refreshAccess(note = '') {
  if (session || granting) return;
  const revision = ++accessRevision;
  accessReady = false;
  ui('toggle').disabled = true;
  ui('allowAccess').hidden = true;
  ui('rulesMode').disabled = ui('allMode').disabled = true;
  try {
    const wanted = requiredAccess();
    const [origins, permissions, tabs] = await Promise.all([
      Promise.all(wanted.origins.map(origin => chrome.permissions.contains({ origins: [origin] }))),
      Promise.all(wanted.permissions.map(permission => chrome.permissions.contains({ permissions: [permission] }))),
      chrome.tabs.query({ active: true, currentWindow: true }), loaded
    ]);
    if (revision !== accessRevision || session || granting) return;
    pendingAccess = {
      origins: wanted.origins.filter((_, i) => !origins[i]),
      permissions: wanted.permissions.filter((_, i) => !permissions[i])
    };
    const missing = [];
    if (pendingAccess.origins.some(o => o.includes('avito.ru'))) missing.push('Avito');
    if (pendingAccess.origins.includes('https://chatgpt.com/*')) missing.push('ChatGPT');
    if (pendingAccess.permissions.length) missing.push('уведомления');
    const url = tabs[0]?.url || '';
    const chat = /^https:\/\/(www\.)?avito\.ru\/profile\/messenger\/channel\/[^/?#]+/.test(url);
    const list = /^https:\/\/(www\.)?avito\.ru\/profile\/messenger\/?([?#]|$)/.test(url);
    currentPage = chat ? 'chat' : list ? 'list' : /^https:\/\/(www\.)?avito\.ru\//.test(url) ? 'avito' : '';
    accessReady = !missing.length && !!currentPage;
    ui('rulesMode').disabled = !accessReady || !rules.some(r => !r.manual);
    ui('allMode').disabled = !accessReady || !ui('ai').checked;
    if (!chat && ui('remote').checked) {
      ui('remote').checked = false;
      ui('remote').onchange();
    }
    if (!canStart()) ui('delivery').value = 'draft';
    ui('delivery').disabled = !accessReady || ui('remote').checked;
    syncScope();
    ui('toggle').disabled = !canStart();
    ui('allowAccess').hidden = !missing.length;
    ui('accessInfo').textContent = note || (missing.length ? 'Нужен доступ к выбранным функциям: ' + missing.join(', ') + '.' :
      !accessReady ? 'Откройте список сообщений Avito или диалог с покупателем.' :
      !ui('ai').checked ? 'ИИ выключен. Доступны черновики и сохранённые шаблоны.' : '');
  } catch {
    if (revision === accessRevision) ui('accessInfo').textContent = 'Не удалось проверить доступ. Откройте панель заново.';
  }
}

ui('allowAccess').onclick = async () => {
  if (session || granting || !pendingAccess || ui('allowAccess').hidden) return;
  granting = true;
  let note = '';
  try {
    const request = chrome.permissions.request(pendingAccess);
    ui('allowAccess').disabled = true;
    if (!await request) note = 'Доступ не выдан. Разрешите его или отключите ненужную функцию.';
  } catch {
    note = 'Браузер не принял запрос. Нажмите «Разрешить доступ» в открытой панели.';
  } finally {
    granting = false;
    ui('allowAccess').disabled = false;
    await refreshAccess(note);
  }
};

function updateAccess() { return refreshAccess(); }
ui('ai').onchange = ui('notify').onchange = updateAccess;
for (const id of ['remote', 'scope', 'provider']) ui(id).addEventListener('change', updateAccess);
chrome.tabs.onActivated.addListener(updateAccess);
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (tab.active && (change.url || change.status === 'complete')) updateAccess();
});
chrome.permissions.onAdded.addListener(updateAccess);
chrome.permissions.onRemoved.addListener(() => {
  if (session) stopAuto('Разрешения изменились. Проверьте доступ.');
  else updateAccess();
});
updateAccess();
