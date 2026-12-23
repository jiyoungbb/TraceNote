/* 결과 화면. 사이트와 저장된 결과 파일이 함께 쓴다(저장할 때 이 파일이 통째로 들어간다). */
window.TraceView = (function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  // 회의록·TC 내용은 항상 텍스트 노드로만 넣는다(HTML로 해석하지 않음).
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el) el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return el;
  }

  /* ── 항목으로 이동 ── */

  function jump(no, tcId) {
    clearLit();
    const card = $(`topic-${no}`);
    card.classList.add('lit');
    if (tcId) card.querySelectorAll('[data-tc]').forEach((b) => b.classList.toggle('lit', b.dataset.tc === tcId));
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'center' });
  }
  const clearLit = () => document.querySelectorAll('.lit').forEach((el) => el.classList.remove('lit'));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('source').open) clearLit(); });

  const topicLink = (no, text, tcId) => h('a', {
    href: `#topic-${no}`,
    onclick: (e) => {
      if (e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      try { history.pushState(null, '', `#topic-${no}`); } catch { /* 미리보기 창 등 주소를 못 바꾸는 곳 */ } // 뒤로 가기로 표의 원래 위치에 돌아온다
      jump(no, tcId);
    },
  }, text);

  /* ── 결과 ── */

  function render(r) {
    const cardOf = new Map(r.cards.map((c) => [c.no, c]));
    const refs = (nos) => nos.map((n) => topicLink(n, `#${n} ${cardOf.get(n).title}`));
    const block = (id, title, note, ...body) => h('section', { id, className: 'block' },
      h('div', { className: 'block-head' }, h('h2', {}, title), h('p', {}, note)), ...body);
    const table = (cls, heads, rows, empty) => rows.length
      ? h('table', { className: cls }, h('thead', {}, h('tr', {}, heads.map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows))
      : h('p', { className: 'empty' }, empty);

    const actions = block('actions', '요청 필요 항목', '(추정)은 회의록에 담당자가 없어 할 일 내용으로 짐작한 담당자입니다',
      table('actions', ['요청 담당자', '할 일', '관련 논의'], r.actions.map((a) => h('tr', {},
        h('td', {}, a.who, a.guess && h('small', { className: 'tag' }, '(추정)'), a.qa && !/QA/i.test(a.who) && h('small', { className: 'tag' }, 'QA')),
        h('td', {}, a.text, a.details.map((d) => h('small', {}, d))),
        h('td', { className: 'refs' }, refs(a.topics)))), '회의록에서 요청이 필요한 항목을 찾지 못했습니다.'));

    const issues = block('issues', '불일치 · 미정', r.hasTC ? '회의록과 TC, 회의록 안에서 어긋나거나 정해지지 않은 내용' : '회의록 안에서 어긋나거나 정해지지 않은 내용',
      table('issues', ['주제', '어긋나는 내용', '근거'], r.issues.map((i) => h('tr', {},
        h('td', {}, i.topic, h('small', { className: 'tag' }, i.source === 'tc' ? 'TC와 불일치' : i.kind)),
        h('td', {}, i.lines.map((l) => h('p', {}, l.text, l.why && h('small', {}, l.why))), i.unverified && h('small', {}, '회의록에서 같은 문장을 찾지 못했습니다. 원문을 확인해 주세요.')),
        h('td', { className: 'refs' }, refs(i.topics), i.tcs.length > 0 && h('div', { className: 'tcs' },
          i.tcs.flatMap((id, k) => [k ? ' · ' : '', topicLink(i.topics[0], id, id)]))))), '어긋나거나 미정인 내용을 찾지 못했습니다.'));

    const todos = block('todos', '항목별 검증 투두', `# = ${r.hasTC ? '회의록 항목 번호 · 회의록에 없는 Fail TC는 뒤 번호로 추가' : '회의록 항목 번호'}`,
      h('div', { className: 'cards' }, r.cards.map(card)));

    const tabs = h('nav', { className: 'tabs', 'aria-label': '결과 영역' },
      [['actions', `요청 필요 ${r.actions.length}`], ['issues', `불일치 · 미정 ${r.issues.length}`], ['todos', `항목별 검증 투두 ${r.cards.length}`]]
        .map(([id, t]) => h('a', { href: `#${id}` }, t)));

    $('result').replaceChildren(...[r.summary && hero(r), tabs, actions, issues, todos].filter(Boolean));
  }

  function hero(r) {
    const s = r.summary;
    const count = (n, text, hot) => h('li', {}, h('strong', { className: hot && n ? 'hot' : '' }, String(n)), h('span', {}, text));
    const brief = [
      ...r.issues.filter((i) => i.source === 'tc').map((i) => [i.topic, `${i.tcs.join(', ')}: ${i.lines[0].why}`]),
      ...r.cards.filter((c) => c.badges.includes('결함')).map((c) => [c.title, c.current[0]]),
    ].slice(0, 5);
    return h('section', { className: 'hero' },
      h('h2', {}, r.title || '회의록 · TC 대조 결과'),
      h('p', {}, [r.date && `회의 ${r.date}`, `회의록 항목 ${r.cards.filter((c) => !c.tcOnly).length}개와 TC ${r.tcCount}건을 대조했습니다`].filter(Boolean).join(' · ')),
      h('div', { className: 'hero-body' },
        h('ul', { className: 'counts' },
          count(s.mismatch, 'TC와 회의록이 불일치하는 항목', true),
          count(s.qa, 'QA가 처리해야 할 항목', true),
          count(s.defects, '회의록과 TC에서 확인된 결함')),
        brief.length > 0 && h('ul', { className: 'brief' }, brief.map(([a, b]) => h('li', {}, h('b', {}, a), h('span', {}, b))))));
  }

  function card(c) {
    const row = (name, lines, cls) => lines.length > 0 && h('div', { className: 'row' }, h('dt', {}, name), h('dd', { className: cls || '' }, lines.map((l) => h('p', {}, l))));
    const evidence = c.tcs.map((t) => h('button', { type: 'button', className: 'link', 'data-tc': t.id, onclick: () => openTC(t) }, t.id));
    return h('article', { className: 'card', id: `topic-${c.no}`, tabIndex: -1 },
      h('header', {},
        h('h3', {}, h('span', {}, `#${c.no}`), c.title),
        h('div', { className: 'badges' }, c.badges.map((b) => h('span', { className: `badge ${/결함|불일치/.test(b) ? 'alert' : b === '확인 필요' ? 'check' : ''}` }, b)))),
      h('dl', {}, row('기대결과', c.expected), row('현재', c.current, 'now'), row('확인 필요', c.check), row('논의 내용', c.notes)),
      evidence.length > 0 && h('footer', {}, '근거 ', evidence.flatMap((e, i) => (i ? [' · ', e] : [e]))));
  }

  function openTC(t) {
    const rows = [['분류', t.category], ['테스트 항목', t.title], ['사전조건', t.pre], ['절차', t.steps], ['기대결과', t.expected], ['결과', t.result], ['실제 결과', t.actual], ['비고', t.note]];
    openSource(t.id, h('dl', {}, rows.filter(([, v]) => v).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
  }

  function openSource(title, body) {
    const d = $('source');
    d.replaceChildren(
      h('div', { className: 'dialog-head' }, h('h2', { id: 'source-title' }, title), h('button', { type: 'button', className: 'ghost', onclick: () => d.close() }, '닫기')),
      h('div', { className: 'dialog-body' }, body));
    d.showModal();
  }
  $('source').addEventListener('click', (e) => { if (e.target === $('source')) $('source').close(); });

  return { h, render };
})();
