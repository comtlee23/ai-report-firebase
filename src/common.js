// 학생 페이지와 교사 페이지가 함께 쓰는 도우미: 화면 요소 만들기, 문항 판정, 보고서 그리기
import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebaseConfig.js';
import { SB3 } from './sb3.js';
import { DEFAULT_QUESTIONS, DEFAULT_TOPICS, DEFAULT_SETTINGS } from './defaults.js';
import scratchExtPic from './assets/scratch-ext.webp';
import basketLogo from './assets/basket-logo.webp';

export const DONE = '제출 완료';
export const DRAFT = '작성 중';
export { SB3 };

/* ───────── 화면 요소 ───────── */
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') e[k] = v;
    else e.setAttribute(k, v);
  }
  kids.forEach((c) => add(e, c));
  return e;
}
export function add(e, c) {
  if (c == null || c === false) return;
  if (Array.isArray(c)) { c.forEach((x) => add(e, x)); return; }
  e.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
}
export function errText(e) {
  const code = e && e.code;
  if (code === 'permission-denied' || code === 'storage/unauthorized') return '권한이 없어요. 이미 최종 제출했거나, 학교 계정이 아닐 수 있어요.';
  if (code === 'unavailable' || code === 'storage/retry-limit-exceeded') return '인터넷 연결이 불안정해요. 잠시 뒤 다시 시도해 주세요.';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return '로그인 창이 닫혔어요. 다시 시도해 주세요.';
  if (code === 'auth/popup-blocked') return '팝업이 차단됐어요. 주소창 오른쪽에서 팝업을 허용한 뒤 다시 눌러 주세요.';
  return String((e && e.message) || e).replace(/^Error:\s*/, '').replace(/^FirebaseError:\s*/, '');
}

/* ───────── 시간 ───────── */
export function fmtTime(t) {
  if (!t) return '';
  const d = typeof t.toDate === 'function' ? t.toDate() : (t instanceof Date ? t : new Date(t));
  if (isNaN(d)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* ───────── 설정 불러오기 ───────── */
/** Firestore의 config/main 을 읽고, 없거나 빠진 항목은 기본값으로 채운다. */
export async function loadConfig() {
  let saved = null;
  try {
    const snap = await getDoc(doc(db, 'config', 'main'));
    if (snap.exists()) saved = snap.data();
  } catch (e) { /* 읽지 못하면 기본값 */ }
  return normalizeConfig(saved);
}
export function normalizeConfig(saved) {
  const s = saved || {};
  const questions = (Array.isArray(s.questions) && s.questions.length ? s.questions : DEFAULT_QUESTIONS).map(normQ);
  const topics = (Array.isArray(s.topics) && s.topics.length ? s.topics : DEFAULT_TOPICS)
    .filter((t) => t && t.model && t.name)
    .map((t) => ({ model: String(t.model).trim(), name: String(t.name).trim(), classes: String(t.classes || '').trim(), desc: String(t.desc || '').trim() }));
  const settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
  settings.open = settings.open !== false;
  if (!/^https:\/\/\S+$/.test(settings.basketUrl || '')) settings.basketUrl = '';
  return { questions, topics, settings };
}
function normQ(q) {
  const type = String(q.type || '서술').trim();
  return {
    id: String(q.id || '').trim(), step: String(q.step || '기타').trim() || '기타', type,
    label: String(q.label || '').trim(), help: String(q.help || '').trim(),
    options: (Array.isArray(q.options) ? q.options : String(q.options || '').split('|')).map((x) => String(x).trim()).filter(Boolean),
    required: type !== '안내' && q.required !== false, min: parseInt(q.min, 10) || 0,
  };
}

/* ───────── 답안 판정 ───────── */
/* 표 답안은 "칸 | 칸" 줄바꿈 형식의 글자로 저장한다 (CSV로 내려받아도 읽기 쉽게). */
export function parseTable(str, n) {
  return String(str || '').split('\n').filter((l) => l.trim()).map((l) => {
    const c = l.split(' | ');
    while (c.length < n) c.push('');
    return c.slice(0, n).map((x) => x.trim());
  });
}
export function serializeTable(rows) {
  return rows.filter((r) => r.some((c) => c.trim()))
    .map((r) => r.map((c) => c.replace(/\|/g, '/').replace(/\s+/g, ' ').trim()).join(' | '))
    .join('\n');
}
export function cols(q) { return q.options.length ? q.options : ['내용']; }
export function norm(s) { return String(s).replace(/\s+/g, '').toLowerCase(); }
export function fullRows(q, v) { return parseTable(v, cols(q).length).filter((r) => r.every((c) => c)); }
export function accuracy(q, v) {
  const rows = fullRows(q, v), n = cols(q).length;
  const ok = rows.filter((r) => norm(r[n - 2]) === norm(r[n - 1])).length;
  return { total: rows.length, ok, pct: rows.length ? Math.round(ok / rows.length * 100) : 0 };
}
export function topicOf(cfg, answers) {
  const q = cfg.questions.find((x) => x.type === '주제선택');
  const v = q ? (answers[q.id] || '') : '';
  return cfg.topics.find((t) => t.model + ' · ' + t.name === v) || null;
}
export function fill(cfg, text, answers) {
  const t = topicOf(cfg, answers);
  return String(text || '').replace(/\{모델\}/g, t ? t.model : '내가 고른');
}
export function isFilled(q, answers) {
  const v = String(answers[q.id] || '').trim();
  if (q.type === '표' || q.type === '테스트') return fullRows(q, v).length >= Math.max(1, q.min);
  if (q.type === '서술') return v.length >= Math.max(1, q.min);
  if (q.type === '링크') return /^https?:\/\/\S+$/.test(v);
  if (q.type === '안내') return true;
  return v.length > 0;
}
export function stepNames(cfg) {
  const out = [];
  cfg.questions.forEach((q) => { if (!out.includes(q.step)) out.push(q.step); });
  return out;
}
export function stepQs(cfg, name) { return cfg.questions.filter((q) => q.step === name); }
export function missingList(cfg, rec) {
  const out = [];
  if (!String(rec.hakbun || '').trim() || !String(rec.name || '').trim()) out.push({ step: 0, label: '학번과 이름' });
  stepNames(cfg).forEach((name, i) => {
    stepQs(cfg, name).forEach((q) => {
      if (q.required && !isFilled(q, rec.answers)) out.push({ step: i + 1, label: name + ' ▸ ' + q.id });
    });
  });
  return out;
}
/** 학번(예: 20315)에서 반을 읽는다. 다섯 자리가 아니면 0(반 미확인). */
export function classOf(hakbun) {
  const m = /^\s*(\d)(\d{2})(\d{2})\s*$/.exec(String(hakbun || ''));
  return m ? parseInt(m[2], 10) : 0;
}

/* 파일 문항: answers 에는 "파일 이름 | 올린 시각", files 에는 Storage 경로가 들어 있다. */
export function fileParts(v) { const p = String(v || '').split(' | '); return { name: p[0] || '', time: p[1] || '' }; }
export function fileExts(q) {
  const l = q.options.map((x) => x.replace(/^\./, '').toLowerCase()).filter(Boolean);
  return l.length ? l : ['sb3'];
}

/* ───────── 안내 카드 ───────── */
const PICS = { '스크래치확장': { src: scratchExtPic, alt: '스크래치 확장 기능 고르기: 이미지·음성 모델은 TM2Scratch, 포즈 모델은 TMPose2Scratch' } };
export const BUILTIN_INFO = {
  id: '스크래치 안내', type: '안내', label: '스크래치에서 내 모델에 맞는 확장 기능을 골라 프로그램을 만들어요.',
  help: '이미지·음성 모델은 TM2Scratch, 포즈 모델은 TMPose2Scratch를 고르세요.',
  options: ['그림:스크래치확장', '스크래치 바로 가기', 'https://stretch3.champierre.com/'], required: false, min: 0,
};
export function basketInfo(url) {
  return {
    id: '이미지 바구니', type: '안내', label: "이미지 데이터는 '이미지 바구니'로 모아요.",
    help: '구글 이미지에서 사진을 복사해 붙여 넣고, 클래스별 드라이브 폴더에 한 번에 올릴 수 있어요.',
    options: ['이미지 바구니 바로 가기', url], logo: basketLogo, required: false, min: 0,
  };
}
export function infoCard(cfg, q, answers) {
  let pic = null; const links = []; const opts = q.options.slice();
  if (opts.length && /^그림:/.test(opts[0])) pic = PICS[opts.shift().slice(3).trim()] || null;
  for (let i = 0; i + 1 < opts.length; i += 2) if (/^https?:\/\/\S+$/.test(opts[i + 1])) links.push([opts[i], opts[i + 1]]);
  return h('div', { class: 'q info' },
    h('p', { class: 'q-label', text: fill(cfg, q.label, answers) }),
    q.help && h('p', { class: 'q-help', text: fill(cfg, q.help, answers) }),
    h('div', { class: 'info-body' },
      pic && h('img', { class: 'info-pic', src: pic.src, alt: pic.alt, width: 1014, height: 596 }),
      links.length && h('div', { class: 'info-links' }, links.map((l) => q.logo
        ? h('a', { class: 'btn go logo-go', href: l[1], target: '_blank', rel: 'noopener noreferrer', 'aria-label': l[0] },
          h('img', { src: q.logo, alt: '', width: 435, height: 120 }), h('span', { text: '바로 가기 ↗' }))
        : h('a', { class: 'btn go', href: l[1], target: '_blank', rel: 'noopener noreferrer', text: l[0] + ' ↗' })))));
}

/* ───────── 스크래치 코드를 블록 그림으로 ───────── */
// 블록 그림 도구는 크기가 커서 처음 필요할 때 불러온다.
let sbReady = null;
function loadBlocks() {
  if (!sbReady) {
    sbReady = Promise.all([import('scratchblocks'), import('./sb-ko.json')]).then(([m, ko]) => {
      const sb = m.default || m;
      sb.loadLanguages({ ko: ko.default || ko });
      return sb;
    });
  }
  return sbReady;
}
/** 저장된 코드 글 → 스프라이트별 블록 그림. 그리지 못한 스크립트는 글 그대로 둔다. */
export function codeView(text) {
  const box = h('div', { class: 'code-view' }), slots = [];
  SB3.fromText(text).forEach((sp) => {
    add(box, h('h5', { text: sp.name }));
    sp.code.split(/\n\s*\n/).forEach((script) => {
      const el = h('div', { class: 'code-script' }, h('pre', { text: script }));
      slots.push([el, script]);
      add(box, el);
    });
  });
  loadBlocks().then((sb) => {
    slots.forEach(([el, script]) => {
      try {
        const svg = sb.render(sb.parse(script, { languages: ['en', 'ko'] }), { style: 'scratch3', scale: 0.7 });
        el.textContent = '';
        el.appendChild(svg);
      } catch (e) { /* 이 스크립트는 글로 둔다 */ }
    });
  }).catch(() => { /* 글로 둔다 */ });
  return box;
}

/* ───────── 보고서 ───────── */
/**
 * 답안으로 보고서 문서를 만든다.
 * opts.fileLink(qid) 가 있으면 파일 이름을 내려받기 링크로 바꾼다 (교사 페이지).
 */
export function buildReport(cfg, rec, opts = {}) {
  const a = rec.answers || {}, t = topicOf(cfg, a);
  const rep = h('div', { class: 'report' },
    h('div', { class: 'r-kicker', text: '인공지능과 미래사회 · 수행평가 보고서' }),
    h('h2', { text: cfg.settings.title }),
    h('table', { class: 'r-info' },
      h('tr', null, h('th', { text: '학번' }), h('td', { text: rec.hakbun || '-' }), h('th', { text: '이름' }), h('td', { text: rec.name || '-' })),
      h('tr', null, h('th', { text: '주제' }), h('td', { text: t ? t.name : '-' }), h('th', { text: '모델 종류' }), h('td', { text: t ? t.model + ' 모델' : '-' })),
      h('tr', null, h('th', { text: '상태' }), h('td', { text: rec.status || '작성 전' }),
        h('th', { text: rec.status === DONE ? '제출 시각' : '최종 저장' }), h('td', { text: (rec.status === DONE ? rec.submitted : rec.saved) || '-' }))));

  const seen = [];
  cfg.questions.forEach((q) => {
    if (!seen.includes(q.step)) { seen.push(q.step); add(rep, h('h3', { text: q.step })); }
    if (q.type === '주제선택' || q.type === '안내') return;
    const v = String(a[q.id] || '').trim();
    if (!v && !q.required) return;
    add(rep, h('h4', { text: fill(cfg, q.label, a) }));
    if (!v) { add(rep, h('p', { class: 'empty', text: '(아직 작성하지 않음)' })); return; }
    if (q.type === '표' || q.type === '테스트') {
      const c = cols(q), isTest = q.type === '테스트', rows = parseTable(v, c.length);
      add(rep, h('table', { class: 'out' },
        h('thead', null, h('tr', null, c.map((n) => h('th', { text: n })), isTest && h('th', { text: '결과' }))),
        h('tbody', null, rows.map((r) => {
          const full = r.every((x) => x), ok = norm(r[c.length - 2]) === norm(r[c.length - 1]);
          return h('tr', null, r.map((x) => h('td', { text: x })), isTest && h('td', { class: 'c', text: full ? (ok ? '○' : '✕') : '' }));
        }))));
      if (isTest) { const ac = accuracy(q, v); add(rep, h('div', { class: 'r-acc', text: `정확도 ${ac.pct}% (${ac.total}개 중 ${ac.ok}개 맞음)` })); }
    } else if (q.type === '파일') {
      const f = fileParts(v), when = f.time ? ` (제출 ${f.time.slice(0, 16)})` : '';
      const p = h('p', null, f.name, when);
      add(rep, p);
      if (opts.fileLink && rec.files && rec.files[q.id]) {
        opts.fileLink(q.id).then((url) => {
          if (!url) return;
          p.textContent = '';
          add(p, [h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: f.name }), when]);
        }).catch(() => {});
      }
      const code = rec.code && rec.code[q.id];
      if (code) add(rep, codeView(code));
      else if (/\.sb3$/i.test(f.name)) add(rep, h('p', { class: 'empty', text: '(파일 속 코드를 읽지 못했습니다. 파일을 직접 열어 확인하세요.)' }));
    } else if (q.type === '링크' && /^https?:\/\/\S+$/.test(v)) {
      add(rep, h('p', null, h('a', { href: v, target: '_blank', rel: 'noopener noreferrer', text: v })));
    } else {
      add(rep, h('p', { text: v }));
    }
  });
  return rep;
}

/** Firestore 문서 → 화면에서 쓰는 보고서 객체 */
export function toRec(id, d) {
  d = d || {};
  return {
    uid: id, email: d.email || '', displayName: d.displayName || '',
    hakbun: d.hakbun || '', name: d.name || '', classNo: d.classNo || classOf(d.hakbun),
    status: d.status || '', saved: fmtTime(d.savedAt), submitted: fmtTime(d.submittedAt),
    savedMs: d.savedAt && d.savedAt.toMillis ? d.savedAt.toMillis() : 0,
    answers: { ...(d.answers || {}) }, code: { ...(d.code || {}) }, files: { ...(d.files || {}) },
  };
}
