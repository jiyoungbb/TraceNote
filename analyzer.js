/*
 * TraceNote 분석 규칙. 네트워크를 쓰지 않으며 브라우저와 Node(테스트)에서 함께 동작한다.
 * 흐름: parseTC / parseMinutes → 문장 분류 → TC 연결 → 불일치 판정 → analyze() 결과
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TraceAnalyzer = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ───────────── CSV ───────────── */

  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');
    const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || '';
    const delim = [',', '\t', ';'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
      else if (c === delim) { row.push(cell.trim()); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell.trim()); cell = '';
        rows.push(row); row = [];
      } else cell += c;
    }
    if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
    return rows.filter((r) => r.some(Boolean));
  }

  // 순서 중요: '실제 결과', '기대 결과'가 '결과'보다 먼저 잡혀야 한다.
  const COLUMNS = [
    ['expected', /기대|예상\s*결과|expected/i],
    ['actual', /실제|actual|현상/i],
    ['note', /비고|코멘트|comment|note|메모|특이|결함|버그|bug|이슈|issue|jira/i],
    ['pre', /사전|전제|선행|pre-?\s*condition/i],
    ['steps', /절차|스텝|단계|step|수행\s*방법|테스트\s*방법|재현/i],
    ['result', /결과|result|상태|status|pass|p\s*\/\s*f|판정/i],
    ['id', /^(tc|test\s*case|테스트\s*케이스)?[\s_-]*(id|no\.?|번호|#)$|^(tc|tcid)$|^케이스\s*(id|번호)$/i],
    ['category', /분류|카테고리|category|기능|화면|메뉴|depth|뎁스|모듈|module|영역/i],
    ['title', /제목|title|항목|케이스|시나리오|scenario|확인\s*(사항|내용)|테스트\s*(명|내용)|summary|목적/i],
  ];
  const FAIL = /^(fail(ed|ure)?|f|ng|n\.g\.?|실패|불합격|결함|x|❌)(\s|$|[(:,/-])/i;

  function parseTC(text) {
    const rows = parseCSV(text);
    const mapHeader = (r) => r.map((c) => {
      const hit = c.length <= 25 && COLUMNS.find(([, re]) => re.test(c));
      return hit ? hit[0] : null;
    });
    let headerAt = -1, header = [], best = 0;
    rows.slice(0, 20).forEach((r, i) => {
      const h = mapHeader(r), n = new Set(h.filter(Boolean)).size;
      if (h.includes('expected') && n > best) { best = n; headerAt = i; header = h; }
    });
    if (headerAt < 0 || best < 2) {
      throw new Error('TC 파일에서 "기대결과" 열을 찾지 못했습니다. 첫 줄 근처에 제목 행(예: TC ID, 테스트 항목, 기대결과, 결과)이 있는지 확인해 주세요.');
    }
    const hasId = header.includes('id');
    const cases = [];
    const lastCategory = {};
    for (const r of rows.slice(headerAt + 1)) {
      const get = (k) => r.filter((v, i) => header[i] === k && v);
      const id = get('id')[0], title = get('title').join(' '), expected = cleanCell(get('expected').join('\n'));
      const prev = cases[cases.length - 1];
      // 번호 없이 이어지는 행은 앞 TC의 추가 단계로 본다.
      if (hasId && !id && !title && prev) {
        if (expected) prev.expected += (prev.expected ? '\n' : '') + expected;
        const s = get('steps').join('\n');
        if (s) prev.steps += (prev.steps ? '\n' : '') + s;
        prev.fail = prev.fail || get('result').some((v) => FAIL.test(v));
        continue;
      }
      if (!title && !expected) continue;
      // 병합 셀이 CSV로 저장되면 빈칸이 되므로 분류는 위 값을 이어받는다.
      const category = [];
      header.forEach((k, i) => {
        if (k !== 'category') return;
        if (r[i]) {
          lastCategory[i] = r[i];
          header.forEach((k2, j) => { if (k2 === 'category' && j > i) delete lastCategory[j]; });
        }
        if (lastCategory[i]) category.push(lastCategory[i]);
      });
      let label = id || `TC ${cases.length + 1}`;
      if (/^\d+$/.test(label)) label = `TC ${label}`;
      // 시트를 합친 파일은 번호가 겹치기도 한다. 근거 링크가 섞이지 않게 구분한다.
      const dup = cases.filter((c) => c.id === label || c.id.startsWith(`${label} (`)).length;
      if (dup) label = `${label} (${dup + 1})`;
      const results = get('result');
      cases.push({
        id: label, category: category.join(' > '),
        title: title || category[category.length - 1] || firstLineOf(expected),
        pre: get('pre').join('\n'), steps: get('steps').join('\n'), expected,
        actual: cleanCell(get('actual').join('\n')), note: cleanCell(get('note').join('\n')),
        result: results.join(' / '), fail: results.some((v) => FAIL.test(v)),
      });
    }
    if (!cases.length) throw new Error('TC 파일에 읽을 수 있는 테스트 케이스가 없습니다.');
    return cases;
  }

  const firstLineOf = (s) => s.split('\n')[0];

  /* ───────────── 회의록 구조 ───────────── */

  const SECTIONS = [
    ['action', /^(액션\s*아이템|action\s*items?|할\s*일|to-?\s*do(\s*list)?|후속\s*(조치|작업|업무|사항)|요청\s*(사항|필요\s*항목)|next\s*steps?|다음\s*단계)(\s*(정리|목록|리스트))?$/i],
    ['decision', /^(결정|합의|확정)(된)?\s*(사항|내용)?$/],
    ['open', /^(미정|미결|보류|확인\s*필요|추가\s*확인|오픈\s*이슈|open\s*(issues?|questions?)|논의\s*필요)\s*(사항|항목|이슈)?$/i],
    ['defect', /^(결함|버그|오류|확인된\s*결함)\s*(사항|목록|내역|리스트)?$/],
    ['discuss', /^(주요\s*)?(논의|회의|안건|이슈)\s*(내용|사항|안건|목록|메모|정리)?$|^agenda$/i],
    ['skip', /^(참고|첨부|링크|참고\s*(자료|링크|문서)|관련\s*(문서|링크))$/],
  ];
  const sectionOf = (t) => {
    const s = t.replace(/^\d+\s*[.)]\s*/, '').replace(/\s*[:：]\s*$/, '').trim();
    const hit = SECTIONS.find(([, re]) => re.test(s));
    return hit ? hit[0] : null;
  };

  const LABELS = [
    ['expected', '기대\\s*결과|예상\\s*결과|기대|정책|스펙|to-?be'],
    ['decision', '결정\\s*사항|결정|결론|확정|합의'],
    ['current', '현재|현상|실제\\s*결과|실제|as-?is'],
    ['check', '확인\\s*필요|확인\\s*사항|확인|체크|문의|질문'],
    ['open', '미정|보류|미결'],
    ['defect', '결함|버그'],
    ['action', 'todo|to-do|할\\s*일|액션\\s*아이템|액션|요청\\s*사항|요청|후속\\s*조치'],
    ['owner', '담당자|담당'],
    ['old', '기존'],
    ['', '이슈|논의|내용|메모|비고'],
  ].map(([k, re]) => [k, new RegExp(`^(?:${re})\\s*[:：]\\s*(.*)$`, 'i'), new RegExp(`^(?:${re})$`, 'i')]);
  const labelOf = (t) => {
    for (const [kind, withBody, alone] of LABELS) {
      const m = t.match(withBody);
      if (m) return { kind, body: m[1].trim() };
      if (kind && alone.test(t)) return { kind, body: '' };
    }
    return null;
  };

  const META = /^(회의\s*(명|제목|일시|일자|장소)|일시|날짜|일자|장소|참석자?|참석\s*인원|참석자\s*명단|작성자?|제목|시간|참조|불참자?)\s*[:：]\s*(.*)$/;

  // 하위 문단을 나타내는 기호(ㄴ, └, ↳ 등). 내용이 아니므로 떼고 들여쓰기로만 취급한다.
  const NEST = /^(?:ㄴ(?![ㄱ-ㅎㅏ-ㅣ])|[└├┗┣╰┕↳⤷⎿])[─━\-_>]*\s*/;
  const BULLET = /^(?:[-*•·‣◦○–—⁃▸▹►▪▫∙※✓✔☑>]+\s*|[ㅇo]\s+)/;
  function stripMarks(t) {
    let nested = false, bullet = false;
    for (let prev = ''; prev !== t;) {
      prev = t;
      if (NEST.test(t)) { t = t.replace(NEST, ''); nested = true; }
      else if (BULLET.test(t) && !/^->/.test(t) && !/^-\d/.test(t)) { t = t.replace(BULLET, ''); bullet = true; }
    }
    return { text: t.trim(), nested, bullet };
  }
  const cleanCell = (v) => v.split('\n').map((x) => stripMarks(x.trim()).text).filter(Boolean).join('\n');

  const Q_LINE = /^\[?(?:Q|질문)\s*[-.]?\s*(?:(\d+)\s*[\].:：)]?|[\].:：)])\s*(.+)$/i;
  const A_LINE = /^\[?(?:A|답변|답)\s*[-.]?\s*(?:(\d+)\s*[\].:：)]?|[\].:：)])\s*(.+)$/i;
  const UNSURE = /미정|미확정|보류|TBD|재논의|모르|모름|글쎄|추후\s*(논의|결정|확정|검토|협의|확인|안내|공유)|(확인|검토|논의|협의|문의|결정|확정)\s*(이|가)?\s*(중|예정|필요|후|해\s*(보|봐|야|주)|하겠|할게|부탁|바람|요청|안\s*됨)|\?$/i;

  /** 질문 줄에 답변 줄을 붙인다. 답변 줄은 따로 분류되지 않도록 뺀다. */
  function pairAnswers(lines) {
    let open = [], prev = null;
    for (const l of lines) {
      if (l.kind === 'blank') continue;
      if (l.kind === 'head') { open = []; prev = null; continue; }
      const a = open.length ? l.text.match(A_LINE) : null;
      if (a) {
        const q = (a[1] && [...open].reverse().find((x) => x.qno === a[1])) || (a[1] ? null : open[open.length - 1]);
        if (q) {
          q.answer = q.answer ? `${q.answer}, ${a[2]}` : a[2];
          l.kind = 'used'; prev = null;
          continue;
        }
      }
      const q = l.text.match(Q_LINE);
      if (q) {
        l.ask = true; l.qno = q[1]; l.text = q[2];
        if (l.kind === 'plain') l.kind = 'bullet';
        const inline = l.text.match(/^(.+?)\s+(?:→\s*)?A\s*\d*\s*[.:：)]\s*(.+)$/);
        if (inline) { l.text = inline[1]; l.answer = inline[2]; }
        open.push(l);
      } else if (prev && l.indent > prev.indent && !l.text.endsWith('?') && !UNSURE.test(l.text) &&
        !RE.action.test(l.text) && !RE.check.test(l.text) && !labelOf(l.text) && !ownerPrefix(l.text, [])) {
        // "…제외?" 바로 아래에 한 단계 들여 쓴 줄은 A 표시가 없어도 답변이다.
        prev.answer = l.text; l.kind = 'used'; prev = null;
        continue;
      }
      const arrow = !l.answer && l.text.match(/^(.+\?)\s*(?:→|->|=>|⇒)\s*(.+)$/);
      if (arrow) { l.text = arrow[1]; l.answer = arrow[2]; }
      prev = l.text.endsWith('?') && !l.answer ? l : null;
    }
    return lines;
  }

  function readLines(text) {
    return pairAnswers(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').map((raw, i) => {
      const indent = raw.match(/^\s*/)[0].replace(/\t/g, '    ').length;
      let t = raw.trim().replace(/\*\*|__/g, '');
      t = t.replace(/^\[\d{1,2}:\d{2}(:\d{2})?\]\s*/, '');
      const marks = stripMarks(t);
      const line = { n: i, raw, indent: indent + (marks.nested ? 2 : 0), kind: 'plain', text: t };
      let m;
      if (!t || /^([-=_*]\s*){3,}$/.test(t)) line.kind = 'blank';
      else if (marks.nested) { line.kind = 'bullet'; line.text = marks.text; if (!marks.text) line.kind = 'blank'; }
      else if ((m = t.match(/^(#{1,6})\s+(.+)/))) {
        line.kind = 'head'; line.level = m[1].length; line.text = m[2];
        if ((m = line.text.match(/^#?(\d{1,3})\s*[.)]?\s+(.+)/))) { line.no = +m[1]; line.text = m[2]; }
      } else if ((m = t.match(/^#(\d{1,3})\s*[.:)]?\s*(.+)/)) ||
                 (m = t.match(/^(?:안건|논의|주제|항목)\s*(\d{1,3})\s*[.:)-]?\s*(.+)/)) ||
                 (m = t.match(/^(\d{1,3})\s*[.)]\s*(?!\d)(.+)/))) {
        line.kind = 'num'; line.no = +m[1]; line.text = m[2];
      } else if ((m = t.match(/^[[【<]([^\]】>]{2,40})[\]】>]$/)) || (m = t.match(/^[■□◆◇▶▷●★]\s*(.+)/))) {
        line.kind = 'mark'; line.text = m[1];
      } else if (/^\|.*\|$/.test(t) || (t.match(/\t/g) || []).length >= 1) {
        line.kind = 'table'; line.cells = t.replace(/^\||\|$/g, '').split(/\||\t/).map((c) => c.trim());
      } else if (marks.bullet) {
        line.kind = 'bullet'; line.text = marks.text;
      } else if ((m = t.match(/^(?:[①-⑳]|[가-하][.)]|[a-z][.)])\s*(.+)/))) {
        line.kind = 'bullet'; line.text = m[1];
      }
      if ((m = line.text.match(/^\[([ xX])\]\s*(.+)/))) { line.done = m[1] !== ' '; line.text = m[2]; }
      return line;
    }));
  }

  const SENTENCE_END = /(다|함|됨|음|임|요|까|죠|필요|예정|불가|가능)[.?!]?$/;
  const FOLLOWUP = /^(즉시\s*|추가\s*|재\s*)?(수정|확인|재확인|검토|논의|조치|대응|공유)\S*\s*(필요|예정|요청|부탁\S*|바람)?$/;

  function splitSentences(text) {
    const out = [];
    for (const s of text.split(/(?<=[가-힣)\]"”'a-zA-Z][.!?])\s+/)) {
      const clean = s.trim().replace(/\.$/, '');
      if (!clean) continue;
      // "…노출됨. 수정 필요" 처럼 주어 없는 뒷문장은 앞 문장에 붙여야 의미가 남는다.
      if (out.length && (FOLLOWUP.test(clean) || (clean.replace(/\([^)]*\)/g, '').trim().length <= 20 && RE.action.test(clean) && !ownerPrefix(clean, [])))) out[out.length - 1] += `. ${clean}`;
      else out.push(clean);
    }
    return out;
  }

  function shorten(text, max = 24) {
    let t = text.replace(/\([^)]*\)/g, '').split(/[.,:：]\s|\s[-–→]\s/)[0].trim();
    const topic = t.match(/^(.{2,20}?)(은|는)\s/);
    if (topic) return topic[1];
    if (t.length <= max) return t;
    t = t.slice(0, max);
    return `${t.slice(0, Math.max(t.lastIndexOf(' '), 10)).trim()}…`;
  }

  function splitTitle(text) {
    const m = text.match(/^(.{2,30}?)(?:\s*[:：]\s+|\s+[-–—]\s+)(.+)$/);
    if (m) return { title: m[1].trim(), body: m[2].trim() };
    if (text.length <= 28 && !SENTENCE_END.test(text)) return { title: text, body: '' };
    return { title: shorten(text), body: text };
  }

  function parseMinutes(text) {
    const lines = readLines(text);
    const doc = { title: '', date: '', attendees: [], topics: [] };
    const solid = lines.filter((l) => l.kind !== 'blank' && l.kind !== 'used');
    if (!solid.length) throw new Error('회의록 내용이 비어 있습니다.');

    // 문서 제목
    const heads = solid.filter((l) => l.kind === 'head');
    const first = solid[0];
    const structured = solid.slice(1).some((l) => ['head', 'num', 'mark'].includes(l.kind) || META.test(l.text));
    if (!sectionOf(first.text) && !META.test(first.text) && structured && first.no === undefined && (
      (first.kind === 'head' && heads.filter((h) => h.level === first.level).length === 1) ||
      (['plain', 'mark'].includes(first.kind) && first.text.length <= 60))) {
      doc.title = first.text.replace(/^\[?\s*회의록\s*\]?\s*[:-]?\s*/, '').trim() || first.text;
      first.kind = 'used';
    }

    // 녹취형 회의록: 같은 "이름:" 이 두 번 이상 나오면 발언자로 보고 본문에서 뗀다.
    const speakers = new Map();
    const speakerOf = (l) => (l.kind === 'plain' && !META.test(l.text) && !labelOf(l.text) && l.text.match(/^([^\s:：][^:：]{0,14}?)\s*[:：]\s+(.+)$/)) || null;
    solid.forEach((l) => { const m = speakerOf(l); if (m) speakers.set(m[1], (speakers.get(m[1]) || 0) + 1); });
    const spoken = [...speakers.values()].reduce((x, y) => x + y, 0);
    const transcript = Math.max(0, ...speakers.values()) > 1 && spoken >= 3 && spoken / solid.length >= 0.6;
    solid.forEach((l) => {
      const m = speakerOf(l);
      if (m && (transcript || speakers.get(m[1]) > 1) && !ROLE_ONLY.test(m[1])) { l.speaker = m[1]; l.text = m[2]; }
    });

    // 무엇을 '논의 항목'의 경계로 볼지 문서 전체를 보고 정한다.
    let sec = null;
    const inSection = new Map();
    for (const l of solid) {
      const s = ['head', 'num', 'mark', 'plain'].includes(l.kind) ? sectionOf(l.text) : null;
      if (s) sec = s; else if (l.kind === 'head') sec = null;
      inSection.set(l, sec && sec !== 'discuss' ? sec : null);
    }
    const free = (k) => solid.filter((l) => l.kind === k && !inSection.get(l) && !sectionOf(l.text));
    const fh = free('head'), fn = free('num'), fm = free('mark');
    const mode = fh.length > 1 || (fh.length === 1 && fn.length < 2) ? 'head' : fn.length ? 'num' : fm.length ? 'mark' : 'para';
    const numIndent = Math.min(...fn.map((l) => l.indent));

    let topic = null, section = null, label = null, labelIndent = 0, owner = null;
    let lastNo = 0, prevBlank = true, last = null, tableHead = null;
    const loose = [];
    const newTopic = (l, title) => {
      topic = { no: l.no, title, statements: [] };
      doc.topics.push(topic);
      section = null; label = null; last = null; owner = null;
      return topic;
    };
    const add = (body, l, kind, who) => {
      if (l.ask || l.answer) {
        last = { text: l.answer ? `${l.text} → ${l.answer}` : l.text, label: l.answer ? '' : 'open', section, done: false, speaker: l.speaker || '', owner: who || owner };
        if (l.answer) { last.ask = l.text; last.answer = l.answer; }
        (topic && !section ? topic.statements : loose).push(last);
        return;
      }
      const m = body.match(/^(?:→|->|=>|⇒)\s*(.+)/) || body.match(/^((?:그건|그거|이건|그\s*부분|해당\s*건)\S*\s.+)/);
      if (m && last) { last.text += ` → ${m[1]}`; return; }
      for (const s of splitSentences(m ? m[1] : body)) {
        if (!topic && RE.chatter.test(s) && s.length < 16) continue;
        last = { text: s, label: kind || '', section, speaker: l.speaker || '', done: !!l.done, owner: who || owner };
        (topic && !section ? topic.statements : loose).push(last);
      }
    };

    for (const l of lines) {
      if (l.kind === 'blank') { prevBlank = true; tableHead = null; continue; }
      if (l.kind === 'used') continue;
      const wasBlank = prevBlank;
      prevBlank = false;

      if (!topic && !section) {
        const m = l.text.match(META);
        if (m) {
          if (/참석/.test(m[1])) doc.attendees = parseAttendees(m[3]);
          else if (/일시|날짜|일자/.test(m[1])) doc.date = m[3];
          else if (/명|제목/.test(m[1])) doc.title = m[3];
          continue;
        }
      }
      const s = ['head', 'num', 'mark', 'plain'].includes(l.kind) ? sectionOf(l.text) : null;
      if (s && !(l.kind === 'plain' && topic && !wasBlank && s !== 'action')) {
        section = s === 'discuss' ? null : s;
        topic = null; label = null; last = null; owner = null;
        continue;
      }
      const starts = !(section && l.kind !== 'head') && (
        (mode === 'head' && l.kind === 'head') ||
        (mode === 'mark' && l.kind === 'mark') ||
        (mode === 'num' && l.kind === 'num' && l.indent <= numIndent && l.no > lastNo));
      if (starts) {
        if (l.kind === 'num') lastNo = l.no;
        const { title, body } = l.kind === 'num' ? splitTitle(l.text) : { title: l.text, body: '' };
        newTopic(l, title);
        if (body || l.answer) add(body, l);
        continue;
      }
      if (section === 'skip') continue;

      if (l.kind === 'table') {
        if (l.cells.every((c) => /^:?-*:?$/.test(c))) continue;
        if (!tableHead) {
          const who = l.cells.findIndex((c) => /담당/.test(c));
          const what = l.cells.findIndex((c) => /할\s*일|내용|액션|업무|요청|항목/.test(c));
          tableHead = { who, what };
          if (who >= 0 || what >= 0) continue;
        }
        const { who, what } = tableHead;
        if (what >= 0) add(l.cells[what], l, who >= 0 ? 'action' : label, who >= 0 ? l.cells[who] : null);
        else add(l.cells.filter(Boolean).join(' - '), l, label);
        continue;
      }

      const lb = labelOf(l.text);
      if (lb) {
        if (lb.kind === 'owner') {
          if (lb.body && last) last.owner = lb.body;
          continue;
        }
        label = lb.body ? null : lb.kind; labelIndent = l.indent;
        if (lb.body) add(lb.body, l, lb.kind);
        continue;
      }
      // 라벨만 있는 줄의 효력은 더 들여 쓴 줄이나 바로 이어지는 글머리표까지
      if (label && (wasBlank || (l.indent <= labelIndent && l.kind !== 'bullet'))) label = null;

      // "QA:" 처럼 담당자만 있는 줄 → 아래 항목들의 담당자
      if (section === 'action' && /[:：]$/.test(l.text) && l.text.length <= 16) { owner = l.text.replace(/\s*[:：]$/, ''); continue; }

      if (mode === 'para' && !section && l.kind !== 'bullet' && wasBlank && !l.speaker && l.text.length <= 28 && !SENTENCE_END.test(l.text) && !/[:：]\s/.test(l.text)) {
        newTopic(l, l.text);
        continue;
      }
      if (mode === 'para' && wasBlank && !section) topic = null;
      add(l.text, l, label);
    }

    // 항목 없이 적힌 문장(결정사항, 액션 아이템 목록 등)을 가장 비슷한 논의에 붙이고, 없으면 새 항목으로 만든다.
    const used = new Set();
    doc.topics = doc.topics.filter((t) => t.statements.length || mode !== 'head' || doc.topics.length === 1);
    let next = Math.max(0, ...doc.topics.map((t) => t.no || 0));
    const seq = !doc.topics.some((t) => t.no);
    doc.topics.forEach((t, i) => {
      if (seq) t.no = i + 1;
      else if (!t.no || used.has(t.no)) t.no = ++next;
      used.add(t.no);
    });
    next = Math.max(0, ...used);
    if (loose.length) {
      const texts = () => doc.topics.map((t) => `${t.title} ${t.statements.map((s) => s.text).join(' ')}`);
      const model = makeModel([...texts(), ...loose.map((s) => s.text)]);
      for (const st of loose) {
        const ref = st.text.match(/#(\d{1,3})\b/);
        let hit = ref && doc.topics.find((t) => t.no === +ref[1]);
        if (!hit) {
          let best = 0;
          const v = model.vec(st.text);
          for (const t of doc.topics) {
            const byText = Math.max(0, ...t.statements.map((s) => model.sim(v, model.vec(`${t.title} ${s.text}`)).score));
            const byTitle = model.sim(model.vec(t.title), v);
            const score = Math.max(byText, byTitle.covA * 0.7);
            if (score > best) { best = score; hit = t; }
          }
          if (best < 0.38) hit = null;
        }
        if (!hit) {
          const body = st.ask ? st.ask.replace(/\?$/, '') : stripOwnerPrefix(st.text, doc.attendees, st.section === 'action');
          hit = { no: ++next, title: splitTitle(body).title, statements: [] };
          doc.topics.push(hit);
        }
        hit.statements.push(st);
      }
    }
    if (!doc.topics.length) throw new Error('회의록에서 논의 항목을 찾지 못했습니다.');
    return doc;
  }

  function parseAttendees(text) {
    const out = [];
    // "기획(홍길동, 김철수), 이영희(QA)" 두 형태를 모두 읽는다.
    for (const m of text.matchAll(/([^,、/()]+?)\s*(?:\(([^)]*)\))?\s*(?:[,、/]|$)/g)) {
      const a = m[1].trim(), b = (m[2] || '').trim();
      if (!a) continue;
      if (ROLE_ONLY.test(a) && b) b.split(/[,、/]/).forEach((n) => out.push({ name: n.trim(), role: a }));
      else out.push({ name: a.replace(/님$/, ''), role: b });
    }
    return out;
  }

  /* ───────────── 문장 분류 ───────────── */

  const RE = {
    defect: /결함|버그|크래시|강제\s*종료|비정상|오작동|깨짐|깨져|먹통|\.\s(\S+\s)?수정\s*필요|잘못\s*(노출|표시|계산|적용)|(동작|작동|노출|표시|저장|전송|발송|반영|적용|호출|조회|로딩|갱신)\s*(이|가)?\s*(되지|하지)\s*않(음|고|는\s*(문제|현상)|습|았)|(노출|표시|저장|전송|발송|반영|적용|호출|조회|동작|작동|갱신)\s*안\s*(됨|돼|되고|되는\s*(문제|현상))|(계속|간헐적으로|자꾸)\s*(\S+\s*)?(실패|오류|에러|안)|(오류|에러|실패)\s*(가|이)?\s*(발생(함|했|하고|됨|\s*중)|확인|남|뜸|떠|함|하고)|누락(됨|되고|되어|된)|중복\s*(노출|결제|발송)(됨|되고)|(문제|현상)(가|이)?\s*(있|확인|발생)/,
    notDefect: /(없음|없다|없습니다|아님|아니)[.]?$|재현\s*(안|되지)|(오류|에러|실패|결함|버그|발생|누락)\S*\s*(시|경우|때|하면|되면)(\s|에|$)|는지|은지|여부|없어야|않아야/,
    done: /(수정|검토|반영|전달|공유|배포|조치|대응|업데이트|등록|확인|테스트)\s*(완료|했|됨|되었|하였)\S*$|해결(됨|했|함|되었|완료)\S*$/,
    open: /미정|미확정|미결|보류|재논의|(논의|검토|협의)\s*(중|필요|예정)|추후\s*(논의|결정|확정|검토|협의)|(결정|확정|합의|정의)\s*(이|가)?\s*(필요|되지|안|못)|TBD|정해지지|결론\s*(없|안|못)|\?$|(할지|될지|인지)\s*(결정|논의|미정|검토|모르)/i,
    check: /확인\s*(이|을|를)?\s*(필요|해야|부탁|예정|바람|바랍|요청|해\s*주|할게|하겠|후|해\s*보)|확인$|(는지|은지|여부)(\s|를|$)|체크\s*(필요|부탁|예정|$)|(검증|점검|테스트|재현)\s*(이|을|를)?\s*(필요|해야|부탁|예정|요청|진행|$)|문의\s*(필요|예정|$)/,
    conflict: /상이|서로\s*다[르름]|불일치|충돌|어긋|(와|과|랑)\s*다[르름](?!\s*없)|안\s*맞|맞지\s*않/,
    spec: /(되어야|돼야|나와야|보여야|이어야|여야|가능해야|없어야|있어야|않아야)\s*(함|합니다|한다|해|됨)?/,
    action: /(필요|부탁\S*|요청(\s*(예정|필요|드립니다|함))?|바람|바랍니다|주세요|할게요|하겠습니다|드리겠습니다|드릴게요|(전달|공유|수정|작성|진행|업데이트|반영|추가|검토|정리|배포|등록|문의|안내|확인)\s*(예정|필요|하기로\s*(함|했\S*)?|해야\S*(\s*(함|합니다|한다))?)|(전달|공유|작성|업데이트|문의))(\s*\([^)]*\))?$/,
    chatter: /^(네|넵|예|아|음|좋습니다|알겠|감사|수고|안녕|그럼|맞아요|맞습니다)(\s|[,.!?]|$|습니다)/,
  };

  function classify(st) {
    const t = st.text, L = st.label || ({ decision: 'decision', open: 'open', defect: 'defect', action: 'action' })[st.section] || '';
    const f = { defect: false, check: false, open: false, action: false, expected: false, old: L === 'old' };
    if (f.old) return f;
    if (st.answer) {
      // 답을 받은 질문은 확정된 내용이다. 답이 "확인 중"처럼 유보적일 때만 미정으로 남긴다.
      const a = st.answer;
      f.open = UNSURE.test(a);
      f.defect = !f.open && RE.defect.test(a) && !RE.notDefect.test(a);
      f.action = RE.action.test(a) || (f.open && /확인|검토|문의|필요|예정/.test(a));
      f.expected = !f.open && !f.defect;
      return f;
    }
    if (RE.chatter.test(t) && t.length < 16) return f;
    f.defect = L === 'defect' || ((RE.defect.test(t) && !RE.notDefect.test(t)) && !['expected', 'decision'].includes(L));
    const done = st.done || (RE.done.test(t) && !f.defect);
    if (done) { f.done = true; f.defect = false; return f; }
    f.current = L === 'current';
    f.open = L === 'open' || (RE.open.test(t) && L !== 'expected');
    f.check = L === 'check' || (RE.check.test(t) && !['expected', 'decision'].includes(L));
    f.conflict = RE.conflict.test(t);
    if (L === 'action') f.action = true;
    else if (!['expected', 'decision', 'current'].includes(L)) {
      f.action = f.check || (RE.action.test(t) && !RE.spec.test(t)) || (f.open && /필요|예정/.test(t));
    }
    f.expected = !f.defect && !f.current && !f.open && !f.check && !f.action && !f.conflict;
    return f;
  }

  /* ───────────── 담당자 ───────────── */

  const ROLE = '(?:QA|기획|개발|디자인|디자이너|백엔드|프론트엔드|프론트|서버|클라이언트|안드로이드|Android|AOS|iOS|BE|FE|PM|PO|CS|운영|마케팅|법무|보안|개인정보|데이터|인프라|사업|제휴)(?:\\s?(?:팀|자|파트|담당자|담당|측|쪽))?';
  const ROLE_ONLY = new RegExp(`^${ROLE}$`, 'i');
  const PERSON = '[가-힣]{2,4}(?:님|매니저님?|팀장님?|책임님?|선임님?|프로님?|파트장님?)';
  const PLACE = /^(화면|위키|문서|슬랙|이번|다음|이후|오픈|하단|상단|채널|메일|티켓|지라|기간|시간|회의|미팅|배포|경우|내|이내|추가|전체|모두|바로|담당자|해당|때문|스레드|시트|노션|TC)$/i;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function isPerson(s, attendees, lax) {
    s = s.trim().replace(/^@/, '');
    if (!s) return false;
    if (/→|->/.test(s)) return s.split(/→|->/).every((x) => x.trim() && x.trim().length <= 12);
    if (/[,/&]/.test(s)) return s.split(/[,/&]/).every((x) => isPerson(x, attendees, lax));
    const bare = s.replace(/\s*\([^)]*\)$/, '');
    return ROLE_ONLY.test(bare) || new RegExp(`^${PERSON}$`).test(bare) ||
      attendees.some((a) => a.name === bare || a.name === bare.replace(/님$/, '')) ||
      (!!lax && /^[가-힣A-Za-z]{2,10}$/.test(bare));
  }

  function ownerPrefix(text, attendees, lax) {
    const m = text.match(/^\[([^\]]{1,20})\]\s*(.+)$/) || text.match(/^@(\S{1,15})\s+(.+)$/) ||
      text.match(/^([^:：]{1,24}?)\s*[:：]\s*(.+)$/) || (lax && text.match(/^([^-–]{1,16}?)\s+[-–]\s+(.+)$/));
    return m && isPerson(m[1], attendees, lax) ? { who: m[1].replace(/^@/, '').replace(/\s*(->|→)\s*/g, ' → ').trim(), rest: m[2] } : null;
  }
  const stripOwnerPrefix = (t, a, lax) => (ownerPrefix(t, a, lax) || { rest: t }).rest;

  const TARGET = /(?:^|\s)([가-힣A-Za-z]{2,12}?)(?:에게|한테|측에|쪽에|에)\s+(?:\S+\s+)?(?:전달|요청|문의|공유)/;
  // 문서에서 전달·요청 대상으로 나온 외부 업체명도 담당 후보로 쓴다.
  function findOrgs(statements) {
    const out = new Set();
    for (const { text } of statements) {
      for (const m of [text.match(TARGET), text.match(/\(([가-힣A-Za-z]{2,10})\s요청\)/)]) {
        if (m && !PLACE.test(m[1]) && !ROLE_ONLY.test(m[1])) out.add(m[1]);
      }
    }
    return [...out].map((name) => ({ name, role: '' }));
  }

  function findOwner(st, attendees) {
    const o = locateOwner(st, attendees);
    o.who = o.who.replace(/([가-힣]{2,})님(?=$|[\s,])/g, '$1');
    return o;
  }

  function locateOwner(st, attendees) {
    let text = st.text, who = '', m;
    const lax = st.section === 'action' || st.label === 'action';
    const pre = ownerPrefix(text, attendees, lax);
    if (pre) { who = pre.who; text = pre.rest; }
    if ((m = text.match(/\s*[([]?\s*담당자?\s*[:：]\s*([^)\],;]+)[)\]]?/))) { who = m[1].trim(); text = text.replace(m[0], ''); }
    if (!who && st.owner) who = st.owner;
    if (!who && st.speaker && /(할게요|하겠습니다|드리겠습니다|드릴게요|볼게요|보겠습니다)/.test(text)) who = st.speaker;
    if (!who && (m = text.match(/\s*\(([^),]{1,15})(,[^)]*)?\)$/)) && isPerson(m[1], attendees)) {
      who = m[1]; text = text.replace(m[0], m[2] ? ` (${m[2].slice(1).trim()})` : '');
    }
    if (!who) {
      const names = attendees.map((a) => esc(a.name)).filter((n) => n.length >= 2);
      const subject = new RegExp(`(?:^|[\\s(])(${[ROLE, PERSON, ...names].join('|')})(?:이|가|에서|은|는|께서)\\s`, 'i');
      const direct = new RegExp(`(?:^|[\\s.(])(${[ROLE, PERSON, ...names].join('|')})\\s+(?:수정|확인|확정|검토|결정|대응|조치|회신)\\s*(?:필요|요청|예정|부탁)`, 'i');
      const s = text.match(subject) || text.match(direct), g = text.match(TARGET);
      const target = g && !PLACE.test(g[1]) ? g[1] : '';
      who = s && target ? `${s[1]} → ${target}` : (s && s[1]) || target;
    }
    if (who) return { who, text: text.trim(), guess: false };
    if (/테스트|검증|샌드박스|재현|회귀|\bTC\b|QA/i.test(text)) return { who: 'QA', text, guess: true };
    if (/수정|개발|구현|API|배포/i.test(text)) return { who: '개발', text, guess: true };
    if (/정책|기획|위키|확정|결정/.test(text)) return { who: '기획', text, guess: true };
    return { who: '미지정', text, guess: false };
  }

  const isQA = (who, attendees) => /QA/i.test(who) ||
    attendees.some((a) => /QA/i.test(a.role) && a.name.length >= 2 && who.includes(a.name));

  /* ───────────── 유사도 ───────────── */

  const STOP = new Set('지난 지나 경과 이후 이전 동안 직후 직전 제가 저희 우리 및 등 수 것 때 후 전 시 더 또는 그리고 하지만 해당 경우 있음 없음 있다 없다 한다 된다 합니다 됩니다 됨 함 않음 이상 이하 이내 미만 초과 the a is to of and'.split(' '));
  const GENERIC = new Set('확인 필요 노출 미노출 표시 처리 사용자 유저 고객 화면 페이지 버튼 클릭 선택 탭 진입 이동 정상 정상적 기능 가능 불가 변경 기존 이용 사용 시간 발생 적용 진행 완료 상태 정보 결과 문구 안내 메시지 팝업 제공 요청'.split(' '));
  const JOSA = /(으로부터|에서는|에서도|에게는|으로는|까지는|이라는|하기로|되어야|합니다|됩니다|에서|에게|으로|까지|부터|이나|라고|하고|하면|되면|하는|되는|되지|하지|한다|된다|해야|시에|은|는|이|가|을|를|에|의|로|와|과|도|만|함|됨|시)$/;

  function tokens(text) {
    const out = [];
    for (let w of text.toLowerCase().match(/[가-힣]+|[a-z]+[a-z0-9]*/g) || []) {
      for (let i = 0; i < 2; i++) {
        const s = w.replace(JOSA, '');
        if (s === w || s.length < 2) break;
        w = s;
      }
      if (w.length >= 2 && !STOP.has(w)) out.push(w);
    }
    return out;
  }

  function makeModel(texts) {
    const df = new Map();
    texts.forEach((t) => new Set(tokens(t)).forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
    const weight = (w) => (GENERIC.has(w) ? 0.25 : 1) * Math.log(1 + (texts.length + 1) / (df.get(w) || 1));
    const cache = new Map();
    const vec = (text) => {
      if (!cache.has(text)) cache.set(text, new Map(tokens(text).map((w) => [w, weight(w)])));
      return cache.get(text);
    };
    const match = (a, b) => {
      if (a === b) return 1;
      const [s, l] = a.length < b.length ? [a, b] : [b, a];
      // '로그인'과 '비로그인'은 다른 말이다.
      if (!l.includes(s) || /^[비미불무]$/.test(l.slice(0, l.indexOf(s)))) return 0;
      return 0.7;
    };
    const cover = (a, b) => {
      let hit = 0, sum = 0, strong = 0;
      for (const [w, v] of a) {
        let best = 0;
        for (const x of b.keys()) { const m = match(w, x); if (m > best) best = m; if (m === 1) break; }
        sum += v; hit += v * best;
        if (best && !GENERIC.has(w)) strong++;
      }
      return { cov: sum ? hit / sum : 0, strong };
    };
    const sim = (a, b) => {
      const x = cover(a, b), y = cover(b, a);
      const score = x.cov + y.cov ? (2 * x.cov * y.cov) / (x.cov + y.cov) : 0;
      return { score, covA: x.cov, covB: y.cov, strong: Math.min(x.strong, y.strong) };
    };
    return { vec, sim };
  }

  /* ───────────── 불일치 판정 ───────────── */

  const UNIT = '만\\s*원?|천\\s*원|억\\s*원?|원|%|퍼센트|시간|분|초|일|주|개월|달|년|회|건|개|명|자리|자|글자|km|m|대|배|장|MB|GB';
  const VALUE = new RegExp(`(?:(\\d[\\d,]*(?:\\.\\d+)?)\\s*[~∼]\\s*)?(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${UNIT})(?![a-zA-Z])(?:\\s*(\\d+)\\s*분)?\\s*(이상|이하|초과|미만)?`, 'g');
  const TO_BASE = { 초: ['시간', 1], 분: ['시간', 60], 시간: ['시간', 3600], 일: ['시간', 86400], 주: ['시간', 604800], 원: ['금액', 1], 천원: ['금액', 1e3], 만: ['금액', 1e4], 만원: ['금액', 1e4], 억: ['금액', 1e8], 억원: ['금액', 1e8], '%': ['비율', 1], 퍼센트: ['비율', 1], 개월: ['개월', 1], 달: ['개월', 1], 년: ['개월', 12], 자: ['글자 수', 1], 글자: ['글자 수', 1], m: ['거리', 1], km: ['거리', 1000], MB: ['용량', 1], GB: ['용량', 1024] };
  const PHONE = /\b\d{2,4}-\d{3,4}(?:-\d{4})?\b/g;

  function valuesOf(text) {
    const phones = text.match(PHONE) || [];
    const t = text.replace(PHONE, ' ').replace(/\d{4}\s*년(\s*\d+\s*월)?(\s*\d+\s*일)?|\d+\s*월\s*\d+\s*일|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}|\d{1,2}:\d{2}|[A-Za-z]+[-_]\d+/g, ' ');
    const out = phones.map((p) => ({ dim: '전화번호', v: p, raw: p }));
    for (const m of t.matchAll(VALUE)) {
      const unit = m[3].replace(/\s/g, '');
      const [dim, k] = TO_BASE[unit] || [`수치(${unit})`, 1];
      const num = (s) => +s.replace(/,/g, '') * k;
      if (m[1]) { out.push({ dim, v: Math.min(num(m[1]), num(m[2])), hi: Math.max(num(m[1]), num(m[2])), raw: `${m[1]}~${m[2]}${unit}` }); continue; }
      out.push({ dim, v: num(m[2]) + (unit === '시간' && m[4] ? +m[4] * 60 : 0), raw: `${m[2]}${unit}${unit === '시간' && m[4] ? ` ${m[4]}분` : ''}`, bound: m[5] });
      if (unit !== '시간' && m[4]) out.push({ dim: '시간', v: +m[4] * 60, raw: `${m[4]}분` });
    }
    return out;
  }

  // "9시간 → 3시간", "9시간에서 3시간으로 변경" 은 바뀐 뒤의 값만 비교한다.
  function latest(text) {
    let t = text.replace(/\([^)]*에서\s*(변경|조정|수정)[^)]*\)/g, ' ').replace(/기존\s*(?:에는|에|은|는)?\s*[^,→]*?\d[^\s,→]*(?:이었으나|였으나|이지만|에서|,)?\s*/g, ' ');
    if (/변경|조정|수정|확대|축소|단축|연장|늘|줄/.test(t)) t = t.replace(/\S*\d\S*(\s*[가-힣%]+)?에서\s+(?=\S*\d)/g, ' ');
    const parts = t.split(/\s*(?:→|->|=>)\s*/);
    if (parts.length > 1) {
      const tail = parts[parts.length - 1], dims = new Set(valuesOf(tail).map((v) => v.dim));
      const prev = valuesOf(parts[parts.length - 2]);
      if (prev.length && dims.has(prev[prev.length - 1].dim)) {
        // 바뀌기 전 값만 지우고 나머지 문맥은 남긴다.
        const old = prev[prev.length - 1].raw.split('').map((c) => (c === ' ' ? '\\s*' : esc(c) + '\\s*')).join('');
        t = [...parts.slice(0, -2), parts[parts.length - 2].replace(new RegExp(`${old}(?!.*${old})`), ' '), tail].join(' ');
      }
    }
    return t;
  }

  const POLES = [
    ['노출 여부', /미노출|비노출|미표시|(노출|표시)\s*(되지|하지)\s*않\S*|(노출|표시)\s*(안\s*\S+|불가|제외)|안\s*(보임|보이|나옴)|숨[김기겨]\S*|보이지\s*않\S*/g, /노출|표시|보여|보임|나타/],
    ['비용 발생 여부', /무료|면제|미부과|미발생|(수수료|패널티|요금|비용)\S*\s*(없\S*|미\S+|(발생|부과)\s*(하지|되지)\s*않\S*)/g, /유료|과금|부과|(수수료|패널티|요금|비용)\S*\s*발생/],
    ['가능 여부', /불가능?|(할|될)\s*수\s*없\S*|차단|금지|미허용|불허|허용\s*(하지|되지)\s*않\S*/g, /가능|(할|될)\s*수\s*있|허용/],
    ['활성 여부', /비활성\S*|(활성화?)\s*(되지|하지)\s*않\S*/g, /활성/],
    ['필수 여부', /선택\s*(입력|사항|항목|값)|비필수|필수\s*(아님|가\s*아니)/g, /필수/],
    ['포함 여부', /제외|미포함|포함\s*(되지|하지)\s*않\S*/g, /포함/],
    ['자동/수동', /수동/g, /자동/],
  ];
  function poles(text) {
    const t = text.replace(/\S*\s*여부/g, ' '), out = {};
    for (const [name, neg, pos] of POLES) {
      const rest = t.replace(neg, ' '), n = rest !== t, p = pos.test(rest);
      if (n !== p) out[name] = p ? 1 : -1;
    }
    return out;
  }
  const quotes = (t) => [...t.matchAll(/["“”「『']([^"“”」』']{3,})["“”」』']/g)].map((m) => m[1].replace(/[\s.!]/g, ''));
  const condition = (t) => [...t.matchAll(/([^,.]*?)(?:\s+(?:시|경우|때)(?=[\s,에는]|$)|(?<!화|반|측|장|전|표|정|방)면(?=[\s,]))/g)].map((m) => m[1]).join(' ');

  const uniq = (a) => [...new Set(a)];

  const same = (x, y) => x.dim === y.dim && x.v <= (y.hi ?? y.v) && y.v <= (x.hi ?? x.v);

  /** 같은 대상을 말하는 두 문장이 어긋나면 이유를, 아니면 null을 돌려준다. */
  function compare(a, b) {
    // "6시간 전까지 무료, 6~3시간 전 10%, …" 같은 구간표는 상대 문장과 수치가 맞는 구간만 비교한다.
    const parts = a.split(/,\s+|\s[·/]\s/);
    if (parts.length > 1) {
      const vb0 = valuesOf(latest(b));
      const hit = parts.filter((p) => valuesOf(latest(p)).some((x) => vb0.some((y) => same(x, y))));
      if (hit.length && hit.length < parts.length) a = hit.join(' ');
    }
    const va = valuesOf(latest(a)), vb = valuesOf(latest(b));
    const shared = uniq(va.map((v) => v.dim)).filter((d) => vb.some((v) => v.dim === d));
    const pick = (vs, d) => vs.filter((v) => v.dim === d);
    const rest = (xs, ys, d) => pick(xs, d).filter((x) => !pick(ys, d).some((y) => same(x, y)));
    // 겹치는 수치가 없거나, 하나씩만 다르면("30분 단위로 5시간" / "30분 단위로 3시간") 어긋난 것으로 본다.
    const off = shared.filter((d) => {
      const x = rest(va, vb, d).length, y = rest(vb, va, d).length;
      return (x === pick(va, d).length && y === pick(vb, d).length) || (x === 1 && y === 1);
    });
    const partial = off.some((d) => rest(va, vb, d).length < pick(va, d).length);
    // 공통 수치가 전부 다르면 (예: 6시간 전 10% / 3시간 전 20%) 서로 다른 조건으로 본다.
    if (off.length && (partial || shared.length === 1 || off.length < shared.length)) {
      const d = off[0], show = (xs, ys) => uniq(rest(xs, ys, d).map((v) => v.raw)).join(', ');
      return { why: `${d} 다름`, dim: d, left: show(va, vb), right: show(vb, va) };
    }
    for (const x of va) for (const y of vb) {
      if (x.dim === y.dim && x.v === y.v && x.bound && y.bound && x.bound !== y.bound &&
        /이상|초과/.test(x.bound) === /이상|초과/.test(y.bound)) {
        return { why: '경계값 기준 다름', left: `${x.raw} ${x.bound}`, right: `${y.raw} ${y.bound}` };
      }
    }
    if (off.length) return null;
    const qa = quotes(a), qb = quotes(b);
    if (qa.length && qb.length && !qa.some((q) => qb.some((r) => q.includes(r) || r.includes(q)))) return { why: '문구 다름' };
    const pa = poles(a), pb = poles(b);
    const flip = Object.keys(pa).find((k) => pb[k] && pa[k] !== pb[k]);
    return flip ? { why: `${flip} 반대`, pole: flip } : null;
  }

  /* ───────────── 전체 분석 ───────────── */

  const SIM_LINK = 0.3, SIM_CONFLICT = 0.36, SIM_INNER = 0.5;

  function analyze(minutesText, tcText) {
    const doc = parseMinutes(minutesText);
    const tcs = tcText && tcText.trim() ? parseTC(tcText) : null;
    const people = [...doc.attendees, ...findOrgs(doc.topics.flatMap((t) => t.statements))];

    for (const t of doc.topics) {
      for (const s of t.statements) {
        s.flags = classify(s);
        s.body = stripOwnerPrefix(s.text, people);
        // TC와 비교할 때 질문의 표현("노출?")이 답("미노출")과 섞이지 않게 답만 쓴다.
        s.claim = !s.answer ? s.body
          : /^(네|넵|예|응|ㅇㅇ|맞|그렇|yes|y$|o$)/i.test(s.answer) ? s.ask.replace(/\?$/, '')
          : /^(아니|아님|no$|n$|x$)/i.test(s.answer) ? '' : s.answer;
      }
      // "기대결과 / 현재"가 짝으로 적혀 있으면 현재 동작이 기대와 다르다는 뜻이다.
      const paired = t.statements.some((s) => ['expected', 'decision'].includes(s.label));
      t.statements.forEach((s) => { if (s.flags.current && (paired || RE.defect.test(s.text))) s.flags.defect = true; });
      t.tcs = []; t.tcConflicts = [];
    }

    const actions = [];
    for (const t of doc.topics) for (const s of t.statements) {
      if (!s.flags.action) continue;
      const o = findOwner(s, people);
      const details = [];
      if (s.flags.defect || /수정/.test(s.text)) {
        t.statements.filter((x) => x !== s && x.label === 'expected').forEach((x) => details.push(`기대결과: ${x.body}`));
        t.statements.filter((x) => x !== s && x.label === 'current').forEach((x) => details.push(`현재: ${x.body}`));
      }
      const same = actions.find((a) => a.text === o.text && a.who === o.who);
      if (same) { if (!same.topics.includes(t.no)) same.topics.push(t.no); continue; }
      const refs = [...s.text.matchAll(/#(\d{1,3})\b/g)].map((m) => +m[1]).filter((n) => doc.topics.some((x) => x.no === n));
      actions.push({ who: o.who, guess: o.guess, text: o.text, details, qa: isQA(o.who, people), topics: uniq([t.no, ...refs]) });
    }

    const caseText = (c) => `${c.title} ${c.expected}`;
    const model = makeModel([
      ...doc.topics.flatMap((t) => t.statements.map((s) => `${t.title} ${s.text}`)),
      ...(tcs || []).map((c) => `${c.category} ${caseText(c)}`),
    ]);

    const issues = [];
    if (tcs) {
      for (const c of tcs) {
        const cv = model.vec(caseText(c)), full = model.vec(`${c.category} ${c.title} ${c.pre} ${c.steps} ${c.expected}`);
        const scored = doc.topics.map((t) => {
          let score = 0;
          const byTitle = model.sim(model.vec(t.title), full);
          if (byTitle.strong >= 2 || (byTitle.strong && byTitle.covA > 0.9)) score = byTitle.covA * 0.6;
          for (const s of t.statements) {
            const r = model.sim(model.vec(s.text), cv), r2 = model.sim(model.vec(`${t.title} ${s.text}`), cv);
            s.near = Math.max(r.strong >= 2 ? r.score : 0, r2.strong >= 2 ? r2.score : 0);
            score = Math.max(score, s.near);
          }
          const cited = new RegExp(`(^|[^A-Za-z0-9])${esc(c.id)}(?![0-9])`, 'i');
          const direct = t.statements.some((s) => cited.test(s.text));
          return { t, score: direct ? 1 : score, direct, near: t.statements.map((s) => s.near) };
        }).filter((x) => x.score >= SIM_LINK).sort((a, b) => b.score - a.score);

        for (const { t, score, direct, near } of scored) {
          if (score < scored[0].score * 0.95) break; // 가장 가까운 항목에만 연결한다
          t.tcs.push(c);
          const specs = t.statements.map((s, i) => ({ s, sim: near[i] })).filter((x) => x.s.flags.expected);
          // TC 제목은 조건이므로 수치 비교에는 포함하되, 반대 표현 비교는 기대결과로만 한다.
          // 같은 항목의 다른 문장이 TC와 같은 말을 하면 그 문장에 대응하는 TC이므로 어긋남이 아니다.
          const tv = valuesOf(c.expected), tp = poles(c.expected);
          const backed = (x) => specs.some(({ s, sim }) => s !== x.s && (
            valuesOf(latest(s.claim)).some((v) => tv.some((y) => same(v, y) && (!x.r.dim || x.r.dim === y.dim))) ||
            (x.r.pole && sim >= SIM_LINK && poles(s.claim)[x.r.pole] === tp[x.r.pole])));
          const found = specs.map(({ s, sim }) => {
            if (sim < SIM_CONFLICT && !direct) return null;
            const cond = condition(s.text);
            if (cond && tokens(cond).some((w) => !GENERIC.has(w)) && model.sim(model.vec(cond), full).covA < 0.3) return null;
            const r = compare(s.claim, c.expected) ||
              (/\d/.test(c.title) && valuesOf(c.title).length && !valuesOf(c.expected).length ? compare(s.claim, caseText(c)) : null);
            return r && { s, sim, r };
          }).filter((x) => x && !backed(x)).sort((a, b) => !!b.r.left - !!a.r.left || b.sim - a.sim)[0];
          if (!found) continue;
          t.tcConflicts.push({ tc: c, statement: found.s, ...found.r });
        }
      }
      // 회의록에 없는 Fail TC도 결함으로 보여야 하므로 항목을 만든다.
      let next = Math.max(...doc.topics.map((t) => t.no));
      for (const c of tcs) {
        if (c.fail && !doc.topics.some((t) => t.tcs.includes(c))) {
          doc.topics.push({ no: ++next, title: c.title, statements: [], tcs: [c], tcConflicts: [], tcOnly: true });
        }
      }
    }

    const oneLine = (s) => s.replace(/\s*\n\s*/g, ' / ');
    for (const t of doc.topics) {
      if (t.tcConflicts.length) {
        issues.push({
          kind: '불일치', source: 'tc', topic: t.title,
          lines: t.tcConflicts.map((c) => ({
            text: `회의록: ${c.statement.body}. ${c.tc.id}: ${oneLine(c.tc.expected || c.tc.title)}`,
            why: c.left ? `${c.why} (회의록 ${c.left} / TC ${c.right})` : c.why,
          })),
          topics: [t.no], tcs: uniq(t.tcConflicts.map((c) => c.tc.id)),
        });
      }
      const said = t.statements.filter((s) => s.flags.conflict && !s.flags.done);
      if (said.length) issues.push({ kind: '불일치', source: 'minutes', topic: t.title, lines: said.map((s) => ({ text: s.body })), topics: [t.no], tcs: [] });
      const open = t.statements.filter((s) => s.flags.open && !s.flags.conflict && !s.flags.defect);
      if (open.length) issues.push({ kind: '미정', source: 'minutes', topic: t.title, lines: open.map((s) => ({ text: s.body })), topics: [t.no], tcs: [] });
    }

    // 회의록 안에서 서로 다른 말을 한 경우. 결정사항으로 정리된 문장은 결론이 난 것으로 본다.
    const specs = doc.topics.flatMap((t) => t.statements.filter((s) => s.flags.expected && s.label !== 'decision' && s.section !== 'decision').map((s) => ({ t, s })));
    for (let i = 0; i < specs.length; i++) for (let j = i + 1; j < specs.length; j++) {
      const a = specs[i], b = specs[j];
      const r = model.sim(model.vec(a.s.text), model.vec(b.s.text));
      if (r.score < SIM_INNER || r.strong < 2) continue;
      const ca = condition(a.s.text), cb = condition(b.s.text);
      if (ca && cb && model.sim(model.vec(ca), model.vec(cb)).score < 0.5) continue;
      const diff = compare(a.s.claim, b.s.claim);
      // '3만원 이상 무료 / 3만원 미만 유료'처럼 조건이 나뉜 정책은 모순이 아니다.
      if (!diff || (diff.pole && (r.score < 0.7 || valuesOf(a.s.body).length || valuesOf(b.s.body).length))) continue;
      issues.push({ kind: '불일치', source: 'minutes', topic: a.t.title, lines: [{ text: `"${a.s.body}" / "${b.s.body}"`, why: diff.left ? `${diff.why} (${diff.left} / ${diff.right})` : diff.why }], topics: uniq([a.t.no, b.t.no]), tcs: [] });
    }

    const cards = doc.topics.map((t) => {
      const by = (fn) => uniq(t.statements.filter((s) => fn(s.flags)).map((s) => s.body));
      const failed = t.tcs.filter((c) => c.fail);
      const mine = issues.filter((i) => i.topics.includes(t.no) && i.kind === '불일치');
      let expected = by((f) => f.expected);
      if (!expected.length) expected = uniq(t.tcs.slice(0, 3).flatMap((c) => c.expected.split('\n'))).filter(Boolean);
      const current = [
        ...by((f) => f.defect || f.current),
        ...failed.map((c) => `${c.id} Fail${c.actual || c.note ? `: ${oneLine(c.actual || c.note)}` : ''}`),
      ];
      const check = uniq([
        ...by((f) => !f.defect && !f.current && (f.check || f.open || f.conflict || f.action)),
        ...t.tcConflicts.map((c) => `${c.tc.id} 대조: ${c.why}${c.left ? ` (회의록 ${c.left} / TC ${c.right})` : ''}. TC 수정 여부 확인`),
        ...mine.filter((i) => i.source === 'minutes').flatMap((i) => i.lines.filter((l) => l.why).map((l) => `회의록 안에서 ${l.why}`)),
      ]);
      const defect = failed.length > 0 || t.statements.some((s) => s.flags.defect);
      const badges = [defect && '결함', mine.length && '불일치'].filter(Boolean);
      if (!badges.length) badges.push(check.length ? '확인 필요' : '확정');
      const notes = by((f) => !Object.values(f).some(Boolean) || f.done || f.old);
      return { no: t.no, title: t.title, badges, expected, current, check, notes: expected.length || current.length || check.length ? [] : notes, tcs: t.tcs, tcOnly: !!t.tcOnly };
    });

    return {
      title: doc.title, date: doc.date, hasTC: !!tcs, tcCount: tcs ? tcs.length : 0,
      actions, issues, cards,
      summary: tcs ? {
        mismatch: issues.filter((i) => i.source === 'tc').length,
        qa: actions.filter((a) => a.qa).length,
        defects: cards.filter((c) => c.badges.includes('결함')).length,
      } : null,
    };
  }

  return { analyze, parseTC, parseMinutes, compare };
});
