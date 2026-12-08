import TABLE from './table.json';
/* ───────── 스크래치 파일(.sb3) 속 코드 읽기 ─────────
 * project.json 을 스크래치 블록 글(scratchblocks 문법)로 바꾼다.
 * 결과는 응답 시트에 글로 저장되고, 보고서에서는 블록 그림으로 그려진다. */
export const SB3 = (function () {
  var D = TABLE;
  // 티처블 머신 확장 블록 (TMPose2Scratch, TM2Scratch): [문장, 모양]
  var COMMON = {
    toggleClassification: ['라벨 분류 {CLASSIFICATION_STATE}'],
    setClassificationInterval: ['매 {CLASSIFICATION_INTERVAL} 초마다 라벨 분류하기'],
    setConfidenceThreshold: ['신뢰도 기준 설정 {CONFIDENCE_THRESHOLD}'],
    getConfidenceThreshold: ['신뢰도 기준', 'reporter'],
    videoToggle: ['비디오 화면 {VIDEO_STATE}']
  };
  var EXT = {
    tmpose2scratch_whenPoseLabelReceived: ['{LABEL} 포즈 라벨을 받았을 때', 'hat'],
    tmpose2scratch_isPoseLabelDetected: ['{LABEL} 포즈가 인식됨', 'boolean'],
    tmpose2scratch_poseLabelConfidence: ['{LABEL} 포즈의 신뢰도', 'reporter'],
    tmpose2scratch_setPoseClassificationModelURL: ['포즈 인식 모델 URL {URL}'],
    tmpose2scratch_classifyVideoPoseBlock: ['포즈 인식하기'],
    tmpose2scratch_getPoseLabel: ['포즈 라벨', 'reporter'],
    tm2scratch_whenReceived: ['{LABEL} 이미지 라벨을 받았을 때', 'hat'],
    tm2scratch_isImageLabelDetected: ['{LABEL} 이미지가 감지됨', 'boolean'],
    tm2scratch_imageLabelConfidence: ['{LABEL} 이미지 신뢰도', 'reporter'],
    tm2scratch_setImageClassificationModelURL: ['이미지 분류 모델 URL {URL}'],
    tm2scratch_classifyVideoImageBlock: ['이미지 분류하기'],
    tm2scratch_getImageLabel: ['이미지 라벨', 'reporter'],
    tm2scratch_whenReceivedSoundLabel: ['{LABEL} 소리 라벨을 받았을 때', 'hat'],
    tm2scratch_isSoundLabelDetected: ['{LABEL} 소리가 감지됨', 'boolean'],
    tm2scratch_soundLabelConfidence: ['{LABEL} 소리 신뢰도', 'reporter'],
    tm2scratch_setSoundClassificationModelURL: ['소리 분류 모델 URL {URL}'],
    tm2scratch_getSoundLabel: ['소리 라벨', 'reporter'],
    tm2scratch_switchCamera: ['웹캠을 {DEVICE} (으)로 바꾸기']
  };
  ['tmpose2scratch', 'tm2scratch'].forEach(function (p) { for (var k in COMMON) EXT[p + '_' + k] = COMMON[k]; });
  var EXT_MENU = { VIDEO_STATE: { on: '켜기', off: '멈추기', 'on-flipped': '좌우 뒤집기' }, CLASSIFICATION_STATE: { on: '켜기', off: '멈추기' } };
  var MAX_LINES = 400, MAX_DEPTH = 60;

  function one(s) { return String(s == null ? '' : s).replace(/\s+/g, ' '); }
  function escLabel(s) { return String(s).replace(/([()\[\]])/g, '\\$1'); }
  // 글자 칸 [ ] 안에서는 ] 와 \ 만, 둥근 칸 ( ) 과 이름에서는 괄호류를 모두 \ 로 막는다.
  function escAll(s) { return one(s).replace(/([\\()\[\]<>])/g, '\\$1'); }
  function str(s) { s = one(s).replace(/\\/g, '\\\\').replace(/\]/g, '\\]'); if (/ v$/.test(s)) s = s.slice(0, -1) + '\\v'; return '[' + s + ']'; }
  function num(s) { return '(' + escAll(s) + ')'; }
  function drop(s, round) {
    return round ? '(' + escAll(s) + ' v)' : '[' + one(s).replace(/\\/g, '\\\\').replace(/\]/g, '\\]') + ' v]';
  }
  function name(s) { return escAll(s); }
  function info(op) { return D.T[op] || null; }
  function menuText(op, field, v) {
    if (D.M[op] && D.M[op][v] != null) return D.M[op][v];
    if (EXT[op] && EXT_MENU[field] && EXT_MENU[field][v] != null) return EXT_MENU[field][v];
    return v;
  }

  function Ctx(blocks) { this.B = blocks; this.lines = 0; }

  function prim(v) {
    switch (v[0]) {
      case 4: case 5: case 6: case 7: case 8: return num(v[1]);
      case 9: return '[' + one(v[1]) + ']';
      case 10: return str(v[1]);
      case 11: return drop(v[1], true);
      case 12: return '(' + name(v[1]) + ')';
      case 13: return '(' + name(v[1]) + ' :: list)';
    }
    return str(v[1]);
  }

  // 블록 b 의 입력 칸 하나를 글로
  function input(c, b, key, isBool, depth) {
    if (b.fields && b.fields[key]) return drop(menuText(b.opcode, key, b.fields[key][0]), false);
    var inp = b.inputs && b.inputs[key];
    var v = inp ? inp[1] : null;
    if (v == null) return isBool ? '<>' : '()';
    if (Array.isArray(v)) return prim(v);
    return expr(c, v, b, depth + 1);
  }

  // 값 블록(둥근 블록·육각 블록·메뉴)을 글로
  function expr(c, id, parent, depth) {
    var b = c.B[id];
    if (!b || depth > MAX_DEPTH) return '()';
    if (Array.isArray(b)) return prim(b);
    var op = b.opcode, f = b.fields || {}, keys = Object.keys(f);
    if (op === 'text') return str(f.TEXT ? f.TEXT[0] : '');
    if (/^math_/.test(op) || op === 'note') return num(keys.length ? f[keys[0]][0] : '');
    if (op === 'colour_picker') return '[' + one(f.COLOUR ? f.COLOUR[0] : '') + ']';
    if (op === 'data_variable') return '(' + name(f.VARIABLE ? f.VARIABLE[0] : '') + ')';
    if (op === 'data_listcontents') return '(' + name(f.LIST ? f.LIST[0] : '') + ' :: list)';
    if (op === 'argument_reporter_boolean') return '<' + name(f.VALUE ? f.VALUE[0] : '') + ' :: custom-arg>';
    if (op === 'argument_reporter_string_number') return '(' + name(f.VALUE ? f.VALUE[0] : '') + ' :: custom-arg)';
    var t = info(op), e = EXT[op];
    if (!t && !e && keys.length === 1 && !Object.keys(b.inputs || {}).length) {
      // 메뉴 블록 (예: 스프라이트 고르기, 포즈 라벨 고르기)
      var pop = parent ? parent.opcode : op;
      return drop(menuText(pop, keys[0], f[keys[0]][0]), true);
    }
    if (t) {
      var body = fillT(c, b, t[0], t[2], depth) + (t[3] ? ' :: ' + t[3] : '');
      return t[1] === 1 ? '<' + body + '>' : '(' + body + ')';
    }
    if (e) {
      var s = fillT(c, b, e[0], null, depth) + ' :: extension';
      return e[1] === 'boolean' ? '<' + s + '>' : '(' + s + ')';
    }
    return '(' + generic(c, b, depth) + ' :: extension)';
  }

  function fillT(c, b, tpl, bools, depth) {
    return tpl.split(/(\{\w+\})/).map(function (part) {
      var m = /^\{(\w+)\}$/.exec(part);
      if (!m) return escLabel(part);
      return input(c, b, m[1], !!(bools && bools.indexOf(m[1]) >= 0), depth);
    }).join('');
  }

  // 표에 없는 블록: 블록 이름과 입력값을 그대로 보여 준다
  function generic(c, b, depth) {
    var parts = [escLabel(b.opcode)];
    Object.keys(b.fields || {}).forEach(function (k) { parts.push(drop(b.fields[k][0], false)); });
    Object.keys(b.inputs || {}).forEach(function (k) { if (!/^SUBSTACK/.test(k)) parts.push(input(c, b, k, false, depth)); });
    return parts.join(' ');
  }

  function procText(c, b, proto, depth, isDef) {
    var mu = proto.mutation || {}, ids = [], names = [];
    try { ids = JSON.parse(mu.argumentids || '[]'); } catch (e) {}
    try { names = JSON.parse(mu.argumentnames || '[]'); } catch (e) {}
    var i = 0;
    return String(mu.proccode || '').split(/(%[sbn])/).map(function (part) {
      if (!/^%[sbn]$/.test(part)) return escLabel(part);
      var k = i++, bool = part === '%b';
      if (isDef) return bool ? '<' + name(names[k] || '') + '>' : '(' + name(names[k] || '') + ')';
      return input(c, b, ids[k], bool, depth);
    }).join('');
  }

  // 쌓는 블록 하나 → 한 줄 이상
  function blockLines(c, b, ind, depth) {
    var pad = new Array(ind + 1).join('  '), op = b.opcode, out = [];
    function sub(key) { var s = b.inputs && b.inputs[key]; return s && typeof s[1] === 'string' ? stack(c, s[1], ind + 1, depth + 1) : []; }
    if (op === 'procedures_definition') {
      var pid = b.inputs && b.inputs.custom_block && b.inputs.custom_block[1], p = c.B[pid];
      var def = p ? procText(c, p, p, depth, true) : '';
      return [pad + [D.DP, def, D.DS].filter(String).join(' ')];
    }
    if (op === 'procedures_call') return [pad + procText(c, b, b, depth, false) + ' :: custom'];
    var t = info(op), e = EXT[op];
    if (t) {
      out.push(pad + fillT(c, b, t[0], t[2], depth) + (t[3] ? ' :: ' + t[3] : ''));
      if (t[1] === 2 || t[1] === 3) {
        out = out.concat(sub('SUBSTACK'));
        if (t[1] === 3) { out.push(pad + D.ELSE); out = out.concat(sub('SUBSTACK2')); }
        out.push(pad + 'end');
      }
      return out;
    }
    if (e) return [pad + fillT(c, b, e[0], null, depth) + ' :: extension' + (e[1] === 'hat' ? ' hat' : '')];
    return [pad + generic(c, b, depth) + ' :: extension'];
  }

  function stack(c, id, ind, depth) {
    var out = [], seen = {};
    while (id && c.B[id] && !seen[id] && depth <= MAX_DEPTH) {
      seen[id] = true;
      var b = c.B[id];
      if (Array.isArray(b)) break;
      if (++c.lines > MAX_LINES) { out.push(new Array(ind + 1).join('  ') + '… :: grey'); break; }
      out = out.concat(blockLines(c, b, ind, depth));
      id = b.next;
    }
    return out;
  }

  /** project.json(객체) → [{name: 스프라이트 이름, scripts: [블록 글, …]}] */
  function convert(project) {
    var result = [];
    (project && project.targets || []).forEach(function (t) {
      var B = t.blocks || {}, tops = [], c = new Ctx(B);
      Object.keys(B).forEach(function (id) { var b = B[id]; if (b && !Array.isArray(b) && b.topLevel && !b.shadow) tops.push(id); });
      tops.sort(function (p, q) { return (B[p].y || 0) - (B[q].y || 0) || (B[p].x || 0) - (B[q].x || 0); });
      var scripts = [];
      tops.forEach(function (id) {
        var b = B[id], t0 = info(b.opcode), e0 = EXT[b.opcode];
        var isValue = (t0 && (t0[1] === 1 || t0[1] === 4)) || (e0 && (e0[1] === 'boolean' || e0[1] === 'reporter')) ||
          /^(argument_reporter_|data_variable$|data_listcontents$)/.test(b.opcode);
        var s = isValue ? expr(c, id, null, 0) : stack(c, id, 0, 0).join('\n');
        if (s) scripts.push(s);
      });
      if (scripts.length) result.push({ name: t.isStage ? '무대' : String(t.name || '스프라이트'), scripts: scripts });
    });
    return result;
  }

  /** 시트에 저장하는 글 형식: "■ 스프라이트 이름" 줄로 구분 */
  function toText(sprites) {
    return sprites.map(function (s) { return '■ ' + one(s.name) + '\n' + s.scripts.join('\n\n'); }).join('\n\n');
  }
  function fromText(text) {
    var out = [], cur = null;
    String(text || '').split('\n').forEach(function (line) {
      var m = /^■ (.*)$/.exec(line);
      if (m) { cur = { name: m[1], code: [] }; out.push(cur); }
      else if (cur) cur.code.push(line);
    });
    return out.map(function (s) { return { name: s.name, code: s.code.join('\n').trim() }; }).filter(function (s) { return s.code; });
  }

  /* .sb3 는 zip 파일이다. 그 안의 project.json 만 꺼낸다. */
  function readProject(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(buf), i = u8.length - 22;
    for (; i >= 0 && dv.getUint32(i, true) !== 0x06054b50; i--) {}
    if (i < 0) return Promise.reject(new Error('zip 형식이 아닙니다.'));
    var count = dv.getUint16(i + 10, true), p = dv.getUint32(i + 16, true), dec = new TextDecoder('utf-8');
    for (var n = 0; n < count && p + 46 <= u8.length; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      var fname = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      if (fname === 'project.json') {
        var start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
        var data = u8.subarray(start, start + csize);
        if (method === 0) return Promise.resolve(JSON.parse(dec.decode(data)));
        if (method !== 8 || typeof DecompressionStream === 'undefined') return Promise.reject(new Error('이 브라우저에서는 파일 속 코드를 읽을 수 없습니다.'));
        var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Response(stream).arrayBuffer().then(function (ab) { return JSON.parse(dec.decode(ab)); });
      }
      p += 46 + nl + el + cl;
    }
    return Promise.reject(new Error('파일 안에 project.json 이 없습니다.'));
  }

  return { convert: convert, toText: toText, fromText: fromText, readProject: readProject, table: D, ext: EXT };
})();
