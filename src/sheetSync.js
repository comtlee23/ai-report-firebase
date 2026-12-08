// 구글 스프레드시트를 Google Sheets API로 직접 읽어 Firestore와 맞춘다 (교사 페이지에서 [시트에서 가져오기]를 누를 때마다).
// - [응답] 탭의 한 줄 → reports/sheet-{이메일} 문서. 바뀐 줄만 다시 쓰고, 시트에서 사라진 줄은 지운다.
// - [문항]·[주제]·[설정] 탭 → config/main (켜 두었을 때만).
// 학생 UID를 모르므로 문서 ID는 'sheet-이메일' 이다.
import { Timestamp, doc, writeBatch, setDoc, serverTimestamp } from 'firebase/firestore';
import { GoogleAuthProvider, reauthenticateWithPopup } from 'firebase/auth';
import { classOf, normalizeConfig, DONE, DRAFT } from './common.js';

export const SHEET_PREFIX = 'sheet-';
export const SHEET_SOURCE = 'spreadsheet';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const TABS = { answers: '응답', questions: '문항', topics: '주제', settings: '설정' };
const META = ['이메일', '학번', '이름', '상태', '최종 저장', '제출 시각'];
const CODE_SUFFIX = ' 코드';
const TOKEN_KEY = 'sheetsToken';

export function isSheetDoc(id) { return String(id || '').startsWith(SHEET_PREFIX); }
export function sheetDocId(email) { return SHEET_PREFIX + String(email).trim().toLowerCase().replace(/\//g, '_'); }

/** 스프레드시트 주소(또는 ID) → ID */
export function sheetIdFrom(v) {
  const s = String(v || '').trim();
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(s);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{20,}$/.test(s) ? s : '';
}

/* ───────── 구글 계정 연결 (시트 읽기 권한) ───────── */
/** 지금 로그인한 교사 계정으로 '시트 읽기' 권한을 받는다. 토큰은 약 1시간 쓸 수 있고, 이 탭을 닫으면 사라진다. */
export async function connectGoogle(auth) {
  const p = new GoogleAuthProvider();
  p.addScope(SCOPE);
  p.setCustomParameters({ login_hint: auth.currentUser.email });
  const res = await reauthenticateWithPopup(auth.currentUser, p);
  const cred = GoogleAuthProvider.credentialFromResult(res);
  if (!cred || !cred.accessToken) throw new Error('구글에서 시트 읽기 권한을 받지 못했어요.');
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: cred.accessToken, exp: Date.now() + 55 * 60 * 1000 }));
  return cred.accessToken;
}
export function savedToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    return t && t.exp > Date.now() ? t.token : '';
  } catch (e) { return ''; }
}
export function forgetToken() { sessionStorage.removeItem(TOKEN_KEY); }

/* ───────── 시트 읽기 ───────── */
export async function fetchTabs(sheetId, token) {
  const ranges = Object.values(TABS).map((t) => 'ranges=' + encodeURIComponent(`'${t}'`)).join('&');
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${ranges}`,
    { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).error.message; } catch (e) { /* 본문 없음 */ }
    const err = new Error(
      res.status === 401 ? '구글 연결 시간이 끝났어요. 버튼을 한 번 더 누르면 다시 연결해요.'
        : res.status === 403 ? '시트를 읽을 수 없어요. 이 계정에 시트 보기 권한이 있는지, Google Cloud에서 Google Sheets API를 사용 설정했는지 확인해 주세요. ' + detail
          : res.status === 404 ? '스프레드시트를 찾지 못했어요. 주소를 확인해 주세요.'
            : `시트를 읽지 못했어요 (${res.status}). ${detail}`);
    err.status = res.status;
    if (res.status === 401) forgetToken();
    throw err;
  }
  const j = await res.json();
  const out = {};
  Object.keys(TABS).forEach((k, i) => { out[k] = (j.valueRanges && j.valueRanges[i] && j.valueRanges[i].values) || []; });
  return out;
}

/* ───────── [문항]·[주제]·[설정] 탭 → 설정 ───────── */
const cell = (r, i) => String((r && r[i]) ?? '').trim();
export function configFromTabs(tabs, current) {
  const questions = tabs.questions.slice(1).filter((r) => cell(r, 0)).map((r) => ({
    id: cell(r, 0), step: cell(r, 1), type: cell(r, 2) || '서술', label: cell(r, 3), help: String((r[4]) ?? '').trim(),
    options: cell(r, 5).split('|').map((x) => x.trim()).filter(Boolean),
    required: /^(o|○|●|y|yes|true|예|필수)$/i.test(cell(r, 6)), min: parseInt(cell(r, 7), 10) || 0,
  }));
  const topics = tabs.topics.slice(1).filter((r) => cell(r, 0) && cell(r, 1))
    .map((r) => ({ model: cell(r, 0), name: cell(r, 1), classes: cell(r, 2), desc: cell(r, 3) }));
  const kv = new Map(tabs.settings.slice(1).map((r) => [cell(r, 0), cell(r, 1)]));
  const settings = { ...current.settings };
  if (kv.get('평가 제목')) settings.title = kv.get('평가 제목');
  if (kv.has('안내 문구')) settings.notice = kv.get('안내 문구');
  if (kv.has('접수 상태')) settings.open = !/닫|마감|off|false/i.test(kv.get('접수 상태'));
  return normalizeConfig({
    questions: questions.length ? questions : current.questions,
    topics: topics.length ? topics : current.topics,
    settings,
  });
}

/* ───────── [응답] 탭 → 보고서 문서 ───────── */
/** 시트의 시각 글자(한국 시간) → Timestamp. 예: "2026-11-13 9:34:53", "2026. 11. 13 오후 2:05:01" */
export function parseKstTime(v) {
  const s = String(v || '').trim();
  const m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D+?(오전|오후|AM|PM)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i.exec(s);
  if (!m) return null;
  let hh = parseInt(m[5], 10);
  const ap = (m[4] || m[8] || '').toUpperCase();
  if ((ap === '오후' || ap === 'PM') && hh < 12) hh += 12;
  if ((ap === '오전' || ap === 'AM') && hh === 12) hh = 0;
  const p = (n) => String(n).padStart(2, '0');
  const d = new Date(`${m[1]}-${p(m[2])}-${p(m[3])}T${p(hh)}:${m[6]}:${p(m[7] || 0)}+09:00`);
  return isNaN(d) ? null : Timestamp.fromDate(d);
}

function hash(str) {
  let x = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; }
  return x.toString(36) + '-' + str.length;
}

export function readAnswers(rows, cfg) {
  if (!rows.length) return { recs: [], unknown: [], missing: [] };
  const head = rows[0].map((x) => String(x ?? '').trim());
  const col = (name) => head.indexOf(name);
  if (col('이메일') < 0) throw new Error("[응답] 탭 첫 줄에 '이메일' 열이 없어요.");

  const qids = new Set(cfg.questions.map((q) => q.id));
  const fileQs = new Set(cfg.questions.filter((q) => q.type === '파일').map((q) => q.id));
  const answerCols = head.map((n, i) => [n, i]).filter(([n]) => n && !META.includes(n) && !(n.endsWith(CODE_SUFFIX) && fileQs.has(n.slice(0, -CODE_SUFFIX.length))));
  const unknown = answerCols.map(([n]) => n).filter((n) => !qids.has(n));
  const missing = cfg.questions.filter((q) => q.type !== '안내' && col(q.id) < 0).map((q) => q.id);

  const byId = new Map();
  rows.slice(1).forEach((r) => {
    const get = (name) => { const c = col(name); return c < 0 ? '' : String((r[c]) ?? ''); };
    const email = get('이메일').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) return;
    const answers = {}, code = {}, files = {};
    answerCols.forEach(([n, c]) => {
      const v = String((r[c]) ?? '').replace(/\r\n?/g, '\n').trim();
      if (!v) return;
      if (fileQs.has(n)) {
        const p = v.split(' | ');
        answers[n] = [p[0] || '', p[1] || ''].filter(Boolean).join(' | ');
        const url = p.slice(2).join(' | ').trim();
        files[n] = { name: p[0] || '', ...(/^https?:\/\/\S+$/.test(url) ? { url } : {}) };
      } else answers[n] = v;
    });
    fileQs.forEach((id) => { const v = get(id + CODE_SUFFIX).replace(/\r\n?/g, '\n').trim(); if (v) code[id] = v; });
    const hakbun = get('학번').trim(), name = get('이름').trim(), status = get('상태').trim() === DONE ? DONE : DRAFT;
    const savedStr = get('최종 저장').trim(), subStr = status === DONE ? get('제출 시각').trim() : '';
    const saved = parseKstTime(savedStr), submitted = parseKstTime(subStr);
    const id = sheetDocId(email);
    // 같은 이메일이 두 번 나오면 아래 줄을 쓴다.
    byId.set(id, {
      id, data: {
        uid: id, email, displayName: '', hakbun, name, classNo: classOf(hakbun), status, answers, code, files,
        savedAt: saved || submitted || Timestamp.now(), createdAt: saved || Timestamp.now(),
        ...(submitted ? { submittedAt: submitted } : {}),
        source: SHEET_SOURCE,
        sheetHash: hash(JSON.stringify([hakbun, name, status, savedStr, subStr, answers, code, files])),
      },
    });
  });
  return { recs: [...byId.values()], unknown, missing };
}

/* ───────── 한 번 맞추기 ───────── */
/**
 * opts: { sheetId, token, cfg(지금 설정), syncConfig, skipApp, appEmails:Set, existing:Map(id→sheetHash), by }
 * 돌려주는 값: { cfg(새 설정 또는 null), total, written, deleted, skipped, unknown, missing }
 */
export async function syncOnce(db, opts) {
  const tabs = await fetchTabs(opts.sheetId, opts.token);
  let cfg = opts.cfg, newCfg = null;
  if (opts.syncConfig) {
    const c = configFromTabs(tabs, opts.cfg);
    const same = JSON.stringify([c.questions, c.topics, c.settings]) === JSON.stringify([opts.cfg.questions, opts.cfg.topics, opts.cfg.settings]);
    if (!same) {
      await setDoc(doc(db, 'config', 'main'), { settings: c.settings, topics: c.topics, questions: c.questions, updatedAt: serverTimestamp(), updatedBy: opts.by + ' (스프레드시트)' });
      newCfg = c;
    }
    cfg = c;
  }
  const { recs, unknown, missing } = readAnswers(tabs.answers, cfg);
  const keep = recs.filter((x) => !(opts.skipApp && opts.appEmails.has(x.data.email)));
  const changed = keep.filter((x) => opts.existing.get(x.id) !== x.data.sheetHash);
  const keepIds = new Set(keep.map((x) => x.id));
  // 시트에서 사라진 줄은 지운다. 시트가 비어 보이면(읽기 실수 대비) 지우지 않는다.
  const stale = keep.length ? [...opts.existing.keys()].filter((id) => !keepIds.has(id)) : [];

  const ops = [
    ...changed.map((x) => (b) => b.set(doc(db, 'reports', x.id), { ...x.data, importedAt: serverTimestamp(), importedBy: opts.by })),
    ...stale.map((id) => (b) => b.delete(doc(db, 'reports', id))),
  ];
  for (let i = 0; i < ops.length; i += 100) {
    const b = writeBatch(db);
    ops.slice(i, i + 100).forEach((f) => f(b));
    await b.commit();
  }
  return { cfg: newCfg, total: keep.length, written: changed.length, deleted: stale.length, skipped: recs.length - keep.length, unknown, missing };
}
