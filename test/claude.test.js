const test = require('node:test');
const assert = require('node:assert');
const { toResult, buildPrompt } = require('../claude.js');
const { parseTC } = require('../analyzer.js');

const tcs = parseTC('ID,제목,기대결과,결과\nT-1,알림,9시간 뒤 발송,Pass\nT-2,잠금,5회 실패 시 잠금,Fail\nT-3,쿠폰,쿠폰 노출,Fail');
const issue = (o) => ({ kind: 'tc_mismatch', subject: '알림', content: 'c', reason: 'r', minutes_quote: '3시간 뒤 발송', topic_nos: [1], tc_ids: ['T-1'], ...o });
const raw = {
  title: '회의', date: '',
  topics: [{ no: 1, title: 'ㄴ 알림', expected: ['- 3시간 뒤 발송'], current: [], check: [], has_defect: false, tc_ids: ['T-3', '없는TC'] }],
  actions: [{ owner: '', owner_guessed: false, is_qa: true, task: '확인', details: [], topic_nos: [1, 77] }],
  issues: [issue(), issue({ tc_ids: ['없는TC'] }), issue({ kind: 'undecided', minutes_quote: '지어낸 문장', tc_ids: [] })],
};

test('없는 TC와 항목을 가리키는 결과는 버린다', () => {
  const r = toResult(raw, '1. 알림\nㄴ 3시간 뒤 발송', tcs);
  assert.equal(r.issues.length, 2);
  assert.deepEqual(r.cards[0].tcs.map((c) => c.id), ['T-3', 'T-1']);
  assert.deepEqual(r.actions[0].topics, [1]);
  assert.deepEqual(r.issues.map((i) => i.unverified), [false, true]);
});

test('건수와 배지는 자료로 계산하고 기호는 뺀다', () => {
  const r = toResult(raw, '1. 알림\nㄴ 3시간 뒤 발송', tcs);
  assert.deepEqual(r.cards[0].badges, ['결함', '불일치']);
  assert.equal(r.cards[0].title, '알림');
  assert.deepEqual(r.cards[0].expected, ['3시간 뒤 발송']);
  assert.deepEqual(r.cards[1].tcs.map((c) => c.id), ['T-2']); // 회의록에 없는 Fail TC
  assert.deepEqual(r.summary, { mismatch: 1, qa: 1, defects: 2 });
});

test('TC가 없으면 대시보드가 없다', () => {
  const r = toResult({ ...raw, issues: [issue()] }, '3시간 뒤 발송', null);
  assert.equal(r.summary, null);
  assert.equal(r.issues.length, 0);
  assert.match(buildPrompt('회의', null), /TC는 제공되지 않았다/);
});

test('QnA 인용은 표시가 달라도 원문으로 인정하고, 불일치 카드에는 TC 확인을 넣는다', () => {
  const r = toResult({ ...raw, issues: [issue({ minutes_quote: '검색에서 제외? / 제외' })] }, 'ㄴQ1. 검색에서 제외?\nㄴ A1. 제외', tcs);
  assert.equal(r.issues[0].unverified, false);
  assert.deepEqual(r.cards[0].check, ['T-1 기대결과 수정 여부 확인 (r)']);
});

test('회의록에 기대결과가 없으면 TC의 기대결과를 출처와 함께 쓴다', () => {
  const r = toResult({ ...raw, issues: [], topics: [{ ...raw.topics[0], expected: [] }] }, 'x', tcs);
  assert.deepEqual(r.cards[0].expected, ['쿠폰 노출 (T-3)']);
});
