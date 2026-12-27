import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function panel() {
  const draft = Object.assign(new EventTarget(), {
    value: 'Добрый день', focus() {},
    setRangeText(text, a, b) { this.value = this.value.slice(0, a) + text + this.value.slice(b); }
  });
  const fields = { draft, dictate: { setAttribute() {} }, voiceInfo: {} };
  class Recognition {
    start() { fields.rec = this; }
    stop() { this.onend(); }
    abort() {}
  }
  const ctx = { Event, setTimeout, clearTimeout, ui: id => fields[id], buttons() {},
    busy: false, session: { mode: 'draft' }, current: {},
    window: { SpeechRecognition: Recognition, addEventListener() {} } };
  vm.runInNewContext(readFileSync('extension/voice.js', 'utf8'), ctx);
  return { fields, ctx, draft, click: () => fields.dictate.onclick(),
    speak: () => fields.rec.onresult({ results: [
      { isFinal: true, 0: { transcript: 'завтра' } },
      { isFinal: false, 0: { transcript: 'лишнее' } }
    ] }) };
}

test('dictation appends only final words and updates the inbox draft once', () => {
  const p = panel();
  let edits = 0;
  p.draft.addEventListener('input', () => edits++);
  p.click();
  p.speak();
  assert.equal(p.fields.rec.lang, 'ru-RU');
  assert.equal(edits, 0);
  p.click();
  assert.equal(p.draft.value, 'Добрый день завтра');
  assert.equal(edits, 1);
});

test('dictation replaces only selected words', () => {
  const p = panel();
  Object.assign(p.draft, { value: 'Приходите сегодня.', selectionStart: 10, selectionEnd: 17 });
  p.click();
  p.speak();
  p.click();
  assert.equal(p.draft.value, 'Приходите завтра.');
});

test('changing buyer or denying microphone discards late results', () => {
  for (const change of [p => { p.ctx.current = {}; }, p => p.fields.rec.onerror({ error: 'not-allowed' })]) {
    const p = panel();
    p.click();
    change(p);
    p.speak();
    p.fields.rec.onend();
    assert.equal(p.draft.value, 'Добрый день');
  }
});

test('automatic delivery mode never starts dictation', () => {
  const p = panel();
  p.ctx.session.mode = 'all';
  p.click();
  assert.equal(p.fields.rec, undefined);
});
