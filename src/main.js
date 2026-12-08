// 학생 페이지: 단계별 문항 작성 → 자동 저장(Firestore) → 스크래치 파일 제출(Storage) → 보고서 확인·최종 제출
import { signOut } from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, deleteObject } from 'firebase/storage';
import { auth, db, storage, isAdmin, isAllowedUser, waitForUser } from './firebaseConfig.js';
import {
  h, add, errText, fmtTime, loadConfig, parseTable, serializeTable, cols, norm, accuracy, topicOf, fill,
  isFilled, stepNames, stepQs, missingList, classOf, fileParts, fileExts, infoCard, BUILTIN_INFO, basketInfo,
  codeView, buildReport, toRec, SB3, DONE, DRAFT,
} from './common.js';

const app = document.getElementById('app');
const MAX_MB = 10;
let S = null;                      // 화면 상태
let saveTimer = null, backupTimer = null, saving = false, saveAgain = false;

const cfgQs = (name) => stepQs(S.cfg, name);
const locked = () => S.rec.status === DONE || !S.cfg.settings.open;
const reportRef = () => doc(db, 'reports', S.user.uid);
const fileIds = () => S.cfg.questions.filter((q) => q.type === '파일').map((q) => q.id);

/* ───────── 저장 ───────── */
const backupKey = () => 'ai-report:' + S.user.uid;
function writeBackup() {
  try { localStorage.setItem(backupKey(), JSON.stringify({ hakbun: S.rec.hakbun, name: S.rec.name, answers: S.rec.answers })); } catch (e) { /* 저장 공간 없음 */ }
}
function clearBackup() { try { localStorage.removeItem(backupKey()); } catch (e) { /* 무시 */ } }
function readBackup() { try { return JSON.parse(localStorage.getItem(backupKey()) || 'null'); } catch (e) { return null; } }

function changed() {
  if (locked()) return;
  S.dirty = true;
  setChip('warn', '저장 안 됨');
  clearTimeout(backupTimer); backupTimer = setTimeout(writeBackup, 400);
  clearTimeout(saveTimer); saveTimer = setTimeout(() => save(false), 15000 + Math.random() * 5000);
  refreshSteps();
}
function setChip(kind, text) {
  const c = document.getElementById('chip');
  if (c) { c.className = 'chip ' + kind; c.textContent = text; }
  S.chip = [kind, text];
}

/** 학생이 쓰는 칸만 모아 저장한다. 파일 칸은 파일을 올릴 때만 바뀐다. */
function payload(finalSubmit) {
  const answers = {};
  const skip = fileIds();
  S.cfg.questions.forEach((q) => {
    if (q.type === '안내' || skip.includes(q.id)) return;
    answers[q.id] = String(S.rec.answers[q.id] ?? '').slice(0, 3000);
  });
  const hakbun = S.rec.hakbun.trim().slice(0, 20);
  const data = {
    uid: S.user.uid, email: S.user.email, displayName: S.user.displayName || '',
    hakbun, name: S.rec.name.trim().slice(0, 30), classNo: classOf(hakbun),
    status: finalSubmit ? DONE : DRAFT, answers, savedAt: serverTimestamp(),
  };
  if (finalSubmit) data.submittedAt = serverTimestamp();
  if (!S.exists) data.createdAt = serverTimestamp();
  return data;
}

async function save(finalSubmit, manual) {
  if (locked()) return false;
  if (saving) { saveAgain = true; return false; }
  if (!finalSubmit && !S.dirty) return true;
  if (finalSubmit) {
    const miss = missingList(S.cfg, S.rec);
    if (miss.length) { S.error = '아직 완성하지 않은 필수 문항이 있어요: ' + miss.map((m) => m.label).join(', '); render(); return false; }
  }
  saving = true; clearTimeout(saveTimer);
  setChip('', '저장하는 중…');
  const snapshot = JSON.stringify(S.rec.answers) + S.rec.hakbun + S.rec.name;
  try {
    await setDoc(reportRef(), payload(finalSubmit), { merge: true });
    S.exists = true;
    saving = false;
    const now = fmtTime(new Date());
    S.rec.status = finalSubmit ? DONE : DRAFT; S.rec.saved = now;
    if (finalSubmit) S.rec.submitted = now;
    const same = snapshot === JSON.stringify(S.rec.answers) + S.rec.hakbun + S.rec.name;
    if (same) { S.dirty = false; clearBackup(); setChip('ok', '저장됨 ' + now.slice(11, 16)); }
    if (!same || saveAgain) { saveAgain = false; if (!finalSubmit) changed(); }
    return true;
  } catch (e) {
    saving = false; saveAgain = false;
    // 이미 제출된 보고서인지 서버에서 다시 확인한다.
    let submitted = false;
    try { const snap = await getDoc(reportRef()); submitted = snap.exists() && snap.data().status === DONE; } catch (x) { /* 무시 */ }
    const msg = submitted ? '이미 최종 제출한 보고서예요. 수정하려면 선생님께 말씀드리세요.' : errText(e);
    if (submitted) { S.rec.status = DONE; S.dirty = false; clearBackup(); }
    if (manual || finalSubmit || submitted) { S.chip = ['bad', '저장 실패']; S.error = msg; render(); }
    else {
      setChip('bad', '저장 실패 · 곧 다시 시도');
      clearTimeout(saveTimer); saveTimer = setTimeout(() => save(false), 20000);
    }
    return false;
  }
}
window.addEventListener('beforeunload', (e) => {
  if (S && S.dirty) { writeBackup(); e.preventDefault(); e.returnValue = ''; }
});

/* ───────── 시작 ───────── */
async function init() {
  const user = await waitForUser();
  if (!user) { location.replace('index.html'); return; }
  if (!isAllowedUser(user)) {
    await signOut(auth);
    location.replace('index.html');
    return;
  }
  try {
    const [cfg, snap] = await Promise.all([loadConfig(), getDoc(doc(db, 'reports', user.uid))]);
    const rec = toRec(user.uid, snap.exists() ? snap.data() : null);
    S = { user, cfg, rec, exists: snap.exists(), isTeacher: isAdmin(user), step: 0, dirty: false, chip: ['', ''] };
  } catch (e) {
    app.textContent = '';
    add(app, h('div', { class: 'center' }, h('b', { text: '화면을 불러오지 못했어요.' }), errText(e)));
    return;
  }
  S.cfg.questions.forEach((q) => { if (S.rec.answers[q.id] == null) S.rec.answers[q.id] = ''; });
  const b = readBackup();
  if (b && !locked()) {
    S.rec.hakbun = b.hakbun || S.rec.hakbun; S.rec.name = b.name || S.rec.name;
    const skip = fileIds();
    for (const k in b.answers) if (k in S.rec.answers && !skip.includes(k)) S.rec.answers[k] = b.answers[k];
    S.restored = true; S.dirty = true;
    saveTimer = setTimeout(() => save(false), 3000);
  }
  const steps = stepNames(S.cfg);
  if (locked()) S.step = steps.length + 1;
  else if (S.rec.hakbun && S.rec.name) {
    S.step = steps.length + 1;   // 이어쓰기: 아직 덜 쓴 첫 단계로 이동
    for (let i = 0; i < steps.length; i++) {
      if (cfgQs(steps[i]).some((q) => q.required && !isFilled(q, S.rec.answers))) { S.step = i + 1; break; }
    }
  }
  S.chip = S.dirty ? ['warn', '저장 안 됨'] : (S.rec.saved ? ['ok', '저장됨'] : ['', '새 보고서']);
  render();
}

/* ───────── 화면 그리기 ───────── */
function render() {
  app.textContent = '';
  add(app, topBar());
  const wrap = h('div', { class: 'wrap' });
  add(app, wrap);
  const steps = stepNames(S.cfg), last = steps.length + 1;
  add(wrap, stepBar(steps));
  if (S.error) { add(wrap, h('div', { class: 'notice warn', text: S.error })); S.error = ''; }
  if (S.restored) { add(wrap, h('div', { class: 'notice', text: '지난번에 저장되지 않았던 내용을 이 컴퓨터에서 되살렸어요.' })); S.restored = false; }
  if (!S.cfg.settings.open) add(wrap, h('div', { class: 'notice warn', text: '지금은 작성 기간이 아니에요. 내용을 볼 수만 있어요.' }));

  if (S.step === 0) renderInfo(wrap);
  else if (S.step === last) renderFinal(wrap);
  else renderStep(wrap, steps[S.step - 1]);

  add(app, h('div', { class: 'nav no-print' }, h('div', { class: 'nav-in' },
    h('button', { class: 'btn', disabled: S.step === 0, onclick: () => go(S.step - 1), text: '← 이전' }),
    S.step < last ? h('button', { class: 'btn pri', onclick: () => go(S.step + 1), text: locked() ? '다음 →' : '저장하고 다음 →' }) : h('span'))));
  window.scrollTo(0, 0);
}
function go(n) { if (!locked()) save(false); S.step = n; render(); }

function topBar() {
  const who = (S.rec.hakbun && S.rec.name) ? S.rec.hakbun + ' ' + S.rec.name : S.user.email;
  return h('div', { class: 'top' }, h('div', { class: 'top-in' },
    h('h1', { text: S.cfg.settings.title }),
    h('span', { class: 'who', text: who }),
    h('span', { id: 'chip', class: 'chip ' + (locked() ? 'ok' : S.chip[0]), text: S.rec.status === DONE ? '제출 완료' : S.chip[1] }),
    !locked() && h('button', { class: 'btn sm', onclick: () => { S.dirty = true; save(false, true); }, text: '저장' }),
    S.isTeacher && h('a', { class: 'btn sm', href: 'teacherMonitor.html', text: '교사 모니터링' }),
    h('button', { class: 'btn sm', text: '로그아웃', onclick: async () => {
      if (S.dirty) await save(false, true);
      await signOut(auth); location.replace('index.html');
    } })));
}

function stepBar(steps) {
  const names = ['시작', ...steps.map((s) => s.replace(/^\d+\.\s*/, '')), '보고서 확인'];
  return h('div', { class: 'steps', id: 'steps' }, names.map((n, i) => {
    const info = stepInfo(i, steps);
    return h('button', { class: 'step' + (i === S.step ? ' on' : '') + (info.done ? ' done' : ''), onclick: () => go(i) },
      h('b', { text: (i === 0 || i === names.length - 1 ? '' : i + '. ') + n }), h('span', { text: info.text }));
  }));
}
function stepInfo(i, steps) {
  if (i === 0) { const ok = !!(S.rec.hakbun.trim() && S.rec.name.trim()); return { done: ok, text: ok ? '완료' : '학번·이름' }; }
  if (i === steps.length + 1) return S.rec.status === DONE ? { done: true, text: '제출 완료' } : { done: false, text: '확인 후 제출' };
  const qs = cfgQs(steps[i - 1]).filter((q) => q.required);
  const d = qs.filter((q) => isFilled(q, S.rec.answers)).length;
  return { done: d === qs.length, text: d === qs.length ? '완료' : `${d} / ${qs.length} 작성` };
}
function refreshSteps() {
  const el = document.getElementById('steps'); if (!el) return;
  const steps = stepNames(S.cfg);
  Array.from(el.children).forEach((b, i) => {
    const info = stepInfo(i, steps);
    b.classList.toggle('done', info.done);
    b.lastChild.textContent = info.text;
  });
}

/* 0단계: 학번·이름 */
function renderInfo(wrap) {
  add(wrap, h('h2', { class: 'sec', text: '시작하기' }));
  if (S.cfg.settings.notice) add(wrap, h('div', { class: 'notice', text: S.cfg.settings.notice }));
  const dis = locked();
  add(wrap, h('div', { class: 'q' }, h('div', { class: 'row2' },
    h('div', null, h('label', { class: 'q-label', for: 'in-hakbun' }, '학번', h('span', { class: 'req', text: '*' })),
      h('input', { id: 'in-hakbun', type: 'text', inputmode: 'numeric', maxlength: 10, placeholder: '예) 20315', value: S.rec.hakbun, disabled: dis,
        oninput: (e) => { S.rec.hakbun = e.target.value; changed(); } })),
    h('div', null, h('label', { class: 'q-label', for: 'in-name' }, '이름', h('span', { class: 'req', text: '*' })),
      h('input', { id: 'in-name', type: 'text', maxlength: 20, value: S.rec.name, disabled: dis,
        oninput: (e) => { S.rec.name = e.target.value; changed(); } }))),
  h('div', { class: 'meta' }, h('span', { text: '로그인한 계정: ' + S.user.email }))));
}

/* 1~N단계: 문항 */
function renderStep(wrap, name) {
  add(wrap, h('h2', { class: 'sec', text: name }));
  add(wrap, h('p', { class: 'sec-sub' }, h('span', { class: 'req', style: 'color:var(--bad)', text: '*' }), ' 표시는 꼭 써야 하는 문항이에요.'));
  const qs = cfgQs(name);
  // 이미지 모델을 고른 학생에게는 모델 링크를 받는 단계 맨 위에 '이미지 바구니' 바로 가기를 보여 준다.
  const topic = topicOf(S.cfg, S.rec.answers), basket = S.cfg.settings.basketUrl;
  if (basket && topic && topic.model === '이미지' && qs.some((q) => q.type === '링크')) add(wrap, infoCard(S.cfg, basketInfo(basket), S.rec.answers));
  // 스크래치 파일을 받는 단계에는 확장 기능 안내를 보여 준다 (안내 문항이 따로 있으면 그것을 쓴다).
  const hasInfo = S.cfg.questions.some((q) => q.type === '안내');
  const hasSb3 = qs.some((q) => q.type === '파일' && fileExts(q).includes('sb3'));
  if (!hasInfo && hasSb3) add(wrap, infoCard(S.cfg, BUILTIN_INFO, S.rec.answers));
  qs.forEach((q) => add(wrap, questionCard(q)));
}

function questionCard(q) {
  if (q.type === '안내') return infoCard(S.cfg, q, S.rec.answers);
  const card = h('div', { class: 'q' },
    h('p', { class: 'q-label' }, fill(S.cfg, q.label, S.rec.answers),
      q.required ? h('span', { class: 'req', text: '*' }) : h('span', { class: 'opt', text: '(선택)' })),
    q.help && h('p', { class: 'q-help', text: fill(S.cfg, q.help, S.rec.answers) }));
  const dis = locked(), val = S.rec.answers[q.id] || '';
  const set = (v) => { S.rec.answers[q.id] = v; changed(); };
  const aria = { 'aria-label': q.id };

  if (q.type === '주제선택') add(card, topicPicker(q, dis));
  else if (q.type === '파일') add(card, fileInput(q, dis));
  else if (q.type === '표' || q.type === '테스트') add(card, tableInput(q, dis));
  else if (q.type === '선택') {
    add(card, h('div', { class: 'radios' }, q.options.map((o) =>
      h('label', null, h('input', { type: 'radio', name: 'r-' + q.id, checked: val === o, disabled: dis, onchange: () => set(o) }), ' ' + o))));
  } else if (q.type === '서술') {
    const meta = h('span');
    const upd = () => {
      const n = (S.rec.answers[q.id] || '').trim().length;
      meta.textContent = q.min ? `${n}자 / ${q.min}자 이상` : n + '자';
      meta.className = q.min && n >= q.min ? 'good' : '';
    };
    add(card, h('textarea', { ...aria, maxlength: 2000, value: val, disabled: dis, oninput: (e) => { set(e.target.value); upd(); } }));
    add(card, h('div', { class: 'meta' }, h('span'), meta));
    upd();
  } else if (q.type === '링크') {
    const msg = h('span');
    const chk = () => {
      const v = (S.rec.answers[q.id] || '').trim(), ok = /^https?:\/\/\S+$/.test(v);
      msg.textContent = !v ? '' : ok ? '링크 형식이 맞아요.' : 'https:// 로 시작하는 주소를 붙여 넣으세요.';
      msg.className = ok ? 'good' : '';
    };
    if (q.options.length >= 2 && /^https?:\/\/\S+$/.test(q.options[1])) {
      add(card, h('a', { class: 'btn sm go', href: q.options[1], target: '_blank', rel: 'noopener noreferrer', text: q.options[0] + ' ↗' }));
    }
    add(card, h('input', { ...aria, type: 'url', maxlength: 300, placeholder: 'https://', value: val, disabled: dis, oninput: (e) => { set(e.target.value.trim()); chk(); } }));
    add(card, h('div', { class: 'meta' }, msg));
    chk();
  } else {
    add(card, h('input', { ...aria, type: 'text', maxlength: 100, value: val, disabled: dis, oninput: (e) => set(e.target.value) }));
  }
  return card;
}

function topicPicker(q, dis) {
  const box = h('div');
  const models = [];
  S.cfg.topics.forEach((t) => { if (!models.includes(t.model)) models.push(t.model); });
  models.forEach((m) => {
    add(box, h('div', { class: 'tg-title', text: m + ' 모델' }));
    add(box, h('div', { class: 'topics' }, S.cfg.topics.filter((t) => t.model === m).map((t) => {
      const key = t.model + ' · ' + t.name;
      return h('button', { class: 'topic' + (S.rec.answers[q.id] === key ? ' on' : ''), 'aria-pressed': String(S.rec.answers[q.id] === key), disabled: dis,
        onclick: () => { S.rec.answers[q.id] = key; changed(); const y = window.scrollY; render(); window.scrollTo(0, y); } },
      h('b', { text: t.name }), h('small', { text: t.desc }), t.classes && h('small', { class: 'cls', text: '예) ' + t.classes }));
    })));
  });
  return box;
}

/* 파일 문항: 고르는 즉시 Storage에 올라가고, 다시 올리면 새 파일로 바뀐다. */
function fileInput(q, dis) {
  const exts = fileExts(q);
  const cur = h('p'), msg = h('span', { class: 'file-msg' }), prev = h('div');
  const paint = () => {
    const f = fileParts(S.rec.answers[q.id]);
    cur.className = 'file-cur' + (f.name ? ' has' : '');
    cur.textContent = f.name ? '제출한 파일: ' + f.name + (f.time ? ` (${f.time.slice(0, 16)})` : '') : '아직 제출한 파일이 없어요.';
    prev.textContent = '';
    const code = S.rec.code[q.id];
    if (code) add(prev, h('details', { class: 'code-prev', open: 'open' }, h('summary', { text: '파일 속 코드 확인하기' }), codeView(code)));
  };
  const say = (kind, text) => { msg.className = 'file-msg ' + kind; msg.textContent = text; };
  const input = h('input', { type: 'file', accept: exts.map((e) => '.' + e).join(','), disabled: dis, 'aria-label': q.id + ' 파일 고르기' });
  input.addEventListener('change', async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    const ext = f.name.includes('.') ? f.name.split('.').pop().toLowerCase() : '';
    const stop = (text) => { say('bad', text); input.value = ''; };
    if (!S.rec.hakbun.trim() || !S.rec.name.trim()) return stop("먼저 '시작' 단계에서 학번과 이름을 써 주세요.");
    if (!exts.includes(ext)) return stop('.' + exts.join(', .') + ' 파일만 올릴 수 있어요.');
    if (f.size === 0) return stop('파일 내용이 비어 있어요. 다시 저장한 뒤 올려 주세요.');
    if (f.size > MAX_MB * 1024 * 1024) return stop(`파일이 너무 커요. ${MAX_MB}MB 이하만 올릴 수 있어요.`);
    say('', '올리는 중이에요… 끝날 때까지 창을 닫지 마세요.');
    input.disabled = true;
    try {
      const r = await uploadFile(q, f, ext);
      S.rec.answers[q.id] = r.value; S.rec.code[q.id] = r.code; S.rec.files[q.id] = r.file; S.rec.saved = r.saved;
      if (S.rec.status !== DONE) S.rec.status = DRAFT;
      input.disabled = false; input.value = '';
      paint(); refreshSteps();
      if (ext === 'sb3' && !r.code) say('warn', '파일은 제출했지만 그 안에서 코드를 찾지 못했어요. 올바른 파일인지 확인해 보세요.');
      else say('good', '파일을 제출했어요.');
    } catch (e) {
      input.disabled = false;
      stop(errText(e));
    }
  });
  paint();
  return h('div', null, cur, !dis && h('div', { class: 'file-pick' }, input, msg), prev);
}

async function uploadFile(q, file, ext) {
  // 스크래치 파일이면 그 안의 블록 코드를 글로 꺼낸다 (실패해도 파일 제출은 계속한다).
  let code = '';
  if (ext === 'sb3') {
    try { code = SB3.toText(SB3.convert(await SB3.readProject(await file.arrayBuffer()))).slice(0, 30000); } catch (e) { code = ''; }
  }
  const safe = (s) => String(s).replace(/[\\/|:*?"<>\r\n#[\]]/g, '_').trim();
  const fileName = safe(file.name).slice(-80);
  const path = `submissions/${S.user.uid}/${Date.now()}_${safe(S.rec.hakbun)}_${fileName}`;
  const obj = ref(storage, path);
  await uploadBytes(obj, file, { contentType: 'application/octet-stream', customMetadata: { question: q.id, hakbun: S.rec.hakbun.trim(), name: S.rec.name.trim() } });

  const now = new Date();
  const value = fileName + ' | ' + fmtTime(now);
  const info = { name: fileName, path, size: file.size, uploadedAt: now.toISOString() };
  const old = S.rec.files[q.id] && S.rec.files[q.id].path;
  const hakbun = S.rec.hakbun.trim().slice(0, 20);
  const data = {
    uid: S.user.uid, email: S.user.email, displayName: S.user.displayName || '',
    hakbun, name: S.rec.name.trim().slice(0, 30), classNo: classOf(hakbun), status: DRAFT,
    answers: { [q.id]: value }, code: { [q.id]: code }, files: { [q.id]: info }, savedAt: serverTimestamp(),
  };
  if (!S.exists) data.createdAt = serverTimestamp();
  try {
    await setDoc(reportRef(), data, { merge: true });
    S.exists = true;
  } catch (e) {
    try { await deleteObject(obj); } catch (x) { /* 무시 */ }
    throw e;
  }
  if (old && old !== path) { try { await deleteObject(ref(storage, old)); } catch (x) { /* 이미 없음 */ } }
  return { value, code, file: info, saved: fmtTime(now) };
}

function tableInput(q, dis) {
  const c = cols(q), isTest = q.type === '테스트';
  const rows = parseTable(S.rec.answers[q.id], c.length);
  while (rows.length < Math.max(q.min, 3)) rows.push(c.map(() => ''));
  const tbody = h('tbody'), acc = h('div', { class: 'acc' });

  // 테스트 표에서는 '클래스 설계'에 적은 클래스 이름을 자동 완성 후보로 보여 준다.
  const listId = 'dl-' + q.id.replace(/\s/g, '');
  const classQ = S.cfg.questions.find((x) => x.type === '표' && /클래스/.test(x.id));
  const names = classQ ? parseTable(S.rec.answers[classQ.id], cols(classQ).length).map((r) => r[0]).filter(Boolean) : [];

  const paint = () => {
    if (!isTest) return;
    Array.from(tbody.children).forEach((tr, i) => {
      const r = rows[i], td = tr.lastChild, full = r.every((x) => x.trim());
      const ok = full && norm(r[c.length - 2]) === norm(r[c.length - 1]);
      td.className = 'mark' + (full ? (ok ? ' o' : ' x') : '');
      td.textContent = full ? (ok ? '○' : '✕') : '';
    });
    const a = accuracy(q, S.rec.answers[q.id]);
    acc.textContent = '';
    add(acc, a.total ? ['정확도 ', h('b', { text: a.pct + '%' }), ` (${a.total}개 중 ${a.ok}개 맞음)` + (a.total < q.min ? ` · ${q.min}개 이상 기록하세요.` : '')]
      : '세 칸을 모두 채운 줄만 정확도에 계산돼요.');
  };
  const sync = () => { S.rec.answers[q.id] = serializeTable(rows); changed(); paint(); };
  const addRow = (r, i) => {
    add(tbody, h('tr', null, h('td', { class: 'no', text: i + 1 }), r.map((v, j) =>
      h('td', null, h('input', { type: 'text', maxlength: 120, value: v, disabled: dis,
        list: isTest && j >= c.length - 2 && names.length ? listId : null,
        'aria-label': `${c[j]} ${i + 1}번째 줄`,
        oninput: (e) => { rows[i][j] = e.target.value; sync(); } }))), isTest && h('td', { class: 'mark' })));
  };
  rows.forEach(addRow);

  const box = h('div', null,
    h('div', { class: 'tbl-wrap' }, h('table', { class: 'in' },
      h('thead', null, h('tr', null, h('th'), c.map((n) => h('th', { text: n })), isTest && h('th', { text: '결과' }))), tbody)),
    isTest && names.length ? h('datalist', { id: listId }, names.map((n) => h('option', { value: n }))) : null,
    isTest && acc,
    h('div', { class: 'meta' },
      !dis ? h('button', { class: 'btn sm', text: '+ 줄 추가', onclick: () => { rows.push(c.map(() => '')); addRow(rows[rows.length - 1], rows.length - 1); paint(); } }) : h('span'),
      isTest && q.min ? h('span', { text: q.min + '줄 이상 작성' }) : h('span')));
  paint();
  return box;
}

/* 마지막 단계: 보고서 확인·제출 */
function renderFinal(wrap) {
  const done = S.rec.status === DONE;
  add(wrap, h('h2', { class: 'sec no-print', text: done ? '제출한 보고서' : '보고서 확인' }));
  if (done) add(wrap, h('div', { class: 'notice ok no-print', text: '보고서를 제출했어요. 수정이 필요하면 선생님께 말씀드리세요.' }));
  else add(wrap, h('p', { class: 'sec-sub no-print', text: '지금까지 쓴 내용으로 보고서가 만들어졌어요. 읽어 보고 고칠 곳이 있으면 해당 단계로 돌아가 수정하세요.' }));

  const miss = missingList(S.cfg, S.rec);
  if (!done && miss.length) {
    add(wrap, h('div', { class: 'todo no-print' }, h('b', { text: `아직 완성하지 못한 문항이 ${miss.length}개 있어요.` }),
      h('ul', null, miss.map((m) => h('li', null, h('button', { text: m.label, onclick: () => go(m.step) }))))));
  }
  add(wrap, buildReport(S.cfg, S.rec));

  const printBtn = h('button', { class: 'btn', text: '인쇄 / PDF로 저장', onclick: () => window.print() });
  if (!done && S.cfg.settings.open) {
    const agree = h('input', { type: 'checkbox', id: 'agree' });
    const btn = h('button', { class: 'btn pri', disabled: true, text: '최종 제출하기' });
    agree.addEventListener('change', () => { btn.disabled = !agree.checked || miss.length > 0; });
    btn.addEventListener('click', async () => {
      btn.disabled = true; btn.textContent = '제출하는 중…';
      if (await save(true)) render();
    });
    add(wrap, h('div', { class: 'submit-box no-print' },
      h('label', { for: 'agree' }, agree, h('span', { text: '보고서 내용을 모두 확인했고, 최종 제출한 뒤에는 고칠 수 없다는 것을 알고 있습니다.' })),
      h('div', { class: 'actions' }, btn, printBtn),
      miss.length ? h('div', { class: 'meta' }, h('span', { text: '필수 문항을 모두 완성해야 제출할 수 있어요.' })) : null));
  } else {
    add(wrap, h('div', { class: 'actions no-print' }, printBtn));
  }
}

init();
