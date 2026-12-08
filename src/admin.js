// 교사 모니터링 페이지: 반별로 학생 보고서를 실시간으로 보고, 다시 작성 허용·삭제·CSV 내려받기, 문항·주제·설정 편집
import { signOut } from 'firebase/auth';
import { collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { ref, getDownloadURL, deleteObject } from 'firebase/storage';
import { auth, db, storage, isAdmin, waitForUser } from './firebaseConfig.js';
import { h, add, errText, loadConfig, normalizeConfig, buildReport, toRec, topicOf, classOf, fileParts, DONE, DRAFT } from './common.js';
import { DEFAULT_QUESTIONS, DEFAULT_TOPICS, DEFAULT_SETTINGS, QUESTION_TYPES } from './defaults.js';
import { isSheetDoc, sheetIdFrom, connectGoogle, savedToken, forgetToken, syncOnce } from './sheetSync.js';

const app = document.getElementById('app');
const T = {
  user: null, cfg: null, tab: 'reports',
  list: [], loaded: false, error: '',
  hidden: new Set(),              // 체크를 끈 반 번호들 (새로 생긴 반은 자동으로 보인다)
  status: new Set([DRAFT, DONE]), // 보여 줄 상태
  query: '', selected: null,      // 선택한 학생 uid
  edit: null,                     // 편집 중인 설정 (문항·주제 탭)
  hashes: new Map(),              // 시트에서 온 보고서 id → sheetHash (바뀐 줄만 다시 쓰려고)
  sheet: { sheetId: '', syncConfig: true, skipApp: true }, // config/sheet: 연동할 스프레드시트
  sync: { busy: false, last: null, result: null, error: '' },
};
let mainEl = null, sideEl = null, infoEl = null, lastShown = '';

async function init() {
  const user = await waitForUser();
  if (!user || !isAdmin(user)) { location.replace('index.html'); return; }
  T.user = user;
  T.cfg = await loadConfig();
  renderShell();
  // 보고서 목록은 실시간으로 받아 온다.
  onSnapshot(collection(db, 'reports'), (snap) => {
    T.list = snap.docs.map((d) => toRec(d.id, d.data()));
    T.hashes = new Map(snap.docs.filter((d) => isSheetDoc(d.id)).map((d) => [d.id, d.data().sheetHash || '']));
    T.loaded = true;
    if (T.tab === 'reports') { renderSide(); renderMain(false); }
  }, (e) => { T.error = adminErr(e); T.loaded = true; if (T.tab === 'reports') { renderSide(); renderMain(false); } });
  // 다른 교사가 문항을 고치면 반영한다.
  onSnapshot(doc(db, 'config', 'main'), (snap) => {
    T.cfg = normalizeConfig(snap.exists() ? snap.data() : null);
    if (T.tab === 'reports') renderMain(true);
  }, () => { });
  // 연동할 스프레드시트 정보
  onSnapshot(doc(db, 'config', 'sheet'), (snap) => {
    T.sheet = { sheetId: '', syncConfig: true, skipApp: true, ...(snap.exists() ? snap.data() : {}) };
    if (T.tab === 'sheet') renderShell();
    refreshSyncViews();
  }, () => { });
}

/* ───────── 틀 ───────── */
function renderShell() {
  app.textContent = '';
  const tab = (id, label) => h('button', {
    role: 'tab', 'aria-selected': String(T.tab === id), text: label,
    onclick: () => { T.tab = id; if (id === 'edit') T.edit = null; renderShell(); }
  });
  add(app, h('div', { class: 'top' }, h('div', { class: 'top-in' },
    h('h1', { text: '교사 모니터링 · ' + T.cfg.settings.title }),
    h('div', { class: 'tabs', role: 'tablist' }, tab('reports', '학생 보고서'), tab('edit', '문항·주제 편집'), tab('sheet', '스프레드시트 연동')),
    syncBadge(),
    h('span', { class: 'who', text: T.user.email }),
    h('a', { class: 'btn sm', href: 'index.html', text: '메인으로' }),
    h('button', { class: 'btn sm', text: '로그아웃', onclick: async () => { await signOut(auth); location.replace('index.html'); } }))));
  if (T.tab === 'edit') { renderEditor(); return; }
  if (T.tab === 'sheet') { renderSheet(); return; }
  sideEl = h('aside', { class: 'tm-side no-print', 'aria-label': '학생 목록' });
  mainEl = h('main', { class: 'tm-main' });
  infoEl = h('aside', { class: 'tm-info no-print', 'aria-label': '선택한 보고서 정보' });
  add(app, h('div', { class: 'tm' }, sideEl, mainEl, infoEl));
  lastShown = '';
  renderSide(); renderMain(true);
}

/* ───────── 왼쪽: 반·상태 필터와 학생 목록 ───────── */
function classList() {
  const m = new Map();
  T.list.forEach((r) => { const no = r.classNo || classOf(r.hakbun); m.set(no, (m.get(no) || 0) + 1); });
  return [...m.entries()].sort((a, b) => (a[0] || 99) - (b[0] || 99)).map(([no, n]) => ({ no, n }));
}
function filtered() {
  const k = T.query.trim();
  return T.list
    .filter((r) => !T.hidden.has(r.classNo || classOf(r.hakbun)))
    .filter((r) => T.status.has(r.status || DRAFT))
    .filter((r) => !k || (r.hakbun + r.name + r.email + topicName(r)).includes(k))
    .sort((a, b) => String(a.hakbun).localeCompare(String(b.hakbun), 'ko', { numeric: true }));
}
function topicName(r) { const t = topicOf(T.cfg, r.answers); return t ? t.name : ''; }

function renderSide() {
  if (!sideEl) return;
  const keep = document.activeElement && document.activeElement.id === 'tm-search';
  sideEl.textContent = '';
  if (T.error) add(sideEl, h('div', { class: 'notice warn', text: T.error }));
  if (!T.loaded) { add(sideEl, h('p', { class: 'summary', text: '불러오는 중…' })); return; }

  const cl = classList();
  const box = h('div', { class: 'checks' }, cl.map((c) => h('label', null,
    h('input', { type: 'checkbox', checked: !T.hidden.has(c.no), onchange: (e) => { e.target.checked ? T.hidden.delete(c.no) : T.hidden.add(c.no); renderSide(); } }),
    c.no ? c.no + '반' : '반 미확인', h('span', { class: 'n', text: c.n }))));
  add(sideEl, h('div', null, h('h3', { text: '반' }),
    h('div', { class: 'linkbtns' },
      h('button', { type: 'button', text: '전체 선택', onclick: () => { T.hidden = new Set(); renderSide(); } }),
      h('button', { type: 'button', text: '전체 해제', onclick: () => { T.hidden = new Set(cl.map((c) => c.no)); renderSide(); } })), box));

  add(sideEl, h('div', null, h('h3', { text: '상태' }), h('div', { class: 'checks' }, [DRAFT, DONE].map((s) => h('label', null,
    h('input', { type: 'checkbox', checked: T.status.has(s), onchange: (e) => { e.target.checked ? T.status.add(s) : T.status.delete(s); renderSide(); } }), s)))));

  const search = h('input', {
    id: 'tm-search', class: 'search', type: 'search', placeholder: '학번, 이름, 주제로 찾기', value: T.query,
    oninput: (e) => { T.query = e.target.value; renderSide(); }
  });
  add(sideEl, search);
  if (keep) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }

  const rows = filtered();
  const done = rows.filter((r) => r.status === DONE).length;
  add(sideEl, h('div', { class: 'summary', text: `${rows.length}명 · 제출 완료 ${done}명 (전체 ${T.list.length}명)` }));
  add(sideEl, h('div', { class: 'items' }, rows.map((r) => h('button', {
    type: 'button', class: 'item' + (T.selected === r.uid ? ' on' : ''),
    onclick: () => { T.selected = r.uid; renderSide(); renderMain(true); }
  },
    h('span', { text: `${r.hakbun || '학번 없음'} ${r.name || r.email}` }),
    h('span', null, isSheetDoc(r.uid) && h('span', { class: 'chip', text: '시트', title: '스프레드시트에서 가져온 응답' }), ' ',
      h('span', { class: 'chip ' + (r.status === DONE ? 'ok' : 'warn'), text: r.status || DRAFT }))))));
  add(sideEl, h('button', { class: 'btn sm', type: 'button', text: '보이는 목록 CSV 내려받기', disabled: !rows.length, onclick: () => downloadCsv(rows) }));
}

/* ───────── 가운데: 보고서, 오른쪽: 정보와 관리 버튼 ───────── */
function renderMain(force) {
  if (!mainEl) return;
  const r = T.list.find((x) => x.uid === T.selected);
  const sig = (r ? JSON.stringify(r) : 'none') + '|' + T.loaded + '|' + T.list.length + '|' + T.error;
  if (!force && sig === lastShown) return;     // 실시간 갱신 때 바뀐 게 없으면 다시 그리지 않는다
  lastShown = sig;
  mainEl.textContent = ''; infoEl.textContent = '';
  if (!r) {
    const msg = !T.loaded ? '불러오는 중…'
      : T.error ? '학생 목록을 불러오지 못했어요. 왼쪽의 오류 메시지를 확인해 주세요.'
        : !T.list.length ? '아직 보고서를 저장한 학생이 없어요. 학생이 저장하면 왼쪽 목록에 바로 나타나요.'
          : '왼쪽 목록에서 학생을 고르면 보고서가 여기에 보여요.';
    add(mainEl, h('div', { class: 'empty-main', text: msg }));
    add(infoEl, [h('h3', { text: '안내' }), h('p', { class: 'summary', text: '학생 목록은 실시간으로 바뀌어요. 학생이 저장하거나 제출하면 바로 반영돼요.' })]);
    return;
  }
  add(mainEl, buildReport(T.cfg, r, { fileLink: (qid) => fileUrl(r.files[qid]) }));

  add(infoEl, h('h3', { text: '학생 정보' }));
  add(infoEl, h('dl', { class: 'kv' },
    h('dt', { text: '이메일' }), h('dd', { text: r.email }),
    isSheetDoc(r.uid) && [h('dt', { text: '출처' }), h('dd', { text: '스프레드시트에서 가져옴' })],
    h('dt', { text: '구글 이름' }), h('dd', { text: r.displayName || '-' }),
    h('dt', { text: '상태' }), h('dd', { text: r.status || DRAFT }),
    h('dt', { text: '최종 저장' }), h('dd', { text: r.saved || '-' }),
    h('dt', { text: '제출 시각' }), h('dd', { text: r.submitted || '-' })));
  const files = Object.entries(r.files || {});
  if (files.length) {
    add(infoEl, h('h3', { text: '제출 파일' }));
    files.forEach(([qid, f]) => {
      const a = h('a', { class: 'btn sm', href: '#', text: f.name + ' 내려받기' });
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        try { window.open(await fileUrl(f), '_blank', 'noopener'); }
        catch (err) { alert('파일을 열지 못했어요: ' + adminErr(err)); }
      });
      add(infoEl, a);
    });
  }
  add(infoEl, h('h3', { text: '관리' }));
  if (r.status === DONE && !isSheetDoc(r.uid)) {
    add(infoEl, h('button', {
      class: 'btn', type: 'button', text: '다시 작성 허용', onclick: async (e) => {
        e.target.disabled = true;
        try { await updateDoc(doc(db, 'reports', r.uid), { status: DRAFT, reopenedAt: serverTimestamp(), reopenedBy: T.user.email }); }
        catch (err) { alert(adminErr(err)); e.target.disabled = false; }
      }
    }));
  }
  add(infoEl, h('button', { class: 'btn', type: 'button', text: '인쇄 / PDF로 저장', onclick: () => window.print() }));
  add(infoEl, h('button', {
    class: 'btn danger', type: 'button', text: '이 보고서 삭제', onclick: async (e) => {
      const who = `${r.hakbun} ${r.name}`.trim() || r.email;
      if (!confirm(`${who} 학생의 보고서와 제출 파일을 모두 삭제할까요?\n삭제하면 되돌릴 수 없어요.`)) return;
      e.target.disabled = true;
      try {
        for (const [, f] of files) { if (!f.path) continue; try { await deleteObject(ref(storage, f.path)); } catch (x) { /* 이미 없음 */ } }
        await deleteDoc(doc(db, 'reports', r.uid));
        T.selected = null; renderSide(); renderMain(true);
      } catch (err) { alert(adminErr(err)); e.target.disabled = false; }
    }
  }));
}

/** 앱에서 올린 파일은 Storage 경로로, 시트에서 가져온 파일은 드라이브 주소로 연다. */
async function fileUrl(f) {
  if (!f) return '';
  if (f.url) return f.url;
  if (!f.path) throw new Error('파일 위치 정보가 없어요.');
  return getDownloadURL(ref(storage, f.path));
}

/* ───────── CSV ───────── */
function downloadCsv(rows) {
  const qs = T.cfg.questions.filter((q) => q.type !== '안내');
  const head = ['학번', '반', '이름', '이메일', '상태', '최종 저장', '제출 시각', ...qs.map((q) => q.id)];
  const lines = [head].concat(rows.map((r) => [r.hakbun, r.classNo || classOf(r.hakbun) || '', r.name, r.email, r.status, r.saved, r.submitted,
  ...qs.map((q) => (q.type === '파일' ? fileParts(r.answers[q.id]).name : (r.answers[q.id] || '')))]));
  const esc = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  // 엑셀에서 한글이 깨지지 않도록 BOM을 붙인다. 수식으로 읽히지 않게 =,+,-,@ 앞에 ' 를 붙인다.
  const csv = '﻿' + lines.map((l) => l.map((v) => esc(/^[=+\-@]/.test(String(v)) ? "'" + v : v)).join(',')).join('\r\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `AI프로젝트보고서_${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ───────── 문항·주제·설정 편집 ───────── */
function renderEditor() {
  if (!T.edit) {
    const c = T.cfg;
    T.edit = {
      settings: { ...c.settings },
      questions: c.questions.map((q) => ({ ...q, options: q.options.join(' | '), origId: q.id })),
      topics: c.topics.map((t) => ({ ...t })),
      msg: '', kind: '',
    };
  }
  const E = T.edit;
  const wrap = h('div', { class: 'ed' });
  add(app, wrap);
  if (T.sheet.sheetId && T.sheet.syncConfig) add(wrap, h('div', { class: 'notice warn', text: "스프레드시트 연동이 켜져 있어서 문항·주제·설정은 시트의 [문항]·[주제]·[설정] 탭을 따라가요. 여기서 고쳐도 시트와 다르면 다음 동기화 때 시트 내용으로 바뀌어요. 시트에서 고치세요." }));
  const answered = new Set();
  T.list.forEach((r) => Object.keys(r.answers || {}).forEach((k) => { if (String(r.answers[k] || '').trim()) answered.add(k); }));

  // 설정
  const s = E.settings;
  add(wrap, h('section', null, h('h2', { text: '기본 설정' }),
    h('div', { class: 'form' },
      h('label', { for: 'set-title', text: '평가 제목' }), h('input', { id: 'set-title', type: 'text', value: s.title, oninput: (e) => { s.title = e.target.value; } }),
      h('label', { for: 'set-notice', text: '안내 문구' }), h('textarea', { id: 'set-notice', rows: 3, value: s.notice, oninput: (e) => { s.notice = e.target.value; } }),
      h('label', { for: 'set-open', text: '작성 받기' }), h('label', null, h('input', { id: 'set-open', type: 'checkbox', checked: s.open, onchange: (e) => { s.open = e.target.checked; } }),
        ' 학생이 작성·제출할 수 있음 (끄면 학생은 보기만 할 수 있어요)'),
      h('label', { for: 'set-basket', text: '이미지 바구니 주소' }), h('input', { id: 'set-basket', type: 'text', value: s.basketUrl, placeholder: 'https://… (비우면 버튼을 숨겨요)', oninput: (e) => { s.basketUrl = e.target.value.trim(); } }))));

  // 주제
  const topicBody = h('tbody');
  const drawTopics = () => {
    topicBody.textContent = '';
    E.topics.forEach((t, i) => add(topicBody, h('tr', null,
      ['model', 'name', 'classes', 'desc'].map((k) => h('td', null, h('input', { type: 'text', value: t[k], 'aria-label': `${i + 1}번 주제 ${k}`, oninput: (e) => { t[k] = e.target.value; } }))),
      h('td', { class: 'ops' }, opsButtons(E.topics, i, drawTopics)))));
  };
  drawTopics();
  add(wrap, h('section', null, h('h2', { text: '주제 후보' }),
    h('p', { class: 'hint', text: "모델은 '이미지', '음성', '포즈'처럼 적어요. 학생 화면에서 모델별로 묶여 보여요. 학생이 이미 고른 주제의 모델·주제 이름을 바꾸면 그 학생은 주제를 다시 골라야 해요." }),
    h('div', { class: 'tbl-wrap' }, h('table', null, h('thead', null, h('tr', null, ['모델', '주제', '클래스 예시', '설명', ''].map((x) => h('th', { text: x })))), topicBody)),
    h('button', { class: 'btn sm', type: 'button', text: '+ 주제 추가', style: 'margin-top:8px', onclick: () => { E.topics.push({ model: '이미지', name: '', classes: '', desc: '' }); drawTopics(); } })));

  // 문항
  const qBody = h('tbody');
  const drawQs = () => {
    qBody.textContent = '';
    E.questions.forEach((q, i) => {
      const tr = h('tr', { class: q.origId && q.id !== q.origId && answered.has(q.origId) ? 'dirty-id' : '' },
        h('td', null, h('input', { type: 'text', value: q.id, 'aria-label': `${i + 1}번 문항 ID`, oninput: (e) => { q.id = e.target.value; tr.className = q.origId && q.id.trim() !== q.origId && answered.has(q.origId) ? 'dirty-id' : ''; } })),
        h('td', null, h('input', { type: 'text', value: q.step, 'aria-label': `${i + 1}번 문항 단계`, oninput: (e) => { q.step = e.target.value; } })),
        h('td', null, h('select', { 'aria-label': `${i + 1}번 문항 유형`, onchange: (e) => { q.type = e.target.value; } },
          QUESTION_TYPES.map((t) => h('option', { value: t, text: t, selected: q.type === t })))),
        h('td', null, h('textarea', { rows: 2, value: q.label, 'aria-label': `${i + 1}번 문항`, oninput: (e) => { q.label = e.target.value; } })),
        h('td', null, h('textarea', { rows: 2, value: q.help, 'aria-label': `${i + 1}번 도움말`, oninput: (e) => { q.help = e.target.value; } })),
        h('td', null, h('textarea', { rows: 2, value: q.options, 'aria-label': `${i + 1}번 옵션`, oninput: (e) => { q.options = e.target.value; } })),
        h('td', { class: 'c' }, h('input', { type: 'checkbox', checked: q.required, 'aria-label': `${i + 1}번 필수`, onchange: (e) => { q.required = e.target.checked; } })),
        h('td', null, h('input', { type: 'number', min: 0, value: q.min || '', style: 'width:64px', 'aria-label': `${i + 1}번 최소 분량`, oninput: (e) => { q.min = parseInt(e.target.value, 10) || 0; } })),
        h('td', { class: 'ops' }, opsButtons(E.questions, i, drawQs)));
      add(qBody, tr);
    });
  };
  drawQs();
  add(wrap, h('section', null, h('h2', { text: '문항' }),
    h('p', { class: 'hint', text: "같은 단계 이름끼리 한 화면에 묶여요. 옵션은 | 로 구분해요(표·테스트: 열 이름, 선택: 보기, 파일: 확장자, 링크: 버튼 이름 | 주소, 안내: 그림:스크래치확장 | 버튼 이름 | 주소). 최소 분량은 서술은 글자 수, 표·테스트는 줄 수예요. 학생 답이 있는 문항의 ID를 바꾸면 기존 답이 보이지 않으니 주의하세요(노란 칸)." }),
    h('div', { class: 'tbl-wrap' }, h('table', null, h('thead', null, h('tr', null, ['ID', '단계', '유형', '문항', '도움말', '옵션', '필수', '최소', ''].map((x) => h('th', { text: x })))), qBody)),
    h('button', { class: 'btn sm', type: 'button', text: '+ 문항 추가', style: 'margin-top:8px', onclick: () => { E.questions.push({ id: '', step: E.questions.length ? E.questions[E.questions.length - 1].step : '1. 학습 모델 설계', type: '서술', label: '', help: '', options: '', required: true, min: 0 }); drawQs(); } })));

  const msg = h('span', { class: 'msg ' + E.kind, text: E.msg || '저장하기 전까지는 학생 화면에 반영되지 않아요.' });
  add(wrap, h('div', { class: 'bar' }, msg,
    h('button', {
      class: 'btn', type: 'button', text: '기본값 불러오기', onclick: () => {
        if (!confirm('문항·주제·설정을 처음 기본값으로 바꿀까요? (저장을 눌러야 반영돼요)')) return;
        T.edit = {
          settings: { ...DEFAULT_SETTINGS },
          questions: DEFAULT_QUESTIONS.map((q) => ({ ...q, options: q.options.join(' | '), origId: q.id })),
          topics: DEFAULT_TOPICS.map((t) => ({ ...t })), msg: '기본값을 불러왔어요. 저장을 눌러야 반영돼요.', kind: '',
        };
        renderShell();
      }
    }),
    h('button', { class: 'btn', type: 'button', text: '되돌리기', onclick: () => { T.edit = null; renderShell(); } }),
    h('button', {
      class: 'btn pri', type: 'button', text: '저장', onclick: async (e) => {
        const err = validate(E);
        if (err) { msg.className = 'msg bad'; msg.textContent = err; return; }
        e.target.disabled = true; msg.className = 'msg'; msg.textContent = '저장하는 중…';
        try {
          const data = {
            settings: { title: s.title.trim(), notice: s.notice.trim(), open: !!s.open, basketUrl: s.basketUrl.trim() },
            topics: E.topics.filter((t) => t.model.trim() && t.name.trim()).map((t) => ({ model: t.model.trim(), name: t.name.trim(), classes: t.classes.trim(), desc: t.desc.trim() })),
            questions: E.questions.map((q) => ({
              id: q.id.trim(), step: q.step.trim(), type: q.type, label: q.label.trim(), help: q.help.trim(),
              options: String(q.options).split('|').map((x) => x.trim()).filter(Boolean), required: q.type !== '안내' && !!q.required, min: q.min || 0,
            })),
            updatedAt: serverTimestamp(), updatedBy: T.user.email,
          };
          await setDoc(doc(db, 'config', 'main'), data);
          T.cfg = normalizeConfig(data);
          E.questions.forEach((q) => { q.origId = q.id.trim(); });
          E.msg = '저장했어요. 학생이 화면을 새로 열면 바로 반영돼요.'; E.kind = 'good';
          msg.className = 'msg good'; msg.textContent = E.msg;
        } catch (err2) { msg.className = 'msg bad'; msg.textContent = '저장하지 못했어요: ' + adminErr(err2); }
        e.target.disabled = false;
      }
    })));
}

function opsButtons(arr, i, redraw) {
  return [
    h('button', { type: 'button', text: '↑', 'aria-label': '위로', disabled: i === 0, onclick: () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; redraw(); } }),
    h('button', { type: 'button', text: '↓', 'aria-label': '아래로', disabled: i === arr.length - 1, onclick: () => { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; redraw(); } }),
    h('button', { type: 'button', text: '삭제', onclick: () => { arr.splice(i, 1); redraw(); } }),
  ];
}

function validate(E) {
  const ids = new Set();
  for (const [i, q] of E.questions.entries()) {
    const id = q.id.trim();
    if (!id) return `${i + 1}번째 문항의 ID가 비어 있어요.`;
    if (ids.has(id)) return `문항 ID '${id}'가 두 번 있어요. ID는 서로 달라야 해요.`;
    if (/[.~*/[\]]/.test(id)) return `문항 ID '${id}'에는 . ~ * / [ ] 를 쓸 수 없어요.`;
    ids.add(id);
    if (!q.label.trim() && q.type !== '안내') return `'${id}' 문항의 내용이 비어 있어요.`;
    if (!q.step.trim()) return `'${id}' 문항의 단계가 비어 있어요.`;
  }
  if (!E.questions.length) return '문항이 하나도 없어요.';
  if (!E.questions.some((q) => q.type === '주제선택')) return "'주제선택' 유형 문항이 하나 있어야 해요.";
  if (E.settings.basketUrl && !/^https:\/\/\S+$/.test(E.settings.basketUrl)) return '이미지 바구니 주소는 https:// 로 시작해야 해요.';
  if (!E.topics.some((t) => t.model.trim() && t.name.trim())) return '주제가 하나도 없어요.';
  return '';
}

/* ───────── 스프레드시트 연동 (버튼을 누를 때마다 시트를 읽어 Firestore와 맞춘다) ───────── */
async function syncNow() {
  const S = T.sync;
  if (S.busy) return;
  if (!T.sheet.sheetId) { T.tab = 'sheet'; renderShell(); return; }
  S.busy = true; S.error = ''; refreshSyncViews();
  try {
    // 구글 연결이 없거나 끝났으면 먼저 연결한다 (버튼을 누른 순간이어야 팝업이 열린다).
    const token = savedToken() || await connectGoogle(auth);
    // 기존 보고서를 먼저 받아야 바뀐 줄만 쓸 수 있다.
    while (!T.loaded) await new Promise((r) => setTimeout(r, 300));
    const appEmails = new Set(T.list.filter((r) => !isSheetDoc(r.uid)).map((r) => String(r.email).toLowerCase()));
    const res = await syncOnce(db, { ...T.sheet, token, cfg: T.cfg, appEmails, existing: T.hashes, by: T.user.email });
    if (res.cfg) T.cfg = res.cfg;
    S.result = res; S.last = new Date();
  } catch (err) {
    S.error = adminErr(err);
  }
  S.busy = false; refreshSyncViews();
  if (T.tab === 'sheet') renderShell();
}
function syncText() {
  const S = T.sync;
  if (!T.sheet.sheetId) return ['스프레드시트 연결 안 함', ''];
  if (S.busy) return ['시트 읽는 중…', ''];
  if (S.error) return ['시트 가져오기 실패 · 다시 누르기', 'bad'];
  if (S.last) return [`시트에서 가져오기 · ${S.last.toTimeString().slice(0, 5)}에 확인함`, 'ok'];
  return ['시트에서 가져오기', 'warn'];
}
function syncBadge() {
  const [text, kind] = syncText();
  return h('button', { type: 'button', class: 'chip sync-badge ' + kind, text, title: '스프레드시트를 지금 읽어서 학생 응답을 맞춰요', onclick: () => syncNow() });
}
function refreshSyncViews() {
  document.querySelectorAll('.sync-badge').forEach((el) => { const [text, kind] = syncText(); el.textContent = text; el.className = 'chip sync-badge ' + kind; });
  if (T.tab === 'sheet') { const box = document.getElementById('sync-status'); if (box) box.replaceWith(syncStatus()); }
}
function syncStatus() {
  const S = T.sync, R = S.result;
  return h('dl', { id: 'sync-status', class: 'kv' },
    h('dt', { text: '상태' }), h('dd', { text: S.busy ? '시트 읽는 중…' : S.last ? `${S.last.toTimeString().slice(0, 8)}에 가져왔어요` : '아직 가져오지 않았어요' }),
    S.error && [h('dt', { text: '오류' }), h('dd', { class: 'bad', text: S.error })],
    R && [h('dt', { text: '시트 응답' }), h('dd', { text: `${R.total}명${R.skipped ? ` (앱에서 쓴 ${R.skipped}명 제외)` : ''}` })],
    R && [h('dt', { text: '지난 가져오기' }), h('dd', { text: `새로 쓰거나 바뀐 보고서 ${R.written}개 · 시트에서 사라져 지운 보고서 ${R.deleted}개` })],
    R && R.missing.length > 0 && [h('dt', { text: '시트에 없는 문항' }), h('dd', { text: R.missing.join(', ') })],
    R && R.unknown.length > 0 && [h('dt', { text: '문항에 없는 열' }), h('dd', { text: R.unknown.join(', ') + ' (답은 저장되지만 보고서에는 보이지 않아요)' })]);
}
function renderSheet() {
  const P = { ...T.sheet };
  const wrap = h('div', { class: 'ed' });
  add(app, wrap);
  const msg = h('span', { class: 'msg', text: '' });
  const urlIn = h('input', { id: 'sheet-url', type: 'text', value: P.sheetId ? `https://docs.google.com/spreadsheets/d/${P.sheetId}/edit` : '', placeholder: 'https://docs.google.com/spreadsheets/d/…' });
  const cfgIn = h('input', { id: 'sheet-cfg', type: 'checkbox', checked: P.syncConfig });
  const skipIn = h('input', { id: 'sheet-skip', type: 'checkbox', checked: P.skipApp });

  add(wrap, h('section', null, h('h2', { text: '스프레드시트 연동' }),
    h('p', { class: 'hint', text: "[시트에서 가져오기]를 누를 때마다 스프레드시트를 직접 읽어서, [응답] 탭의 학생 응답을 Firestore에 맞춰요. (위쪽의 같은 버튼으로도 할 수 있어요.) 바뀐 줄만 다시 쓰고, 시트에서 지운 줄은 여기서도 지워요. 가져온 보고서는 학생 목록에 '시트' 표시가 붙어요." }),
    h('div', { class: 'form' },
      h('label', { for: 'sheet-url', text: '스프레드시트 주소' }), urlIn,
      h('label', { for: 'sheet-cfg', text: '문항 맞추기' }), h('label', null, cfgIn, ' 문항·주제·설정도 시트의 [문항]·[주제]·[설정] 탭을 따라가기'),
      h('label', { for: 'sheet-skip', text: '겹치는 학생' }), h('label', null, skipIn, ' 이 앱에서 이미 보고서를 쓴 학생(같은 이메일)은 시트 응답을 가져오지 않기')),
    h('div', { class: 'bar' }, msg,
      P.sheetId && h('button', {
        class: 'btn', type: 'button', text: '연동 끊기', onclick: async () => {
          if (!confirm('스프레드시트 연동을 끊을까요? 이미 가져온 보고서는 그대로 남아요.')) return;
          try { await setDoc(doc(db, 'config', 'sheet'), { sheetId: '', syncConfig: P.syncConfig, skipApp: P.skipApp, updatedAt: serverTimestamp(), updatedBy: T.user.email }); }
          catch (err) { msg.className = 'msg bad'; msg.textContent = adminErr(err); }
        }
      }),
      h('button', {
        class: 'btn pri', type: 'button', text: '저장', onclick: async () => {
          const id = sheetIdFrom(urlIn.value);
          if (!id) { msg.className = 'msg bad'; msg.textContent = '스프레드시트 주소를 확인해 주세요.'; return; }
          msg.className = 'msg'; msg.textContent = '저장하는 중…';
          try {
            await setDoc(doc(db, 'config', 'sheet'), { sheetId: id, syncConfig: cfgIn.checked, skipApp: skipIn.checked, updatedAt: serverTimestamp(), updatedBy: T.user.email });
            msg.className = 'msg good'; msg.textContent = '저장했어요.';
          } catch (err) { msg.className = 'msg bad'; msg.textContent = '저장하지 못했어요: ' + adminErr(err); }
        }
      }))));

  add(wrap, h('section', null, h('h2', { text: '시트에서 가져오기' }),
    h('p', { class: 'hint', text: '처음 누르면 구글 계정 창이 떠요. 교사 계정으로 "스프레드시트 보기"를 허용하면 돼요(시트를 볼 수 있는 계정이어야 해요). 허용은 약 1시간 동안 기억하고, 그 뒤에 누르면 다시 물어봐요.' }),
    syncStatus(),
    h('div', { class: 'bar' },
      h('span', { class: 'msg' }),
      savedToken() && h('button', { class: 'btn', type: 'button', text: '구글 연결 해제', onclick: () => { forgetToken(); renderShell(); } }),
      h('button', { class: 'btn pri', type: 'button', text: T.sync.busy ? '읽는 중…' : '시트에서 가져오기', disabled: !T.sheet.sheetId || T.sync.busy, onclick: () => syncNow() }))));
}

/** 교사 화면용 오류 문구: 권한 오류는 보안 규칙의 교사 UID를 먼저 의심한다. */
function adminErr(e) {
  if (e && e.code === 'permission-denied') return `권한이 없어요. Firebase 콘솔 → Firestore → 규칙에 게시된 firestore.rules의 isAdmin() 안에 이 계정의 UID(${T.user ? T.user.uid : '?'})가 들어 있는지 확인하고 다시 게시해 주세요.`;
  return errText(e);
}

init();