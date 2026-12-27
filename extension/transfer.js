// Runs only when the user requests one specific draft. Never press Save or toggle a rule.
async function fillAvitoForm(questions, answer, scan = false) {
  const allowed = () => /^https:\/\/(www\.)?avito\.ru$/.test(location.origin) &&
    /^\/profile\/chatbot-settings\/replies\/?$/.test(location.pathname);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => el.getClientRects().length && !el.disabled && !el.readOnly &&
    el.getAttribute('aria-disabled') !== 'true' && getComputedStyle(el).visibility !== 'hidden';
  const label = el => (el.innerText || el.getAttribute('aria-label') || '').trim();
  const norm = s => s.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^(здравствуйте|добрый день|доброе утро|добрый вечер|привет) /, '');
  const controls = 'textarea, input[type="text"], input:not([type]), [contenteditable="true"]';
  const value = el => (el.value ?? el.innerText ?? '').trim();
  const buttons = 'button, [role="button"], a, span, div';
  function button(root, pattern) {
    const matches = [...root.querySelectorAll(buttons)].filter(el => visible(el) && pattern.test(label(el)))
      .map(el => el.closest('button, [role="button"], a') || el);
    const unique = [...new Set(matches)].filter(el => !matches.some(child => child !== el && el.contains(child)));
    if (unique.length !== 1) return null;
    const el = unique[0];
    if (!visible(el) || el.closest('[role="switch"], label, [role="checkbox"]') ||
        (el.form && el.type === 'submit') || (el.href && new URL(el.href).origin !== location.origin)) return null;
    return el;
  }
  function inspect() {
    const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"]')].filter(visible);
    const root = dialogs.at(-1) || document.querySelector('main') || document.body;
    const fields = [...root.querySelectorAll(controls)].filter(visible);
    const q = [], a = [];
    for (const field of fields) {
      const byId = (field.getAttribute('aria-labelledby') || '').split(' ').map(id => document.getElementById(id)?.innerText);
      let names = [field.placeholder, field.getAttribute('aria-label'), field.getAttribute('data-marker'),
        field.name, ...byId, ...Array.from(field.labels || [], label), field.closest('label')?.innerText,
        field.previousElementSibling?.innerText]
        .filter(s => s && s.length < 180).join(' ');
      const heading = field.parentElement?.previousElementSibling;
      if (!/вопрос|фраз|сообщени|ответ|question|trigger|reply|answer|response/i.test(names) &&
          heading && !heading.querySelector(controls) && heading.innerText?.length < 100) names += ' ' + heading.innerText;
      if (/поиск|search|название (правила|автоответа)/i.test(names)) continue;
      const question = /вопрос|фраз|сообщени[ея] (покупателя|клиента|собеседника)|покупатель напишет|question|trigger/i.test(names);
      const reply = /ответ|ответите|ваше сообщение|reply|answer|response/i.test(names);
      if (question && !reply) q.push(field);
      if (reply && !question) a.push(field);
    }
    return { root, q, a, modal: dialogs.length > 0 };
  }
  async function put(field, text) {
    if (!allowed() || !field?.isConnected || !visible(field)) return false;
    if (value(field)) return value(field) === text;
    if (field.maxLength >= 0 && text.length > field.maxLength) return false;
    field.focus();
    if (field.isContentEditable) {
      document.execCommand('insertText', false, text);
    } else {
      const proto = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await delay(120);
    return value(field) === text;
  }
  function listed() {
    const lines = (document.body.innerText || '').split(/\r?\n/);
    for (const el of document.querySelectorAll('h2, h3, h4, strong, span, div, p')) {
      if (!el.childElementCount && visible(el)) lines.push(label(el));
    }
    const keys = new Set(lines.map(s => norm(s.trim().replace(/…?\s*и ещё \d+$/i, ''))));
    return questions.filter(q => keys.has(norm(q))).map(norm);
  }
  if (scan) {
    if (!allowed()) return [];
    const form = inspect();
    if (form.modal || form.a.length || form.q.length ||
        !button(document.body, /^\+?\s*Добавить автоответ$/i)) return null;
    return listed();
  }
  let clicked = false;
  for (let i = 0; i < 32; i++) {
    if (!allowed()) return 'Откройте настройки автоответов Avito в нужном аккаунте.';
    const form = inspect();
    if (form.q.length && form.a.length === 1) {
      if (form.q.some((field, j) => value(field) && value(field) !== questions[j]) ||
          (value(form.a[0]) && value(form.a[0]) !== answer)) {
        return 'В форме уже есть другой текст. Он сохранён без изменений.';
      }
      for (let j = 0; j < questions.length; j++) {
        let field = inspect().q[j];
        if (!field && j > 0) {
          const add = button(inspect().root, /^\+?\s*(?:добавить|ещ[её]) (?:ещ[её] )?(?:вопрос|фразу|вариант вопроса)$/i);
          if (add) {
            add.click();
            for (let n = 0; n < 10 && !field; n++) {
              await delay(150);
              field = inspect().q[j];
            }
          }
        }
        if (!field || !await put(field, questions[j])) return 'Проверьте форму. Перенесено вопросов: ' + j + ' из ' + questions.length + '. Ответ не сохранён.';
      }
      const current = inspect();
      if (current.a.length !== 1 || !await put(current.a[0], answer)) return 'Проверьте поле ответа и ограничение длины. Правило не сохранено.';
      const final = inspect();
      if (!allowed() || final.a.length !== 1 || value(final.a[0]) !== answer ||
          questions.some((q, j) => !final.q[j] || value(final.q[j]) !== q)) return 'Проверьте поля вручную. Не удалось подтвердить заполнение.';
      return 'Вопрос и ответ заполнены. Проверьте аккаунт и условия, затем нажмите «Сохранить» на сайте Avito.';
    }
    if (!clicked && !form.modal && !form.q.length && !form.a.length) {
      const add = button(document.body, /^\+?\s*Добавить автоответ$/i);
      if (add) {
        if (listed().length) return 'Такой вопрос уже виден в Avito. Проверьте существующее правило, в том числе выключенное.';
        add.click();
        clicked = true;
      }
    }
    await delay(250);
  }
  return 'Не удалось распознать оба поля. Откройте форму «Добавить автоответ» и повторите. Если не получится, пришлите снимок формы.';
}

async function transferRule(suggestion) {
  const status = ui(suggestion ? 'suggestionTransfer' : 'ruleTransfer');
  const questions = ui(suggestion ? 'questionsEdit' : 'triggers').value.split('\n').map(s => s.trim()).filter(Boolean);
  const answer = ui(suggestion ? 'answerEdit' : 'reply').value.trim();
  if (!suggestion && ui('manualRule').checked) {
    status.textContent = 'Для ручного шаблона выберите другой тип правила на сайте Avito.';
    return;
  }
  try { validateRules([{ questions, answer }]); }
  catch (e) { status.textContent = e.message; return; }
  const url = 'https://www.avito.ru/profile/chatbot-settings/replies?source=automation-settings';
  ui('fillSuggestion').disabled = ui('fillRule').disabled = true;
  status.textContent = 'Открываю форму Avito…';
  try {
    if (!await chrome.permissions.request({ origins: ['https://www.avito.ru/*', 'https://avito.ru/*'] })) {
      status.textContent = 'Для заполнения формы разрешите расширению доступ к Avito.';
      return;
    }
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const settings = tabs.filter(t => /^https:\/\/(www\.)?avito\.ru\/profile\/chatbot-settings\/replies\/?([?#]|$)/.test(t.url || ''));
    let tab = settings.find(t => t.active) || settings[0];
    if (!tab) tab = await chrome.tabs.create({ url, active: true });
    else if (!tab.active) await chrome.tabs.update(tab.id, { active: true });
    for (let i = 0; i < 40; i++) {
      const state = await chrome.tabs.get(tab.id);
      if (state.status === 'complete' && !state.pendingUrl && state.url?.startsWith('https://')) {
        status.textContent = await inject(tab.id, fillAvitoForm, questions, answer);
        return;
      }
      await sleep(350);
    }
    status.textContent = 'Проверьте вход в Avito и доступ расширения к сайту.';
  } catch {
    status.textContent = 'Не удалось заполнить форму. Проверьте доступ к Avito и повторите.';
  } finally {
    ui('fillSuggestion').disabled = ui('fillRule').disabled = false;
  }
}
ui('fillSuggestion').onclick = () => transferRule(true);
ui('fillRule').onclick = () => transferRule(false);

function filterTransferred(keys) {
  const next = new Set(keys);
  const old = globalThis.avitoQuestions;
  if (old?.size === next.size && keys.every(k => old.has(k))) return;
  globalThis.avitoQuestions = next;
  const select = ui('rules');
  for (const option of select.options) {
    const rule = rules[option.value];
    if (!rule) continue;
    option.hidden = rule.questions.some(q => next.has(normalized(q)));
    if (option.hidden && option.selected && ui('triggers').value === rule.questions.join('\n') &&
        ui('reply').value === rule.answer && ui('manualRule').checked === Boolean(rule.manual)) {
      select.value = '';
      select.onchange();
    }
  }
  refreshCandidates();
  ui('transferCount').textContent = next.size ?
    'Скрыто совпадений с открытым списком Avito: ' + next.size + '. Шаблоны остались в расширении.' : '';
}

// Keep the filter local to the visible settings page. A form alone is not a saved rule.
let scanningReplies = false;
let settingsTab;
async function syncTransferred() {
  if (scanningReplies) return;
  scanningReplies = true;
  try {
    const [tab] = await chrome.tabs.query({ currentWindow: true, active: true });
    if (!/^https:\/\/(www\.)?avito\.ru\/profile\/chatbot-settings\/replies\/?([?#]|$)/.test(tab?.url || '')) {
      settingsTab = undefined;
      if (globalThis.avitoQuestions?.size) filterTransferred([]);
      return;
    }
    if (settingsTab !== tab.id) filterTransferred([]);
    settingsTab = tab.id;
    const questions = [...rules.flatMap(r => r.questions), ...entries.filter(e => !e.ignored && e.question).map(e => e.question)];
    const keys = await inject(tab.id, fillAvitoForm, questions, '', true);
    if (Array.isArray(keys)) filterTransferred(keys);
  } catch {
    if (globalThis.avitoQuestions?.size) filterTransferred([]);
  } finally {
    scanningReplies = false;
  }
}
if (typeof chrome !== 'undefined' && chrome.tabs) {
  syncTransferred();
  setInterval(syncTransferred, 2500);
}
