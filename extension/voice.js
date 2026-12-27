// Only finalized speech can enter the original draft. Never invoke delivery.
let voiceSession = null;
const voiceButton = ui('dictate');
const voiceInfo = ui('voiceInfo');
const voiceDraft = ui('draft');

function cancelVoice(message = 'Диктовка отменена. Черновик изменился.') {
  const active = voiceSession;
  if (!active) return;
  voiceSession = null;
  buttons();
  clearTimeout(active.timer);
  voiceButton.textContent = '🎙 Надиктовать ответ';
  voiceButton.setAttribute('aria-pressed', 'false');
  voiceInfo.textContent = message;
  active.recognition.abort();
}

voiceButton.onclick = () => {
  if (voiceSession) {
    const active = voiceSession;
    if (active.stopping) return;
    active.stopping = true;
    voiceInfo.textContent = 'Завершаю распознавание…';
    active.timer = setTimeout(() => {
      if (voiceSession === active) cancelVoice('Распознавание не завершилось. Повторите диктовку.');
    }, 8000);
    active.recognition.stop();
    return;
  }
  if (!current || voiceDraft.disabled || busy || session?.mode !== 'draft') {
    voiceInfo.textContent = 'Включите «Только черновик», выберите диалог и дождитесь появления поля ответа.';
    return;
  }
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const fallback = 'Попробуйте диктовку Windows по инструкции ниже.';
  if (!Recognition) {
    voiceDraft.focus();
    voiceInfo.textContent = 'Браузер не поддерживает диктовку. ' + fallback;
    return;
  }
  const recognition = new Recognition();
  const original = voiceDraft.value;
  const selected = voiceDraft.selectionStart !== voiceDraft.selectionEnd;
  const start = selected ? voiceDraft.selectionStart : original.length;
  const end = selected ? voiceDraft.selectionEnd : original.length;
  const active = { recognition, item: current, session };
  voiceSession = active;
  buttons();
  recognition.lang = 'ru-RU';
  recognition.continuous = true;
  recognition.interimResults = true;
  voiceButton.setAttribute('aria-pressed', 'true');
  voiceButton.textContent = '■ Завершить диктовку';
  voiceInfo.textContent = 'Разрешите доступ к микрофону, если браузер попросит.';
  let finalText = '';
  recognition.onstart = () => {
    if (voiceSession === active) voiceInfo.textContent = 'Слушаю… Нажмите «Завершить диктовку», когда закончите.';
  };
  recognition.onresult = event => {
    if (voiceSession !== active) return;
    const results = Array.from(event.results);
    const join = parts => parts.map(r => r[0].transcript.trim()).join(' ').trim();
    finalText = join(results.filter(r => r.isFinal));
    voiceInfo.textContent = join(results);
  };
  recognition.onerror = event => {
    if (voiceSession !== active) return;
    const errors = {
      'not-allowed': 'Разрешите браузеру доступ к микрофону.',
      'audio-capture': 'Проверьте подключение микрофона.',
      'no-speech': 'Не слышно речи. Попробуйте ещё раз.',
      network: 'Сервис распознавания недоступен.'
    };
    cancelVoice((errors[event.error] || 'Не удалось распознать речь.') + ' ' + fallback);
  };
  recognition.onend = () => {
    if (voiceSession !== active) return;
    if (active.item !== current || active.session !== session || busy ||
        voiceDraft.disabled || voiceDraft.value !== original) return cancelVoice();
    if (!finalText) return cancelVoice('Речь не распознана. Попробуйте ещё раз.');
    cancelVoice('Текст в черновике. Проверьте его перед отправкой.');
    const space = !selected && /\S$/.test(original) ? ' ' : '';
    voiceDraft.setRangeText(space + finalText, start, end, 'end');
    voiceDraft.dispatchEvent(new Event('input', { bubbles: true }));
    voiceDraft.focus();
  };
  try { recognition.start(); }
  catch { cancelVoice('Не удалось включить микрофон. ' + fallback); }
};
voiceDraft.addEventListener('input', () => cancelVoice());
window.addEventListener('pagehide', () => cancelVoice());
