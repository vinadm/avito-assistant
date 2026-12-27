import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

async function setup() {
  const html = readFileSync('extension/panel.html', 'utf8');
  const fields = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([,id]) => [id, {
    value: '', replaceChildren() { this.options = []; this.value = ''; },
    add(o) { if (!this.options.length) this.value = o.value; this.options.push(o); }
  }]));
  const store = new Map();
  const c = {
    crypto: globalThis.crypto, TextEncoder, confirm: () => true,
    document: { getElementById: id => fields[id] },
    localStorage: {
      getItem: key => store.get(key), setItem: (key, value) => store.set(key, value),
      removeItem: key => store.delete(key)
    },
    Option: class { constructor(text, value) { Object.assign(this, { text, value }); } }
  };
  for (const script of ['auto','learning']) {
    vm.runInNewContext(readFileSync('extension/' + script + '.js', 'utf8'), c);
  }
  await Promise.resolve();
  return { c, fields, store };
}
const buyer = text => ({ author: 'Собеседник', text });
const seller = text => ({ author: 'Я', text });

test('one question per chat, ranked by distinct chats with multiple editable examples', async () => {
  const { c, fields, store } = await setup();
  const item = { path: '/private/chat1', turns: [buyer('Торг?'), seller('Нет'), buyer('Здравствуйте! Есть доставка?'), seller('Да')] };
  await c.observeQuestions(item);
  assert.equal(store.size, 0);
  fields.learn.checked = true;
  await c.observeQuestions(item);
  await c.observeQuestions(item, true);
  await c.observeQuestions({ path: '/private/chat2', turns: [buyer('есть доставка'), seller('Да, через Авито')] });
  assert.equal(fields.candidates.value, 'есть доставка');
  assert.match(fields.candidates.options[0].text, /Чатов: 2/);
  assert.equal(fields.examples.options.length, 2);
  assert.doesNotMatch(store.get('avitoSuggestionsV1'), /private/);
  assert.equal(store.has('avitoRules'), false);
  fields.answerEdit.value = 'Да, отправляю.';
  fields.approveRule.onclick();
  assert.equal(JSON.parse(store.get('avitoRules'))[0].answer, 'Да, отправляю.');
  assert.equal(fields.candidateCount.textContent, '1');
  fields.clearQuestions.onclick();
  assert.equal(fields.learn.checked, false);
  assert.equal(store.has('avitoSuggestionsV1'), false);
  assert.equal(JSON.parse(store.get('avitoRules')).length, 1);
});

test('skips contacts, unrelated turns and duplicate or ignored suggestions', async () => {
  const { c, fields } = await setup();
  const item = { path: '/chat', turns: [buyer('Телефон 8 900 000 00 00?'), buyer('Есть торг?'),
    buyer('Где смотреть?'), seller('Пишите @example'), seller('Непривязанный ответ')] };
  assert.equal(await c.observeQuestions(item, true), 2);
  assert.equal(fields.answerEdit.value, '');
  fields.ignoreQuestion.onclick();
  await c.observeQuestions(item, true);
  assert.equal(fields.candidateCount.textContent, '1');
  assert.equal(fields.answerEdit.value, '');
  assert.equal(fields.questionsEdit.value, 'Где смотреть?');
});
