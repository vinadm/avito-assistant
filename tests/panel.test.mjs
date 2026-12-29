import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function panel() {
  const fields = Object.fromEntries(Array.from(
    readFileSync('extension/panel.html', 'utf8').matchAll(/id="([^"]+)"/g),
    match => [match[1], { value: '', focus() {}, addEventListener() {} }]
  ));
  const storage = new Map();
  const context = {
    crypto: globalThis.crypto,
    document: { getElementById: id => fields[id] },
    localStorage: {
      removeItem: key => storage.delete(key),
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value)
    },
    AbortSignal,
  };
  vm.runInNewContext(readFileSync('extension/listing.js', 'utf8'), context);
  vm.runInNewContext(readFileSync('extension/panel.js', 'utf8'), context);
  vm.runInNewContext(readFileSync('extension/auto.js', 'utf8'), context);
  vm.runInNewContext(readFileSync('extension/inbox.js', 'utf8'), context);
  return { context, fields, storage };
}

async function permissionPanel() {
  const { context, fields } = panel();
  const event = { addListener() {} };
  const requests = [];
  const granted = new Set(['https://www.avito.ru/*', 'https://avito.ru/*']);
  const tab = { url: 'https://www.avito.ru/profile/messenger/channel/example' };
  fields.ai.checked = true;
  fields.delivery.value = 'draft';
  fields.scope.value = 'one';
  context.chrome = {
    tabs: { query: async () => [tab], onActivated: event, onUpdated: event },
    permissions: {
      onAdded: event, onRemoved: event,
      contains: async p => [...p.origins || [], ...p.permissions || []].every(x => granted.has(x)),
      request: p => { requests.push(p); return Promise.resolve(false); }
    }
  };
  await vm.runInNewContext(readFileSync('extension/access.js', 'utf8'), context);
  return { context, fields, requests, granted, tab };
}

test('permission button requests only missing access synchronously and blocks denied modes', async () => {
  const { fields, requests } = await permissionPanel();
  assert.equal(fields.toggle.disabled, true);
  assert.equal(fields.allMode.disabled, true);
  const promise = fields.allowAccess.onclick();
  assert.equal(requests.length, 1);
  assert.deepEqual([...requests[0].origins], ['https://chatgpt.com/*']);
  await promise;
  assert.equal(fields.toggle.disabled, true);
  await fields.toggle.onclick();
  assert.equal(requests.length, 1);
  fields.ai.checked = false;
  await fields.ai.onchange();
  assert.equal(fields.toggle.disabled, false);
  assert.equal(fields.allMode.disabled, true);
});

test('permitted auto mode starts without requesting permissions after confirmation', async () => {
  const { context, fields, requests, granted, tab } = await permissionPanel();
  granted.add('https://chatgpt.com/*');
  await context.refreshAccess();
  assert.equal(fields.inboxMode.disabled, true);
  assert.equal(fields.toggle.disabled, false);
  assert.equal(fields.allowAccess.hidden, true);
  fields.delivery.value = 'all';
  fields.delivery.onchange();
  assert.equal(fields.scope.value, 'inbox');
  assert.equal(fields.scope.disabled, true);
  context.confirm = () => true;
  let created;
  context.chrome.tabs.create = async options => {
    created = { ...options, id: 55, status: 'complete' };
    return created;
  };
  context.chrome.tabs.get = async () => created;
  let started;
  context.watchInbox = async (active, list) => {
    assert.equal(list.id, 55);
    started = active.mode;
  };
  await fields.toggle.onclick();
  assert.equal(created.url, 'https://www.avito.ru/profile/messenger');
  assert.equal(created.active, true);
  assert.equal(started, 'all');
  assert.equal(requests.length, 0);
  await fields.toggle.onclick();
  tab.url = 'https://www.avito.ru/profile/messenger';
  await context.refreshAccess();
  assert.equal(fields.scope.value, 'inbox');
  assert.equal(fields.oneMode.disabled, true);
  assert.equal(fields.remote.disabled, true);
  tab.url = 'https://chatgpt.com/';
  await context.refreshAccess();
  assert.equal(fields.toggle.disabled, true);
});

test('AI launch from Avito finds the unfiltered inbox and waits for it instead of creating duplicates', async () => {
  const { context, fields, granted, tab } = await permissionPanel();
  tab.url = 'https://www.avito.ru/';
  granted.add('https://chatgpt.com/*');
  await context.refreshAccess();
  assert.equal(fields.allMode.disabled, false);
  fields.delivery.value = 'all';
  fields.delivery.onchange();
  const url = 'https://www.avito.ru/profile/messenger';
  const list = { id: 44, url, active: false };
  context.chrome.tabs.query = async () => [tab, { id: 43, url: url + '?filter=unread' }, list];
  context.chrome.tabs.update = async (id, opts) => {
    assert.equal(id, 44);
    assert.equal(opts.active, true);
    return list;
  };
  let polls = 0;
  context.setTimeout = cb => cb();
  context.chrome.tabs.get = async () => ({ ...list, status: ++polls === 1 ? 'loading' : 'complete' });
  context.confirm = () => true;
  let watched;
  context.watchInbox = async (_, t) => { watched = t.id; };
  await fields.toggle.onclick();
  assert.equal(watched, 44);
  assert.equal(polls, 2);
});

test('rules use full questions, skip service templates and reject duplicates', () => {
  const { context } = panel();
  const rules = [{ questions: ['Есть доставка?', 'Отправите?'], answer: 'Да' },
    { questions: ['Приветствие'], manual: true, answer: 'Здравствуйте!' }];
  context.validateRules(rules);
  assert.equal(context.matchRule(rules, 'Добрый день! Есть доставка?').answer, 'Да');
  assert.equal(context.matchRule(rules, 'Есть доставка? А сколько стоит?'), undefined);
  assert.equal(context.matchRule(rules, 'Приветствие'), undefined);
  assert.throws(() => context.validateRules([...rules, rules[0]]));
});

async function localDraft(question, answer) {
  const { context, fields } = panel();
  const path = '/profile/messenger/channel/example';
  const item = { chat: 'Собеседник: ' + question, path, ids: ['1'],
    last: { text: question, id: '1', explicit: true, author: 'Собеседник' } };
  let reads = 0;
  context.URL = URL;
  context.chrome = {
    tabs: { get: async () => ({ id: 1, url: 'https://www.avito.ru' + path }) },
    scripting: { executeScript: async ({ func }) => {
      assert.equal(func.name, 'readChat');
      reads++;
      return [{ result: item }];
    } }
  };
  context.setTimeout = cb => {
    if (reads >= 3) vm.runInNewContext('session = null', context);
    cb();
  };
  fields.ai.checked = true;
  context.path = path;
  await vm.runInNewContext(`
    rules = [{questions:['Доставка?'], answer:'Да'}];
    session = {mode:'all', bound:path, source:1};
    monitor(session)
  `, context);
  assert.equal(fields.draft.value, answer);
  assert.equal(fields.draft.disabled, false);
  assert.equal(fields.sendAvito.disabled, false);
  return fields;
}

test('matching question prepares editable draft without ChatGPT or sending', async () => {
  await localDraft('Доставка?', 'Да');
});

test('decline gets a local draft, with no tab opening or send', async () => {
  const fields = await localDraft('Не интересует', 'Хорошо, спасибо, что сообщили!');
  assert.match(fields.progress.textContent, /вручную/);
  const { context } = panel();
  assert.equal(context.isDecline({ last: { text: 'Обмен не интересует, есть доставка?' } }), false);
  assert.doesNotMatch(context.makePrompt('Вопрос'), /ПРОПУСТИТЬ/);
  assert.match(context.makePrompt('Вопрос', false), /ПРОПУСТИТЬ/);
});

test('reads text from a tagged two-turn chat despite hidden stop control', () => {
  const { context } = panel();
  const prompt = '[Диалог 1234567890abcdef] Вопрос';
  context.location = { origin: 'https://chatgpt.com', pathname: '/c/test' };
  context.document.querySelector = s => s.includes('stop-button') ? { getClientRects: () => [] } : null;
  const turns = [{ textContent: prompt }, { querySelector: () => ({ textContent: 'Готовый ответ' }) }];
  context.document.querySelectorAll = s => s.includes('conversation-turn-') ? turns : [];
  assert.equal(context.chatPage('answer', prompt).text, 'Готовый ответ');
  assert.ok(context.chatPage('answer', prompt.replace('1234', '9999')).error);
});

test('auto delivery requires a new incoming ID, same thread and explicit opt-in', () => {
  const { context } = panel();
  const prev = { path: '/x', id: 2, ids: ['1'], last: { id: '1' } };
  const next = { path: '/x', id: 2, ids: ['1', '2'], last: { id: '2', author: 'Собеседник', explicit: true } };
  assert.equal(context.maySend('draft', next, prev, true), false);
  assert.equal(context.maySend('rules', next, prev, false), false);
  assert.equal(context.maySend('rules', next, prev, true), true);
  assert.equal(context.maySend('all', next, prev, false), true);
  assert.equal(context.maySend('all', next, null, false), false);
  assert.equal(context.maySend('all', next, next, true), false);
  assert.equal(context.maySend('all', next, { ...prev, path: '/z' }, true), false);
  next.last.explicit = false;
  assert.equal(context.maySend('all', next, prev, true), false);
});

test('existing matching ChatGPT prompt can resume without inserting a second copy', () => {
  const { context } = panel();
  context.location = { origin: 'https://chatgpt.com', pathname: '/' };
  context.document.querySelector = () => ({ innerText: 'same prompt' });
  context.document.querySelectorAll = () => [];
  assert.equal(context.chatPage('fill', 'same prompt').ready, true);
  assert.ok(context.chatPage('fill', 'different prompt').error);
});

test('auto mode ignores selection and identifies outgoing messages', () => {
  const { fields, context } = panel();
  assert.equal(fields.provider.value, 'auto');
  context.location = { protocol: 'https:', hostname: 'www.avito.ru', pathname: '/profile/messenger/channel/example' };
  context.window = { getSelection: () => 'unrelated' };
  context.document.querySelectorAll = () => ['incoming', 'outgoing'].map(className => ({
    className, innerText: 'Пример\n19:52', getClientRects: () => [1], closest: () => null, getAttribute: () => ''
  }));
  const item = context.readChat(true);
  assert.equal(item.outgoing, true);
  assert.equal(item.chat, 'Собеседник: Пример\nЯ: Пример');
});

test('web connector only submits an exact prompt to a fresh chat', () => {
  const { context } = panel();
  context.location = { origin: 'https://chatgpt.com', pathname: '/' };
  let clicks = 0;
  const editor = { innerText: 'another draft' };
  const button = { id: 'composer-submit-button', getAttribute: () => null,
    getClientRects: () => [1], click: () => clicks++ };
  context.document.querySelectorAll = s => s === 'button' ? [button] : [];
  context.document.querySelector = s => s === '#prompt-textarea' ? editor : null;
  assert.ok(context.chatPage('fill', 'test').error);
  assert.ok(context.chatPage('send', 'test').error);
  editor.innerText = 'test';
  context.location.pathname = '/c/old';
  assert.ok(context.chatPage('send', 'test').error);
  context.location.pathname = '/';
  assert.equal(context.chatPage('send', 'test').ready, true);
  assert.equal(clicks, 1);
  button.disabled = true;
  assert.ok(context.chatPage('send', 'test').waiting);
  assert.equal(clicks, 1);
});

test('composer accepts a unique localized send button and refuses attachments', () => {
  const { context } = panel();
  context.location = { origin: 'https://chatgpt.com', pathname: '/' };
  const prompt = context.makePrompt('Напишите @example_user');
  assert.doesNotMatch(prompt, /@example_user/);
  let clicks = 0;
  const button = { getAttribute: k => k === 'aria-label' ? 'Отправить сообщение' : null,
    getClientRects: () => [1], click: () => clicks++ };
  const form = { querySelectorAll: () => [button], querySelector: () => null };
  const editor = { innerText: prompt, closest: () => form };
  context.document.querySelector = s => s === '#prompt-textarea' ? editor : null;
  context.document.querySelectorAll = () => [];
  assert.equal(context.chatPage('send', prompt).ready, true);
  form.querySelector = () => ({});
  assert.ok(context.chatPage('send', prompt).error);
  assert.equal(clicks, 1);
});

test('detects left and right text inside full-width Avito rows', () => {
  const { context } = panel();
  context.location = { protocol: 'https:', hostname: 'www.avito.ru', pathname: '/profile/messenger/channel/example' };
  context.window = { getSelection: () => '' };
  context.document.querySelectorAll = () => [50, 380].map(left => ({
    innerText: 'Текст', getClientRects: () => [1], getAttribute: () => '',
    closest: () => null, querySelector: () => null,
    getBoundingClientRect: () => ({ left: 0, right: 600, width: 600 }),
    querySelectorAll: () => [{ innerText: 'Текст', getBoundingClientRect: () => ({ left, right: left + 200, width: 200 }) }]
  }));
  assert.equal(context.readChat(true).chat, 'Собеседник: Текст\nЯ: Текст');
});

test('each request releases its background tab before starting the next one', async () => {
  const { context, fields } = panel();
  const path = '/profile/messenger/channel/example';
  const avito = { id: 1, url: 'https://www.avito.ru' + path };
  const work = { id: 2, url: 'https://chatgpt.com/' };
  let selected = avito;
  let creates = 0;
  let closed = 0;
  let sends = 0;
  context.URL = URL;
  context.setTimeout = cb => cb();
  context.chrome = {
    tabs: {
      query: async () => [selected],
      get: async id => id === 1 ? avito : work,
      create: async () => { assert.equal(creates, closed); creates++; selected = work; return work; },
      remove: async id => { assert.equal(id, 2); closed++; selected = avito; }
    },
    scripting: {
      executeScript: async ({ target, args }) => {
        if (target.tabId === 1) return [{ result: { chat: 'Вопрос ' + context.n, path } }];
        if (args[0] === 'send') sends++;
        if (args[0] === 'close') return [{ result: { safe: true } }];
        return [{ result: args[0] === 'answer' ? { text: 'Ответ' } : { ready: true } }];
      }
    }
  };
  vm.runInNewContext('session = {}', context);
  for (context.n of [1, 2]) {
    const reply = await vm.runInNewContext('(async () => generate(await snapshot(session), session))()', context);
    assert.equal(reply, 'Ответ');
  }
  assert.equal(creates, 2);
  assert.equal(closed, 2);
  assert.equal(sends, 2);
  assert.match(fields.progress.textContent, /Анализирую переписку/);
  const pending = await vm.runInNewContext('snapshot(session)', context);
  context.n++;
  context.pending = pending;
  await assert.rejects(vm.runInNewContext('generate(pending, session)', context), /Диалог изменился/);
  assert.equal(creates, 3);
  assert.equal(closed, 3);
  assert.equal(sends, 2);
});

test('cleanup leaves active, pinned, redirected and edited tabs alone', async () => {
  const { context } = panel();
  const prompt = '[Диалог 1234567890abcdef] Вопрос';
  const tab = { id: 33, url: 'https://chatgpt.com/c/work' };
  const editor = { innerText: 'Собственный черновик' };
  context.location = new URL(tab.url);
  context.document.querySelector = s => s === '#prompt-textarea' ? editor : null;
  context.document.querySelectorAll = s => s.includes('role="user"') ? [{ innerText: prompt }] : [];
  const removed = [];
  context.chrome = {
    tabs: { get: async () => tab, remove: async id => removed.push(id) },
    scripting: { executeScript: async ({func, args}) => [{ result: func(...args) }] }
  };
  await context.closeWorkTab(tab, prompt);
  editor.innerText = '';
  for (const key of ['active', 'pinned', 'pendingUrl']) {
    tab[key] = true;
    await context.closeWorkTab(tab, prompt);
    tab[key] = false;
  }
  await context.closeWorkTab(tab, prompt + ' другой');
  assert.deepEqual(removed, []);
  await context.closeWorkTab(tab, prompt);
  assert.deepEqual(removed, [33]);
});

test('order notification is recognized without an AI request', () => {
  const { context } = panel();
  assert.equal(context.isOrderNotice({ last: { text: 'У вас новый заказ. Отправьте его через пункт Авито.' } }), true);
  assert.equal(context.isOrderNotice({ last: { text: 'Заказ уже отправлен?' } }), false);
  assert.equal(context.isSkip(' [ПРОПУСТИТЬ]. '), true);
});

test('remote preparation keeps edited draft and transmits only a status', async () => {
  const { context, fields } = panel();
  const path = '/profile/messenger/channel/example';
  const ticket = 'a'.repeat(36);
  const calls = [];
  context.URL = URL;
  context.chrome = {
    tabs: { get: async () => ({ id: 1, url: 'https://www.avito.ru' + path }) },
    scripting: { executeScript: async ({ func }) => {
      assert.equal(func.name, 'readChat');
      return [{ result: { chat: 'example', path, last: { id: '1' } } }];
    } }
  };
  context.fetch = async (url, opts) => {
    calls.push(url);
    assert.equal(opts.body, undefined);
    return Response.json({ ticket });
  };
  context.path = path;
  fields.draft.value = 'Мои правки';
  await vm.runInNewContext(`(async () => {
    session = {mode:'draft', remote:true, bound:path, source:1};
    current = await snapshot(session);
    await pollCommand(session, current);
  })()`, context);
  assert.deepEqual(calls, ['http://127.0.0.1:38762/prepare', 'http://127.0.0.1:38762/' + ticket + '/ready']);
  assert.equal(fields.draft.value, 'Мои правки');
});

test('collapsed request is matched only by its unique tag and prefix', () => {
  const { context } = panel();
  const prompt = '[Диалог 1234567890abcdef] ' + 'Пример длинного запроса '.repeat(20);
  const user = { innerText: prompt.slice(0, 130) + '…\nПоказать ещё' };
  const answer = { querySelector: () => null, innerText: '[ПРОПУСТИТЬ]' };
  context.location = { origin: 'https://chatgpt.com', pathname: '/c/test' };
  context.document.querySelector = () => null;
  context.document.querySelectorAll = s => s.includes('user') ? [user] : [answer];
  assert.equal(context.chatPage('answer', prompt).text, '[ПРОПУСТИТЬ]');
  assert.ok(context.chatPage('answer', prompt.replace('1234', '9999')).error);
});

test('insertion refuses other conversations and existing drafts', () => {
  const { context } = panel();
  context.location = { hostname: 'www.avito.ru', pathname: '/example' };
  assert.equal(context.insertDraft('/other', 'test'), false);
  context.document.querySelectorAll = () => [{
    getClientRects: () => [1], value: 'draft', placeholder: 'Сообщение', getAttribute: () => ''
  }];
  assert.equal(context.insertDraft('/example', 'test'), false);
});

test('browser mode copies the prompt without network or credentials', async () => {
  const { fields, context } = panel();
  let copied;
  context.navigator = { clipboard: { writeText: text => { copied = text; } } };
  fields.provider.value = 'browser';
  fields.provider.onchange();
  context.fetch = () => assert.fail('Unexpected request');
  fields.chat.value = 'Можно забрать завтра?';
  fields.mode.value = 'Подготовить ответ';
  fields.question.value = 'После 12';
  await fields.run.onclick();
  assert.match(copied, /Можно забрать завтра/);
  assert.match(copied, /После 12/);
  assert.equal(fields.automatic.hidden, true);
});

test('Ollama mode lists local models and uses only loopback without credentials', async () => {
  const { fields, context } = panel();
  context.Option = class { constructor(value) { this.value = value; } };
  fields.model.replaceChildren = function () { this.options = []; };
  fields.model.add = function (o) { this.options.push(o); this.value = o.value; };
  const urls = [];
  context.fetch = async (url, opts) => {
    urls.push(url);
    if (url.endsWith('tags')) return Response.json({ models: [
      { name: 'local', size: 123 }, { name: 'example:cloud', size: 123 }
    ] });
    assert.equal(opts.headers.Authorization, undefined);
    assert.equal(JSON.parse(opts.body).model, 'local');
    return Response.json({ message: { content: 'Да' } });
  };
  fields.provider.value = 'local';
  await fields.provider.onchange();
  fields.chat.value = 'В наличии?';
  fields.mode.value = 'Подготовить ответ';
  fields.question.value = '';
  await fields.run.onclick();
  assert.equal(fields.result.value, 'Да');
  assert.equal(fields.model.options.length, 1);
  assert.deepEqual(urls, ['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/api/chat']);
});

test('distinguishes inbox from conversation and loads last 30 messages', () => {
  const { context } = panel();
  context.window = { getSelection: () => '' };
  context.location = { protocol: 'https:', hostname: 'www.avito.ru', pathname: '/profile/messenger/' };
  assert.equal(context.readChat().list, true);
  context.location.pathname += 'channel/example';
  context.document.querySelectorAll = selector => selector.includes('data-message-id')
    ? Array.from({ length: 31 }, (_, i) => ({ innerText: String(i), getClientRects: () => [1] })) : [];
  assert.equal(context.readChat().split('\n')[0], '1');
  context.window.getSelection = () => 'Выделенный текст';
  assert.equal(context.readChat(), 'Выделенный текст');
});
test('Edge returns a marked reply to the panel without message role attributes', async () => {
  const { context, fields } = panel();
  const path = '/profile/messenger/channel/example';
  const source = { id: 1, url: 'https://www.avito.ru' + path };
  const work = { id: 2, url: 'https://chatgpt.com/c/example?temporary-chat=true' };
  const item = { chat: 'Собеседник: Можно оформить доставку?', path, ids: ['1'],
    last: { id: '1', author: 'Собеседник', text: 'Можно оформить доставку?', explicit: true } };
  context.URL = URL;
  context.location = new URL(work.url);
  context.document.querySelectorAll = () => [];
  context.document.querySelector = () => null;
  const answer = 'Здравствуйте! Какой службой доставки хотите оформить заказ?';
  let polls = 0;
  let sends = 0;
  context.chrome = {
    tabs: { get: async id => id === 1 ? source : work, create: async () => work },
    scripting: { executeScript: async ({ target, args, func }) => {
      if (target.tabId === 1) {
        assert.equal(func.name, 'readChat');
        return [{ result: item }];
      }
      const [step, prompt] = args;
      if (step === 'send') sends++;
      if (step !== 'answer') return [{ result: { ready: true } }];
      const code = prompt.match(/^\[Диалог (\w+)\]/)[1];
      context.document.body = { innerText: prompt + '\nBEGIN-' + code + '\n' + answer +
        (++polls === 1 ? '' : '\nEND-' + code + '\nКопировать') };
      return [{ result: func(step, prompt) }];
    } }
  };
  context.setTimeout = cb => {
    if (fields.draft.value || polls > 5) vm.runInNewContext('session = null', context);
    cb();
  };
  context.path = path;
  fields.ai.checked = true;
  await vm.runInNewContext('session = {mode:"draft", bound:path, source:1}; monitor(session)', context);
  assert.equal(fields.draft.value, answer);
  assert.equal(sends, 1);
  assert.equal(polls, 3);
});

test('foreign, incomplete and duplicate markers never become drafts', () => {
  const { context } = panel();
  const code = '1234567890abcdef';
  const prompt = '[Диалог ' + code + '] Вопрос';
  context.location = { origin: 'https://chatgpt.com' };
  context.document.querySelector = () => null;
  context.document.querySelectorAll = () => [];
  const block = 'BEGIN-' + code + '\nОтвет\nEND-' + code;
  for (const innerText of [block.repeat(2), block.replaceAll(code, 'ffffffffffffffff'), block.slice(0, -3)]) {
    context.document.body = { innerText };
    assert.ok(context.chatPage('answer', prompt).waiting);
  }
});
test('listing header supplies the model without seller name or price', () => {
  const { context } = panel();
  context.location = { protocol: 'https:', hostname: 'www.avito.ru', pathname: '/profile/messenger/channel/example' };
  context.window = { getSelection: () => '' };
  const title = 'Продаю iPad Pro 10.5” (A1709) 64 Гб';
  const header = { innerText: 'Иван\n' + title + ' · 8 500 ₽', getClientRects: () => [1], closest: () => null };
  const msg = { innerText: 'Доброе утро, 26 Ios поддерживает?', getClientRects: () => [1],
    closest: () => null, className: 'incoming', getAttribute: () => '' };
  context.document.querySelectorAll = s => s.includes('message/text') ? [msg] :
    s.includes('item-info') ? [header] : [];
  const item = context.readChat(true);
  assert.equal(item.listing, title);
  const prompt = context.makePrompt(item.chat, true, item.listing);
  assert.ok(prompt.includes(title));
  assert.match(prompt, /не поддерживает iPadOS 26/);
  assert.doesNotMatch(prompt, /Иван|8 500/);
  assert.doesNotMatch(context.makePrompt(item.chat, true, 'iPad Air A2123'), /A1709/);
  assert.ok(context.readChat().startsWith('Объявление: ' + title));
  context.window.getSelection = () => 'Фрагмент';
  assert.equal(context.readChat(), 'Объявление: ' + title + '\n\nФрагмент');
});
test('only the linked listing reaches the prompt, never a link from a message', async () => {
  const { context } = panel();
  context.URL = URL;
  context.window = { getSelection: () => '' };
  context.location = new URL('https://www.avito.ru/profile/messenger/channel/example');
  const link = 'https://www.avito.ru/city/tablets/ipad_123456789';
  const title = 'iPad A1709';
  const anchor = { href: link + '?tracking=abc', innerText: title, getClientRects: () => [1],
    closest: s => s.includes('header') ? {} : null };
  const other = { ...anchor, href: link + '1', closest: () => ({}) };
  const msg = { innerText: 'Есть царапины?', getClientRects: () => [1], closest: () => null,
    className: 'incoming', getAttribute: () => '' };
  context.document.querySelectorAll = s => s.includes('message/text') ? [msg] :
    s.includes('item-title') ? [anchor] : s.startsWith('a[href') ? [anchor, other] : [];
  const item = context.readChat(true);
  assert.equal(item.link, link);
  context.location = new URL(link);
  const values = { h1: title, '[itemprop="description"]': 'Царапина на корпусе. Тел. +7 900 000 00 00',
    '[itemprop="price"]': '8500 ₽', '[data-marker="item-view/item-params"]': 'Память: 64 ГБ' };
  context.document.querySelector = s => values[s] ? { innerText: values[s], closest: () => null } : null;
  assert.equal(context.readListing('999999999'), null);
  const card = context.readListing('123456789');
  const prompt = context.makePrompt(item.chat, true, title, card);
  assert.match(prompt, /Царапина на корпусе/);
  assert.match(prompt, /64 ГБ/);
  assert.match(prompt, /8500 ₽/);
  assert.doesNotMatch(prompt, /900 000/);
  context.document.querySelector = s => s.includes('canonical') ? { href: link + '2' } : null;
  assert.equal(context.readListing('123456789'), null);
});

test('temporary product tab is closed only while inactive and still on the same listing', async () => {
  const { context } = panel();
  context.URL = URL;
  context.setTimeout = cb => cb();
  const url = 'https://www.avito.ru/city/tablets/product_1234567';
  const state = { id: 33, url, status: 'complete', active: false };
  const removed = [];
  context.chrome = {
    tabs: { create: async () => state, get: async () => state, remove: async id => removed.push(id) },
    scripting: { executeScript: async ({ args }) => [{ result: { title: args[0] } }] }
  };
  assert.equal((await context.loadListing(url)).title, '1234567');
  state.active = true;
  await context.loadListing(url);
  assert.deepEqual(removed, [33]);
  assert.equal(await context.loadListing('https://example.org/product_1234567'), null);
});
test('priced listing beats the careers link and visually latest incoming turn wins across markup', () => {
  const { context, fields } = panel();
  context.URL = URL;
  context.location = new URL('https://www.avito.ru/profile/messenger/channel/test');
  context.window = { getSelection: () => '' };
  const node = innerText => ({ innerText, closest: () => null, getClientRects: () => [1], getAttribute: () => '' });
  const career = { ...node('Карьера в Авито'), href: 'https://www.avito.ru/company/career_test' };
  const product = { ...node('Планшет A1709 · 8 500 ₽'), href: 'https://www.avito.ru/test/tablet_12345678' };
  const turn = (text, className, top) => ({ ...node(text), className, getBoundingClientRect: () => ({ top }) });
  const mine = turn('Хорошо', 'outgoing', 410);
  const buyer = turn('Заберу 31-го, спасибо\n16:27', 'incoming', 540);
  context.document.querySelectorAll = s => {
    if (s.includes('message/text')) return s.includes('data-message-id') ? [buyer, mine] : [mine];
    if (s.includes('item-info')) return [product];
    if (s.includes('header')) return [career];
    return s.startsWith('a[href') ? [career, product] : [];
  };
  const item = context.readChat(true);
  assert.equal(item.listing, 'Планшет A1709');
  assert.equal(item.link, product.href);
  assert.equal(item.outgoing, false);
  assert.equal(item.last.text, 'Заберу 31-го, спасибо');
  context.renderDraft(item);
  assert.equal(fields.lastTurn.textContent, 'Собеседник: Заберу 31-го, спасибо');
  const prompt = context.makePrompt(item.chat, true, item.listing, { description: 'Пятно на дисплее' }, item.last);
  assert.match(prompt, /Пятно на дисплее/);
  assert.match(prompt, /"last":\{"author":"Собеседник","text":"Заберу 31-го, спасибо"/);
  assert.doesNotMatch(prompt, /Карьера/);
});

test('listing waits for description when parameters appear first', async () => {
  const { context } = panel();
  context.URL = URL;
  context.setTimeout = cb => cb();
  const tab = { id: 1, active: true, status: 'complete' };
  let count = 0;
  context.chrome = { tabs: { create: async () => tab, get: async () => tab },
    scripting: { executeScript: async () => [{ result: { title: 'Планшет', parameters: '64 ГБ',
      description: ++count === 1 ? '' : 'Дефект экрана' } }] } };
  assert.equal((await context.loadListing('https://www.avito.ru/test/tablet_12345678')).description, 'Дефект экрана');
  assert.equal(count, 2);
});
