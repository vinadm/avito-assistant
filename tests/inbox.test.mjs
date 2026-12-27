import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function setup() {
  const fields = {};
  const c = {
    URL, console, location: new URL('https://www.avito.ru/profile/messenger'),
    document: { getElementById: id => fields[id] ??= { value: '' } },
    getComputedStyle: el => el.style || {},
    localStorage: { getItem() {}, removeItem() {} },
    setTimeout: cb => cb(),
    Option: class { constructor(text, value) { Object.assign(this, { text, value }); } }
  };
  for (const name of ['auto','panel','inbox']) {
    vm.runInNewContext(readFileSync('extension/' + name + '.js', 'utf8'), c);
  }
  return { c, fields };
}

function row(id, name, text, { dot, bold, waiting } = {}) {
  const rect = { left: 0, width: 600, height: 75 };
  const node = {
    href: 'https://www.avito.ru/profile/messenger/channel/' + id,
    innerText: [name, '8:34', 'Планшет', text, waiting && 'Ждёт ответа'].filter(Boolean).join('\n'),
    closest: () => null, matches: () => true, querySelector: () => null,
    getClientRects: () => [rect], getBoundingClientRect: () => rect, getAttribute: () => '',
    querySelectorAll: s => s !== '*' ? [] : [
      { ...node, innerText: name, style: { fontWeight: '700' } },
      { ...node, innerText: text, style: { fontWeight: bold ? '700' : '400' } },
      { ...node, innerText: '', getBoundingClientRect: () => ({ left: 580, width: 12, height: 12 }),
        style: { backgroundColor: dot ? 'rgb(255, 64, 83)' : 'rgb(0, 170, 66)' } }
    ]
  };
  return node;
}

test('inbox distinguishes red dots, waiting labels and bold previews from names and online status', () => {
  const { c } = setup();
  const rows = [
    row('a', 'Анна', 'Вопрос', { dot: true }),
    row('b', 'Борис', 'Вопрос', { waiting: true }),
    row('c', 'Вера', 'Вопрос', { bold: true }),
    row('d', 'Глеб', 'Ответ'),
    row('e', 'Поддержка Авито', 'Вопрос', { dot: true })
  ];
  c.document.querySelectorAll = s => s.includes('a[href') ? rows : [];
  const seen = c.scanInbox();
  assert.equal(seen.length, 4);
  assert.equal(seen[0].listing, 'Планшет');
  const state = { seen: new Map(), done: new Map() };
  const first = c.inboxChanges(seen, state);
  assert.deepEqual(Array.from(first, r => r.name), ['Анна','Борис','Вера']);
  assert.ok(first.every(r => !r.fresh));
  assert.equal(c.inboxChanges(seen, state).length, 0);
  rows[3] = row('d', 'Глеб', 'Есть доставка?', { dot: true });
  const [task] = c.inboxChanges(c.scanInbox(), state);
  assert.ok(task.fresh);
  const item = { path: task.path, last: { text: task.preview, id: 'm', explicit: true, author: 'Собеседник' } };
  assert.equal(c.inboxMaySend('draft', task, item, true), false);
  assert.equal(c.inboxMaySend('all', task, item, false), true);
  assert.equal(c.inboxMaySend('rules', task, item, false), false);
  assert.equal(c.inboxMaySend('rules', task, item, true), true);
  item.last.text = 'Другая реплика';
  assert.equal(c.inboxMaySend('all', task, item, true), false);
});

test('two background chats keep separate drafts, preserve edits and skip backlog delivery', async () => {
  const { c, fields } = setup();
  const tabs = [];
  const list = fields.buyers ??= { value: '' };
  list.options = [];
  list.add = o => { list.options.push(o); list.value ||= o.value; };
  c.chrome = {
    tabs: {
      create: async opts => {
        assert.equal(opts.active, false);
        const tab = { ...opts, id: tabs.length, status: 'complete' };
        tabs.push(tab);
        return tab;
      },
      get: async i => tabs[i]
    },
    scripting: { executeScript: async ({ target, func }) => {
      assert.equal(func.name, 'readChat');
      const path = new URL(tabs[target.tabId].url).pathname;
      const text = target.tabId ? 'Когда?' : 'Где?';
      return [{ result: { chat: text, path, last: { text, author: 'Собеседник', explicit: true, id: '1' } } }];
    } }
  };
  const active = { inbox: true, mode: 'all', tabs: new Map(), records: new Map() };
  c.active = active;
  vm.runInNewContext("session=active;rules=[{questions:['Где?'],answer:'Москва'},{questions:['Когда?'],answer:'Завтра'}]",c);
  const task = name => ({ name, preview:name, path:'/profile/messenger/channel/'+name, url:'https://www.avito.ru/profile/messenger/channel/'+name });
  await c.prepareInbox(active, task('a'));
  assert.equal(fields.draft.value, 'Москва');
  fields.draft.value = 'Мои правки';
  fields.draft.oninput();
  await c.prepareInbox(active, task('b'));
  assert.equal(fields.draft.value, 'Мои правки');
  list.value = task('b').path;
  list.onchange();
  assert.equal(fields.draft.value, 'Завтра');
  list.value = task('a').path;
  list.onchange();
  assert.equal(fields.draft.value, 'Мои правки');
  assert.equal(tabs.length, 2);
});

test('a new top row is eligible only after a baseline and with a current timestamp', () => {
  const { c } = setup();
  const first = { path: '/old', preview: 'Вопрос', pending: true, unread: true, url: 'old', time: '10:00' };
  const state = { seen: new Map(), done: new Map() };
  c.Date = class extends Date {
    getHours() { return 10; }
    getMinutes() { return 0; }
  };
  assert.equal(c.inboxChanges([first], state)[0].fresh, false);
  state.minute = '9:59';
  const next = { ...first, path: '/new', url: 'new' };
  assert.equal(c.inboxChanges([next, first], state)[0].fresh, true);
  const old = { ...next, path: '/backlog', time: '9:42' };
  assert.equal(c.inboxChanges([old, next, first], state)[0].fresh, false);
});

test('a clickable row without URL is opened once and is draft-only', () => {
  const { c } = setup();
  const buyer = row('a', 'Анна', 'Вопрос', { dot: true });
  buyer.matches = () => false;
  let clicks = 0;
  buyer.click = () => clicks++;
  c.document.querySelectorAll = s => s.includes('a[href') ? [buyer] : [];
  const [task] = c.scanInbox();
  assert.equal(task.url, '');
  assert.equal(c.scanInbox(task.path), true);
  assert.equal(clicks, 1);
  const state = { seen: new Map([[task.path, { preview: 'Первый вопрос' }]]), done: new Map() };
  assert.equal(c.inboxChanges([task], state)[0].fresh, false);
});
