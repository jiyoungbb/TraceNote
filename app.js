(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const { h, render } = TraceView;
  let tc = null; // { name, text }

  /* ── 입력 ── */

  // 엑셀에서 저장한 한글 CSV는 UTF-8이 아니라 CP949인 경우가 많다.
  async function readFile(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
    if (buf[0] === 0x50 && buf[1] === 0x4b) throw new Error(`${file.name}은 엑셀 또는 문서 파일입니다. TC는 csv, 회의록은 txt로 저장해서 넣어 주세요.`);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch { return new TextDecoder('euc-kr').decode(buf); }
  }

  function setTC(next) {
    tc = next;
    $('tc-name').textContent = next ? next.name : 'csv 파일을 끌어다 놓으세요';
    $('tc-info').textContent = next ? `TC ${next.count}건을 읽었습니다.` : 'TC가 없으면 회의록만 정리하고 대시보드는 표시하지 않습니다.';
    $('tc-clear').hidden = !next;
    $('tc-file').value = '';
  }

  async function load(kind, file) {
    if (!file) return;
    $('error').textContent = '';
    try {
      const text = await readFile(file);
      if (kind === 'tc') setTC({ name: file.name, text, count: TraceAnalyzer.parseTC(text).length });
      else { $('minutes').value = text; $('minutes-info').textContent = `${file.name}을 불러왔습니다.`; }
    } catch (e) { $('error').textContent = e.message; }
  }

  $('minutes-file').addEventListener('change', (e) => { load('minutes', e.target.files[0]); e.target.value = ''; });
  $('tc-file').addEventListener('change', (e) => load('tc', e.target.files[0]));
  $('tc-clear').addEventListener('click', () => setTC(null));
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => e.preventDefault());
  document.querySelectorAll('[data-drop]').forEach((zone) => {
    zone.addEventListener('dragover', () => zone.classList.add('over'));
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => {
      zone.classList.remove('over');
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      // 칸을 잘못 골라 놓아도 csv는 TC로 처리한다.
      for (const f of e.dataTransfer.files) load(/\.csv$/i.test(f.name) ? 'tc' : zone.dataset.drop, f);
    });
  });

  $('input').addEventListener('submit', (e) => {
    e.preventDefault();
    $('error').textContent = '';
    if (!$('minutes').value.trim()) {
      $('error').textContent = '회의록을 입력해 주세요.';
      $('minutes').focus();
      return;
    }
    analyze();
  });
  $('edit').addEventListener('click', () => show('input'));
  $('save').addEventListener('click', save);
  $('cancel').addEventListener('click', () => running && running.abort());

  function show(view) {
    for (const id of ['input', 'progress', 'result']) $(id).hidden = id !== view;
    $('edit').hidden = $('save').hidden = view !== 'result';
    window.scrollTo(0, 0);
  }

  /* ── Claude Code 호출 ── */

  let running = null;
  let result = null;
  const OFFLINE = 'TraceNote 서버가 꺼져 있습니다. 폴더의 start.command를 두 번 눌러 켜고, 터미널 창을 닫지 않은 채로 다시 시도해 주세요.';

  async function analyze() {
    running = new AbortController();
    const start = Date.now();
    const tick = () => {
      const s = Math.floor((Date.now() - start) / 1000);
      $('elapsed').textContent = s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
    };
    tick();
    const timer = setInterval(tick, 1000);
    show('progress');
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: running.signal,
        body: JSON.stringify({ minutes: $('minutes').value, tc: tc ? tc.text : '' }),
      }).catch((e) => { throw e.name === 'AbortError' ? e : new Error(OFFLINE); });
      const body = await res.json();
      if (!res.ok) throw Object.assign(new Error(body.message), { code: body.code });
      render(body);
      result = body;
      show('result');
    } catch (e) {
      show('input');
      if (e.name === 'AbortError') return;
      $('error').textContent = e.message;
      if (e.code === 'login' || e.code === 'missing') checkClaude();
    } finally { clearInterval(timer); running = null; }
  }

  // 분석을 누르기 전에 로그인 문제를 먼저 알려준다.
  async function checkClaude() {
    let s = null;
    try { s = await (await fetch('/api/status')).json(); } catch { /* 서버가 꺼져 있음 */ }
    const n = $('notice');
    const message = location.protocol === 'file:'
      ? ['이 파일을 직접 열면 분석할 수 없습니다. start.command를 실행한 뒤 ', h('a', { href: 'http://localhost:4173' }, 'http://localhost:4173'), ' 에서 사용해 주세요.']
      : !s ? [OFFLINE]
      : !s.installed ? ['Claude Code가 설치되어 있지 않습니다. 설치한 뒤 다시 열어 주세요.']
      : !s.loggedIn ? ['Claude Code 로그인이 필요합니다. 터미널에서 ', h('code', {}, 'claude auth login'), ' 을 실행해 구독 계정으로 로그인해 주세요.']
      : !s.subscription ? ['구독 정보를 확인하지 못했습니다. API 결제 계정이면 분석할 때마다 요금이 나올 수 있습니다.'] : null;
    n.hidden = !message;
    if (message) n.replaceChildren(...message);
  }
  checkClaude();
  window.addEventListener('focus', () => { if (!$('notice').hidden) checkClaude(); }); // 로그인하고 돌아오면 안내를 지운다

  /* ── 결과를 파일 하나로 저장 ── */

  // 화면 코드, 스타일, 결과 데이터를 모두 넣어 서버와 인터넷 없이 열리는 HTML을 만든다.
  async function save() {
    try {
      const [css, js] = await Promise.all(['styles.css', 'view.js'].map(async (f) => {
        const res = await fetch(f);
        if (!res.ok) throw new Error();
        return res.text();
      }));
      const day = new Date().toLocaleDateString('sv-SE');
      const title = result.title || '회의록 정리';
      const text = (v) => v.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
      const data = JSON.stringify(result).replace(/</g, '\\u003c'); // 회의록에 </script>가 있어도 안전하게
      const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>${text(title)} - TraceNote</title>
<link rel="icon" href="data:,">
<style>${css}</style>
</head>
<body>
<header class="top"><h1>${text(title)}</h1><p>TraceNote 분석 결과 · ${day} 저장</p></header>
<main id="result"></main>
<dialog id="source" aria-labelledby="source-title"></dialog>
<script>${js}</script>
<script>TraceView.render(${data});</script>
</body>
</html>`;
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
      h('a', { href: url, download: `TraceNote_${title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60)}_${day}.html` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      alert('저장하지 못했습니다. TraceNote 서버가 켜져 있는지 확인해 주세요. 이 화면은 닫지 말고 서버를 켠 뒤 다시 누르면 됩니다.');
    }
  }
})();
