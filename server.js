/* TraceNote 로컬 서버. 이 컴퓨터에서만 접속할 수 있다. 실행: node server.js */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const claude = require('./claude.js');

const PORT = +process.env.PORT || 4173;
const MAX_BODY = 20 * 1024 * 1024;
const FILES = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/styles.css': ['styles.css', 'text/css'],
  '/view.js': ['view.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'], '/analyzer.js': ['analyzer.js', 'text/javascript'],
};

const server = http.createServer(async (req, res) => {
  const json = (code, body) => { if (!res.destroyed) res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body)); };
  // 다른 웹사이트가 이 서버로 요청을 보내 구독 한도를 쓰지 못하게 막는다.
  const hosts = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
  const origin = req.headers.origin;
  if (!hosts.includes(req.headers.host) || (origin && !hosts.some((h) => origin === `http://${h}`))) return json(403, { message: '허용되지 않은 접근입니다.' });

  const url = req.url.split('?')[0];
  if (req.method === 'GET' && url === '/api/status') return json(200, await claude.status());
  if (req.method === 'POST' && url === '/api/analyze') {
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(415, { message: '잘못된 요청입니다.' });
    const stop = new AbortController();
    res.on('close', () => { if (!res.writableEnded) stop.abort(); }); // 화면에서 취소하면 claude도 멈춘다
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        if ((size += c.length) > MAX_BODY) return json(413, { message: '파일이 너무 큽니다. TC를 나눠서 넣어 주세요.' });
        chunks.push(c);
      }
      const { minutes, tc } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof minutes !== 'string' || !minutes.trim()) return json(400, { message: '회의록을 입력해 주세요.' });
      json(200, await claude.analyze(minutes, typeof tc === 'string' ? tc : '', { signal: stop.signal }));
    } catch (e) {
      if (!stop.signal.aborted) json(500, { code: e.code || 'failed', message: e.message });
    }
    return;
  }
  const file = req.method === 'GET' && FILES[url];
  if (!file) return json(404, { message: '없는 주소입니다.' });
  fs.readFile(path.join(__dirname, file[0]), (err, data) => (err ? json(500, { message: err.message })
    : res.writeHead(200, { 'content-type': `${file[1]}; charset=utf-8`, 'cache-control': 'no-store' }).end(data)));
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `이미 실행 중입니다. http://localhost:${PORT} 을 열어 주세요.` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`TraceNote: http://localhost:${PORT}  (종료: Ctrl+C)`);
  if (process.argv.includes('--open')) execFile('open', [`http://localhost:${PORT}`]);
});
