// Suggestions never participate in matching until the user calls saveRules.
const historyKey = 'avitoSuggestionsV1';
const learningNote = message => { ui('learningStatus').textContent = message; };
let generation = 0;
const observed = new Map();
let entries = JSON.parse(localStorage.getItem(historyKey) || '[]');
let dirty = false;

function eligibleText(text, max) {
  return Boolean(text && text.length <= max &&
    !/https?:|www\.|@|(?:\d[\s()+-]*){7}|\b\w+\.ru\b|(?:код подтверждения|пароль|адрес доставки|пункт выдачи|номер заказа)/i.test(text));
}

function extractQuestions(turns) {
  const found = [];
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (turn.author !== 'Собеседник' || !eligibleText(turn.text, 240)) continue;
    const key = normalized(turn.text);
    if (key.length < 3 || /^(у вас новый заказ|сообщение удалено|объявление |заказ оформлен)/.test(key)) continue;
    if (!turn.text.includes('?') &&
        !/^(есть|когда|где|сколько|какой|какая|какие|можно|почем|доставка|торг|в наличии|актуально|продаете|отправите|работает)( |$)/.test(key)) continue;
    const next = turns[i + 1];
    const answer = next?.author === 'Я' && eligibleText(next.text, 500) ? next.text.trim() : '';
    found.push({ key, question: turn.text.trim(), answer });
  }
  return found;
}

function mergeQuestions(list, found, chatId, existing) {
  let changed = false;
  for (const { key, question, answer } of found) {
    if (existing.some(rule => rule.questions.some(q => normalized(q) === key))) continue;
    let entry = list.find(e => e.key === key);
    if (entry?.ignored) continue;
    if (!entry) {
      if (list.length >= 500) continue;
      entry = { key, question, chats: [], answers: [] };
      list.push(entry);
      changed = true;
    }
    if (!entry.chats.includes(chatId) && entry.chats.length < 100) {
      entry.chats.push(chatId);
      changed = true;
    }
    if (answer && !entry.answers.includes(answer) && entry.answers.length < 5) {
      entry.answers.push(answer);
      changed = true;
    }
  }
  return changed;
}

async function observeQuestions(item, manual = false) {
  if (!item.turns?.length) return 0;
  const epoch = generation;
  const signature = JSON.stringify(item.turns);
  if (!manual && observed.get(item.path) === signature) return 0;
  try {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.path));
    const chatId = Array.from(new Uint8Array(hash).slice(0, 12), n => n.toString(16).padStart(2, '0')).join('');
    if (epoch !== generation || (!manual && !ui('learn').checked)) return 0;
    if (observed.size >= 30) observed.delete(observed.keys().next().value);
    observed.set(item.path, signature);
    const found = extractQuestions(item.turns);
    if (mergeQuestions(entries, found, chatId, rules)) {
      localStorage.setItem(historyKey, JSON.stringify(entries));
      refreshCandidates();
    }
    return found.length;
  } catch {
    learningNote('Не удалось сохранить вопросы. Проверьте свободное место в браузере.');
    return null;
  }
}

function editCandidate() {
  const entry = entries.find(e => e.key === ui('candidates').value);
  ui('questionsEdit').value = entry?.question || '';
  ui('answerEdit').value = entry?.answers[0] || '';
  const examples = ui('examples');
  examples.replaceChildren();
  for (const text of entry?.answers || []) examples.add(new Option(text.slice(0, 60), text));
  examples.hidden = !entry || entry.answers.length < 2;
  ui('ignoreQuestion').disabled = !entry;
  dirty = false;
}

function refreshCandidates() {
  const select = ui('candidates');
  const old = select.value;
  const visible = entries.filter(e => !e.ignored &&
    !globalThis.avitoQuestions?.has(e.key) &&
    !rules.some(rule => rule.questions.some(q => normalized(q) === e.key)))
    .sort((a, b) => b.chats.length - a.chats.length || b.answers.length - a.answers.length);
  ui('candidateCount').textContent = String(visible.length);
  select.replaceChildren();
  for (const entry of visible) {
    select.add(new Option('Чатов: ' + entry.chats.length + ' · ' + entry.question.slice(0, 70), entry.key));
  }
  select.add(new Option('Свой вопрос', ''));
  if ((ui('suggestions').open && visible.some(e => e.key === old)) || dirty) select.value = old;
  if (!dirty) editCandidate();
}

ui('learn').checked = localStorage.getItem('collectQuestions') === 'yes';
ui('learn').onchange = () => {
  localStorage.setItem('collectQuestions', ui('learn').checked ? 'yes' : 'no');
  if (!ui('learn').checked) observed.clear();
  ui('suggestions').open = true;
  learningNote(ui('learn').checked ? 'Сбор включён для диалогов, которые обрабатывает помощник.' : 'Автоматический сбор выключен.');
};
ui('candidates').onchange = editCandidate;
ui('questionsEdit').oninput = ui('answerEdit').oninput = () => { dirty = true; };
ui('examples').onchange = () => {
  ui('answerEdit').value = ui('examples').value;
  dirty = true;
};
ui('collectNow').onclick = async () => {
  try {
    await loaded;
    const item = await snapshot();
    if (!item) return learningNote('Откройте переписку с покупателем во вкладке Avito.');
    const count = await observeQuestions(item, true);
    if (count !== null) learningNote('Распознано вопросов: ' + count + '. Готовые и скрытые правила не дублируются.');
  } catch { learningNote('Проверьте доступ к Avito и откройте конкретный диалог.'); }
};
ui('fromDraft').onclick = () => {
  const question = current?.last;
  if (question?.author !== 'Собеседник' || !ui('draft').value.trim()) return learningNote('Нужны входящий вопрос и заполненный черновик.');
  ui('candidates').value = '';
  editCandidate();
  ui('questionsEdit').value = question.text;
  ui('answerEdit').value = ui('draft').value.trim();
  dirty = true;
  learningNote('Проверьте цены, контакты и обещания перед добавлением.');
};
ui('approveRule').onclick = () => {
  if (session) return;
  const questions = ui('questionsEdit').value.split('\n').map(s => s.trim()).filter(Boolean);
  const answer = ui('answerEdit').value.trim();
  try {
    validateRules([...rules, { questions, answer }]);
    dirty = false;
    saveRules([...rules, { questions, answer, manual: false }]);
    observed.clear();
    learningNote('Добавлено в «Мои автоответы». На сайте Avito настройки не менялись.');
  } catch (e) { learningNote(e.message); }
};
ui('ignoreQuestion').onclick = () => {
  const index = entries.findIndex(e => e.key === ui('candidates').value);
  if (index < 0) return;
  entries[index] = { key: entries[index].key, ignored: true };
  localStorage.setItem(historyKey, JSON.stringify(entries));
  dirty = false;
  refreshCandidates();
};
ui('clearQuestions').onclick = () => {
  if (!confirm('Удалить все предложения и отметки скрытых вопросов? Готовые шаблоны сохранятся.')) return;
  generation++;
  entries = [];
  dirty = false;
  observed.clear();
  ui('learn').checked = false;
  ui('learn').onchange();
  localStorage.removeItem(historyKey);
  refreshCandidates();
};
ui('exportRules').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(rules, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'avito-answers.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
loaded.then(refreshCandidates);
