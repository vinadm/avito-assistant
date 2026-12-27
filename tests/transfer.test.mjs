import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../extension/transfer.js', import.meta.url), 'utf8');
function fixture(duplicate = false) {
  const clicks = [];
  let open = false;
  class Field {
    tagName = 'TEXTAREA';
    isConnected = true;
    get value() { return this.text || ''; }
    set value(v) { this.text = v; }
    getClientRects() { return [1]; }
    getAttribute() { return null; }
    closest() { return null; }
    focus() {}
    dispatchEvent() {}
  }
  const q = Object.assign(new Field(), { placeholder: 'Вопрос' });
  const a = Object.assign(new Field(), { placeholder: 'Ответ' });
  const button = innerText => Object.assign(new Field(), { innerText, click() {
    clicks.push(innerText);
    open = true;
  } });
  const document = {
    getElementById() {}, querySelector() {},
    querySelectorAll(selector) {
      if (selector.startsWith('button')) return [button('Добавить автоответ'), button('Сохранить')];
      if (selector.startsWith('h2') && duplicate) return [button('Есть доставка?')];
      if (selector.startsWith('textarea') && open) return [q, a];
      return [];
    }
  };
  document.body = document;
  const location = new URL('https://www.avito.ru/profile/chatbot-settings/replies?source=automation-settings');
  const ctx = vm.createContext({ location, document, Event, HTMLTextAreaElement: Field,
    ui: () => ({}), getComputedStyle: () => ({}), setTimeout: fn => fn() });
  vm.runInContext(source, ctx);
  return { clicks, q, a, location, ctx, document, run: () => ctx.fillAvitoForm(['Есть доставка?'], 'Да.') };
}

test('scan matches displayed questions without clicking and skips an unsaved editor', async () => {
  const f = fixture();
  const scan = () => f.ctx.fillAvitoForm(['Здравствуйте, есть доставка?'], '', true);
  f.document.body.innerText = 'Есть доставка?\nДа.';
  assert.deepEqual([...await scan()], ['есть доставка']);
  assert.deepEqual(f.clicks, []);
  f.document.body.innerText = '';
  assert.deepEqual([...await scan()], []);
  await f.run();
  assert.equal(await scan(), null);
});

test('account changes restore hidden templates without deleting local rules', () => {
  const { ctx } = fixture();
  const option = { value: '0', selected: true };
  const fields = { rules: { options: [option], onchange() {} }, triggers: { value: 'Доставка' },
    reply: { value: 'Да' }, manualRule: { checked: false }, transferCount: {} };
  Object.assign(ctx, { ui: id => fields[id], normalized: s => s.toLowerCase(),
    rules: [{ questions: ['Доставка'], answer: 'Да' }], refreshCandidates() {} });
  ctx.filterTransferred(['доставка']);
  assert.equal(option.hidden, true);
  assert.equal(fields.rules.value, '');
  ctx.filterTransferred([]);
  assert.equal(option.hidden, false);
  assert.equal(ctx.rules.length, 1);
});

test('opens the Avito editor once and fills both fields without saving', async () => {
  const f = fixture();
  assert.match(await f.run(), /заполнены/);
  assert.deepEqual(f.clicks, ['Добавить автоответ']);
  assert.equal(f.q.value, 'Есть доставка?');
  assert.equal(f.a.value, 'Да.');
});

test('preserves existing draft before writing either field', async () => {
  const f = fixture();
  f.a.value = 'Мой текст';
  assert.match(await f.run(), /другой текст/);
  assert.equal(f.q.value, '');
  assert.equal(f.a.value, 'Мой текст');
});

test('does not open a duplicate or interact with the messenger', async () => {
  const f = fixture(true);
  assert.match(await f.run(), /уже виден/);
  f.location.pathname = '/profile/messenger';
  assert.match(await f.run(), /настройки/);
  assert.deepEqual(f.clicks, []);
});
