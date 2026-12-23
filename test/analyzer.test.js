const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { analyze, parseTC, compare } = require('../analyzer.js');
const sample = (f) => fs.readFileSync(path.join(__dirname, '../samples', f), 'utf8');
const minutes = sample('회의록_예시.txt'), tc = sample('TC_예시.csv');

test('회의록과 TC를 대조한다', () => {
  const r = analyze(minutes, tc);
  const conflicts = r.issues.filter((i) => i.source === 'tc').map((i) => i.tcs.join());
  assert.deepEqual(conflicts, ['BIKE-002', 'BIKE-004', 'BIKE-005']);
  assert.equal(r.summary.mismatch, 3);
  assert.equal(r.summary.qa, 2);
  assert.equal(r.summary.defects, 2); // 2번 항목 + 회의록에 없는 BIKE-007
});

test('TC가 없으면 대시보드 없이 회의록만 정리한다', () => {
  const r = analyze(minutes, '');
  assert.equal(r.summary, null);
  assert.equal(r.cards.length, 5);
  assert.ok(r.actions.length && r.issues.length);
  assert.ok(r.issues.every((i) => i.source === 'minutes'));
});

test('모든 링크는 존재하는 항목을 가리킨다', () => {
  const r = analyze(minutes, tc), nos = r.cards.map((c) => c.no);
  assert.equal(new Set(nos).size, nos.length);
  [...r.actions, ...r.issues].forEach((x) => x.topics.forEach((n) => assert.ok(nos.includes(n))));
});

test('담당자를 찾는다', () => {
  const who = (line) => analyze(`1. 반납 정책\n- ${line}`).actions[0]?.who;
  assert.equal(who('QA: 패널티 금액 확인 필요'), 'QA');
  assert.equal(who('운영 → 연동사: 주문 생성 실패 건 전달'), '운영 → 연동사');
  assert.equal(who('문구 최종안 공유 부탁드립니다 (담당: 김하나)'), '김하나');
  assert.equal(who('연동사에 로그 전달 필요'), '연동사');
});

test('오류 조건과 확인 문장을 결함으로 세지 않는다', () => {
  for (const line of ['결제 실패 시 재시도 팝업 노출', '알림이 중복 발송되지 않는지 확인 필요', '로그인 오류 수정 완료']) {
    assert.ok(!analyze(`1. 정책\n- ${line}`, tc).cards[0].badges.includes('결함'), line);
  }
  assert.ok(analyze('1. 정책\n- 저장 버튼을 눌러도 저장되지 않음').cards[0].badges.includes('결함'));
});

test('어긋남 판정', () => {
  assert.ok(compare('3시간 경과 시 발송 (9시간에서 변경)', '9시간 경과 시 발송'));
  assert.equal(compare('알림은 9시간 → 3시간으로 변경', '알림은 3시간 뒤 발송'), null);
  assert.ok(compare('30분 단위로 5시간 연장', '30분 단위로 3시간 연장'));
  assert.equal(compare('6시간 전까지 무료, 6~3시간 전 10%, 이후 30%', '취소 수수료 10%가 부과된다'), null);
  assert.equal(compare('60분 뒤 발송', '1시간 뒤 발송'), null);
  assert.equal(compare('6시간 전 10% 부과', '3시간 전 20% 부과'), null);
  assert.ok(compare('10자 이상 입력', '10자 초과 입력'));
  assert.ok(compare('배너 미노출', '배너가 노출된다'));
});

test('CSV: 제목 행 위치, 줄바꿈, 이어지는 단계', () => {
  const r = parseTC('프로젝트 TC\n\n번호,제목,절차,기대 결과,수행 결과\n1,"로그인, 성공",입력,"첫 줄\n둘째 줄",PASS\n,,다음,셋째 줄,NG\n');
  assert.equal(r.length, 1);
  assert.equal(r[0].id, 'TC 1');
  assert.equal(r[0].expected, '첫 줄\n둘째 줄\n셋째 줄');
  assert.equal(r[0].fail, true);
  assert.throws(() => parseTC('a,b\n1,2'), /기대결과/);
});

test('회의록 형식: 마크다운 제목, 표, 구조 없는 글', () => {
  const md = analyze('# 주간 회의\n## 결제\n- 카드 결제만 허용\n## 검색\n- 최근 검색어 10개 노출\n## 액션 아이템\n| 담당 | 할 일 |\n|---|---|\n| QA | 결제 수단별 검증 |');
  assert.equal(md.title, '주간 회의');
  assert.deepEqual(md.cards.map((c) => c.title), ['결제', '검색']);
  assert.deepEqual([md.actions[0].who, md.actions[0].topics], ['QA', [1]]);
  assert.ok(analyze('배너는 메인에만 노출한다.\n푸시 문구는 아직 미정이다.').cards.length >= 1);
});

test('정책과 같은 TC는 불일치로 잡지 않는다', () => {
  const r = analyze(
    '1. 배송비\n- 3만원 이상 구매 시 배송비 무료\n- 3만원 미만은 배송비 3,000원 부과\n2. 리뷰\n- 리뷰 이미지는 최대 5장 첨부 가능',
    'ID,제목,기대결과\nT-1,무료 배송,30000원 이상 구매 시 배송비가 무료이다\nT-2,유료 배송,"30,000원 미만 구매 시 배송비 3,000원이 부과된다"\nT-3,리뷰 이미지,리뷰 이미지를 최대 3장까지 첨부할 수 있다');
  assert.deepEqual(r.issues.map((i) => i.tcs), [['T-3']]);
});

test('녹취형 회의록은 발언자를 떼고 담당자로 쓴다', () => {
  const r = analyze('민수: 네 안녕하세요\n지영: 뱃지 숫자가 간헐적으로 갱신 안 됨. QA에서 확인해 주세요\n민수: 결제 시안은 제가 공유하겠습니다');
  assert.deepEqual(r.actions.map((a) => a.who), ['QA', '민수']);
  assert.ok(r.cards.every((c) => !/민수|지영/.test(c.title)));
});

test('답변을 받은 QnA는 미정이 아니다', () => {
  const qa = (body) => analyze(`1. 통합검색\n${body}`);
  for (const body of [
    'ㄴQ1. 검색에서 품절 상품 제외?\nㄴ A1. 제외',
    '- Q. 검색에서 품절 상품 제외?\n- A. 제외',
    '- 검색에서 품절 상품 제외?\n  ㄴ 제외',
    'ㄴ 검색에서 품절 상품 제외? → 제외',
  ]) {
    const r = qa(body);
    assert.deepEqual(r.issues, [], body);
    assert.deepEqual(r.actions, [], body);
    assert.deepEqual(r.cards[0].expected, ['검색에서 품절 상품 제외? → 제외'], body);
    assert.deepEqual(r.cards[0].badges, ['확정'], body);
  }
  // 번호로 짝을 찾고, 답이 없거나 유보된 질문만 미정으로 남는다
  const r = qa('ㄴQ1. 정렬은 최신순?\nㄴQ2. 배너 노출?\nㄴQ3. 필터 유지?\nㄴA1. 네\nㄴA2. 확인 중');
  assert.deepEqual(r.issues.flatMap((i) => i.lines.map((l) => l.text)), ['배너 노출? → 확인 중', '필터 유지?']);
  assert.deepEqual(r.cards[0].expected, ['정렬은 최신순? → 네']);
});

test('QnA 답변을 TC와 비교한다', () => {
  const csv = (e) => `ID,제목,기대결과\nT-1,통합검색 품절 상품,통합검색 결과에 품절 상품이 ${e}`;
  const m = '1. 통합검색\nㄴQ1. 통합검색에서 품절 상품 노출?\nㄴA1. 미노출';
  assert.equal(analyze(m, csv('노출된다')).summary.mismatch, 1);
  assert.equal(analyze(m, csv('노출되지 않는다')).summary.mismatch, 0);
});

test('문단 기호는 결과에 남지 않는다', () => {
  const r = analyze('1. 결제\nㄴ 카드만 허용\n  └ 간편결제 제외\n - ㄴ 1. 영수증은 메일로 발송\n ※ ▸ 할부는 5만원 이상\nㅇ QA: 취소 내역 확인 필요\nㄴ기획: 문구 전달 필요\n2. 배송\n↳ 무료',
    'ID,제목,기대결과\nT-1,로그인,"ㄴ 홈으로 이동\n- ㄴ 토스트 노출"');
  assert.doesNotMatch(JSON.stringify(r), /ㄴ|└|↳|※|▸|ㅇ /);
  assert.equal(r.cards.length, 2);
  assert.deepEqual(r.actions.map((a) => a.who), ['QA', '기획']);
});
