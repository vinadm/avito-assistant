// Runs in the Avito list tab. Prefer channel URLs to clicking a row.
function scanInbox(openKey = '') {
  if (!/^https:\/\/(www\.)?avito\.ru\/profile\/messenger\/?$/.test(location.origin + location.pathname)) {
    throw Error('Откройте список сообщений Avito.');
  }
  const rows = new Map();
  const selector = 'a[href*="/profile/messenger/channel/"], [data-channel-id], [data-marker="channel-item"], [data-marker="channel"], [data-marker="messenger/channel"], [role="listitem"]';
  const candidates = new Set(document.querySelectorAll(selector));
  for (const label of document.querySelectorAll('span, div, time')) {
    if (label.childElementCount || !/^(?:жд[её]т ответа|\d{1,2}:\d{2})$/i.test(label.textContent.trim())) continue;
    if (label.closest(selector)) continue;
    for (let box = label.parentElement; box && box !== document.body; box = box.parentElement) {
      const rect = box.getBoundingClientRect();
      if (rect.height > 200) break;
      if (rect.height < 50 || rect.width < 230 || getComputedStyle(box).cursor !== 'pointer') continue;
      if (box.querySelector('input[type="checkbox"], img, [class*="avatar" i]') &&
          !box.matches('button, input, [role="checkbox"]') && box.innerText.split('\n').length >= 3) {
        candidates.add(box);
        break;
      }
    }
  }
  const clickTargets = [];
  for (const node of candidates) {
    if (!node.getClientRects().length) continue;
    const row = node.closest('[data-channel-id], [data-marker="channel"], [data-marker="channel-item"], li') || node;
    const link = node.matches('a[href]') ? node : row.querySelector('a[href*="/profile/messenger/channel/"]');
    const id = row.getAttribute('data-channel-id');
    const href = link?.href || (id && '/profile/messenger/channel/' + encodeURIComponent(id));
    const url = href ? new URL(href, location.origin) : null;
    if (url && (url.origin !== location.origin || !/^\/profile\/messenger\/channel\/[^/]+\/?$/.test(url.pathname))) continue;
    if (row.querySelectorAll('a[href*="/profile/messenger/channel/"]').length > 1) continue;
    const lines = (row.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (!lines.length || /поддержка авито|авито поддержка/i.test(lines[0])) continue;
    const waiting = lines.some(s => /^жд[её]т ответа$/i.test(s));
    const time = lines.find(s => /^\d{1,2}:\d{2}$/.test(s)) || '';
    const content = lines.filter(s => !/^(?:\d{1,2}:\d{2}|вчера|сегодня|\d+ [а-яё]+\.?|жд[её]т ответа|активный интерес)$/i.test(s));
    const preview = content.at(-1) || '';
    let unread = row.getAttribute('data-unread') === 'true';
    let bold = false;
    for (const el of [row, ...row.querySelectorAll('*')]) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const label = [el.getAttribute('aria-label'), el.getAttribute('data-marker')].join(' ');
      if (/непрочитан|\bunread\b/i.test(label) && !/unread[-_/]?0\b/.test(label)) unread = true;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.opacity === '0') continue;
      if (box.width >= 6 && box.width <= 24 && box.height >= 6 && box.height <= 24 &&
          box.left > row.getBoundingClientRect().left + row.getBoundingClientRect().width * 0.7) {
        const rgb = (style.backgroundColor || '').match(/\d+/g)?.map(Number);
        if (rgb && rgb[0] > 190 && rgb[1] < 115 && rgb[2] < 145 && rgb[3] !== 0) unread = true;
      }
      if (content.length > 1 && el.innerText?.trim() === preview && Number(style.fontWeight) >= 600) bold = true;
    }
    if (!url && (!waiting && !unread && !(bold && time) || content.length < 2)) continue;
    const key = url?.pathname || JSON.stringify(content.slice(0, -1));
    const listing = content.length === 3 ? content[1].replace(/\s*[·•|]\s*\d[\d\s.,]*₽.*$/, '').slice(0, 240) : '';
    const entry = { path: key, url: url ? url.origin + url.pathname : '', name: content[0] || lines[0], listing,
      preview, time, waiting, unread, bold, pending: unread || waiting || (bold && !!time) };
    if (openKey && key === openKey && !url && !clickTargets.includes(row)) clickTargets.push(row);
    if (!rows.has(entry.path) || entry.pending) rows.set(entry.path, entry);
  }
  if (openKey) {
    if (clickTargets.length !== 1) return false;
    clickTargets[0].click();
    return true;
  }
  return [...rows.values()];
}

function inboxChanges(rows, state) {
  const tasks = [];
  const formerTop = rows.findIndex(row => row.path === state.top);
  const now = new Date();
  const minute = now.getHours() + ':' + String(now.getMinutes()).padStart(2, '0');
  for (const [index, row] of rows.entries()) {
    const before = state.seen.get(row.path);
    const signature = JSON.stringify([row.preview, row.time]);
    // A brand new thread must have pushed the previous top row down in a live list.
    const arrived = !before && formerTop > index && row.time.replace(/^0(?=\d:)/, '') === minute &&
      state.minute !== minute && state.lastScan && Date.now() - state.lastScan < 15000;
    const fresh = Boolean(row.unread && row.url && (arrived || (before && before.preview !== row.preview)));
    state.seen.set(row.path, { preview: row.preview, signature });
    if (!row.pending || state.done.get(row.path) === signature ||
        (!row.unread && before?.preview === row.preview && state.done.has(row.path))) continue;
    state.done.set(row.path, signature);
    tasks.push({ ...row, fresh });
  }
  if (rows.length) {
    state.top = rows[0].path;
    state.minute ??= minute;
    state.lastScan = Date.now();
  }
  return tasks;
}

function inboxMaySend(mode, task, item, template) {
  return Boolean(task.fresh && task.unread && item.path === task.path &&
    (mode === 'all' || (mode === 'rules' && template)) &&
    item.last.id && item.last.explicit && item.last.author === 'Собеседник' &&
    !item.outgoing && !isDecline(item) && !isOrderNotice(item) &&
    normalized(task.preview) && normalized(task.preview) === normalized(item.last.text));
}

function selectBuyer() {
  const record = session?.records?.get(ui('buyers').value);
  if (!record) return;
  renderDraft(record.item, record.text);
  ui('preview').textContent = record.name + ' · ' + record.preview +
    (record.previous ? '\nПредыдущие правки: ' + record.previous : '');
  ui('progress').textContent = record.status;
  ui('visit').disabled = false;
  buttons();
}

ui('scope').onchange = () => {
  const inbox = ui('scope').value === 'inbox';
  ui('scopeInfo').hidden = !inbox;
  ui('toggle').textContent = inbox ? 'Проверять входящие' : 'Подготовить ответ и следить за чатом';
  if (inbox) {
    ui('remote').checked = false;
    ui('remote').onchange();
  }
  ui('remote').disabled = inbox;
  ui('delivery').value = 'draft';
};
ui('buyers').onchange = selectBuyer;
ui('draft').oninput = () => {
  const record = session?.records?.get(current?.path);
  if (record) {
    record.text = ui('draft').value;
    record.edited = true;
  }
  buttons();
};
ui('visit').onclick = async () => {
  const item = current;
  if (!item) return;
  try {
    const tab = await chrome.tabs.get(item.id);
    if (new URL(tab.url).pathname !== item.path) throw Error();
    await chrome.tabs.update(item.id, { active: true });
  } catch { progress('Вкладка закрыта или изменена. Проверьте диалог в списке.'); }
};

async function openChannel(active, task) {
  if (!task.url) {
    const query = { windowId: active.windowId, url: ['https://www.avito.ru/profile/messenger/channel/*', 'https://avito.ru/profile/messenger/channel/*'] };
    const before = new Set((await chrome.tabs.query(query)).map(t => t.id));
    if (session !== active || !await inject(active.list, scanInbox, task.path)) throw Error('Не удалось однозначно определить строку.');
    for (let i = 0; i < 12 && session === active; i++) {
      await sleep(500);
      const opened = (await chrome.tabs.query(query)).filter(t => !before.has(t.id) && t.openerTabId === active.list);
      if (opened.length > 1) throw Error('Открыто несколько вкладок.');
      if (opened.length === 1 && opened[0].url) {
        task.url = opened[0].url;
        task.path = new URL(task.url).pathname;
        task.clicked = true;
        active.tabs.set(task.path, opened[0].id);
        break;
      }
    }
    if (!task.url) throw Error('Не удалось связать диалог с новой вкладкой.');
  }
  let tab = active.tabs.has(task.path) ? await chrome.tabs.get(active.tabs.get(task.path)).catch(() => null) : null;
  if (session !== active) return;
  if (!tab || !tab.url || new URL(tab.url).pathname !== task.path) {
    tab = await chrome.tabs.create({ url: task.url, active: false, windowId: active.windowId });
    active.tabs.set(task.path, tab.id);
  }
  const source = { source: tab.id, bound: task.path };
  let prior;
  for (let i = 0; i < 20 && session === active; i++) {
    await sleep(750);
    if (session !== active) return;
    const state = await chrome.tabs.get(tab.id);
    if (state.status !== 'complete') continue;
    const item = await snapshot(source);
    if (item && item.key === prior) {
      if (task.clicked && normalized(task.preview) !== normalized(item.last.text)) throw Error('Последняя реплика не совпала со списком.');
      return item;
    }
    prior = item?.key;
  }
  throw Error('Не удалось прочитать переписку.');
}

async function prepareInbox(active, task) {
  const item = await openChannel(active, task);
  if (session !== active || !item) return;
  if (!item.listing && !task.clicked) item.listing = task.listing || '';
  const old = active.records.get(item.path);
  if (old?.item.key === item.key) return;
  const template = matchRule(rules, item.last.text);
  const automatic = inboxMaySend(active.mode, task, item, template) && !cache.has(item.key);
  let text = cache.get(item.key);
  let status = '';
  if (item.outgoing) status = 'Вы уже ответили.';
  else if (isOrderNotice(item)) text = 'Спасибо за заказ!';
  else if (template) text = template.answer;
  else if (isDecline(item)) text = 'Хорошо, спасибо, что сообщили!';
  else if (!text && ui('ai').checked) {
    active.generating = true;
    try { text = await generate(item, active, !automatic); }
    catch (e) { status = e.message; }
    finally { active.generating = false; }
  }
  if (active !== session) return;
  const latest = await snapshot({ source: item.id, bound: item.path });
  if (active !== session) return;
  if (!latest || latest.key !== item.key) {
    throw Error('Сообщения изменились. Проверьте чат.');
  }
  if (item.outgoing || isSkip(text)) text = '';
  if (text) cache.set(item.key, text);
  const record = { item, text: text || '', name: task.name, preview: item.last.text,
    status: status || (text ? (template ? 'Черновик из шаблона.' : 'Черновик готов.') : 'Проверьте диалог вручную.') };
  if (old?.edited) {
    record.text = '';
    record.status = 'Пришло новое сообщение. Предыдущий текст не отправлен.';
    record.previous = old.text;
  }
  active.records.set(item.path, record);
  const list = ui('buyers');
  if (!old) list.add(new Option(task.name + ' · ' + task.preview.slice(0, 40), item.path));
  else Array.from(list.options).find(o => o.value === item.path).textContent = task.name + ' · ' + task.preview.slice(0, 40);
  list.disabled = false;
  if (list.value === item.path) selectBuyer();
  notifyUser(record.text ? 'Новый черновик во входящих.' : 'Проверьте входящий диалог.');
  if (automatic && (template || item.card?.description) && record.text && !busy && !old?.edited) await deliver(true, true, record);
}

const inboxUrl = 'https://www.avito.ru/profile/messenger';

async function openInboxTab(active) {
  progress('Открываю «Сообщения» Avito…');
  const tabs = await chrome.tabs.query({ currentWindow: true });
  if (active !== session) return;
  const candidates = tabs.filter(t => (t.url === inboxUrl || t.url === inboxUrl + '/') && !t.pendingUrl);
  let tab = candidates.find(t => t.active) || candidates[0];
  if (!tab) tab = await chrome.tabs.create({ url: inboxUrl, active: true });
  else if (!tab.active) tab = await chrome.tabs.update(tab.id, { active: true });
  for (let i = 0; i < 60 && active === session; i++) {
    const state = await chrome.tabs.get(tab.id);
    if (!state.pendingUrl && state.status === 'complete') {
      if (!/^https:\/\/www\.avito\.ru\/profile\/messenger\/?([?#]|$)/.test(state.url || '')) {
        throw Error('Проверьте вход в аккаунт Avito и доступ к сообщениям.');
      }
      return state;
    }
    await sleep(500);
  }
  if (active === session) throw Error('Список сообщений не загрузился за 30 секунд.');
}

async function watchInbox(active, tab) {
  if (active !== session) return;
  if (!/^https:\/\/(www\.)?avito\.ru\/profile\/messenger\/?([?#]|$)/.test(tab?.url || '')) {
    return stopAuto('Откройте «Сообщения» Avito со списком чатов и запустите проверку.');
  }
  Object.assign(active, { list: tab.id, windowId: tab.windowId, records: new Map(), tabs: new Map(), seen: new Map(), done: new Map() });
  ui('queue').hidden = false;
  ui('buyers').replaceChildren();
  ui('buyers').disabled = ui('visit').disabled = true;
  ui('preview').textContent = '';
  progress('Ищу непрочитанные сообщения…');
  let error = '';
  while (active === session) {
    const rows = await inject(tab.id, scanInbox);
    if (active !== session) return;
    if (!Array.isArray(rows)) throw Error('Вернитесь в список сообщений и запустите проверку снова.');
    const tasks = inboxChanges(rows, active);
    for (const [index, task] of tasks.entries()) {
      if (active !== session) return;
      ui('counts').textContent = 'Проверяю ' + (index + 1) + ' из ' + tasks.length + ' · ' + task.name;
      try { await prepareInbox(active, task); }
      catch (e) { error = task.name + ' · ' + e.message; }
    }
    if (active !== session) return;
    ui('counts').textContent = (active.mode === 'all' ? 'ИИ следит за входящими. ' : '') +
      'В списке: ' + rows.length + ' · обработано: ' + active.records.size +
      (error ? ' · ' + error : '');
    if (!active.records.size) progress(rows.length ? 'Жду новых входящих.' : 'Строки диалогов не распознаны. Проверьте вкладку списка.');
    await sleep(4000);
  }
}
