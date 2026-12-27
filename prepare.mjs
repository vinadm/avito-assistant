// One-shot handoff to an opted-in side panel. Never accepts or returns chat text.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function bridge(done) {
  let owner;
  const ticket = randomUUID();
  return createServer((req, res) => {
    const origin = req.headers.origin;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Connection', 'close');
    if (req.method !== 'POST' || !/^chrome-extension:\/\/[a-p]{32}$/.test(origin) ||
        req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0)) {
      return res.writeHead(403).end();
    }
    if (req.url === '/prepare' && !owner) {
      owner = origin;
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ticket }));
    }
    for (const status of ['ready', 'changed', 'unavailable']) {
      if (origin === owner && req.url === '/' + ticket + '/' + status) {
        res.writeHead(204).end();
        owner = 'done';
        done(status);
        return;
      }
    }
    res.writeHead(404).end();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = bridge(finish);
  const timer = setTimeout(() => finish('timeout'), 155000);
  function finish(status) {
    clearTimeout(timer);
    server.close();
    console.log({
      ready: 'Черновик готов в панели Chrome. Покупателю ничего не отправлено.',
      changed: 'Диалог изменился. Проверьте панель.',
      unavailable: 'Черновик недоступен. Проверьте ChatGPT и панель.',
      timeout: 'Нет подтверждения от панели. Проверьте режим команд Codex и выбранный диалог.',
      failed: 'Не удалось открыть локальный порт 38762.'
    }[status]);
    process.exitCode = status === 'ready' ? 0 : 1;
  }
  server.on('error', () => finish('failed'));
  server.listen(38762, '127.0.0.1');
}
