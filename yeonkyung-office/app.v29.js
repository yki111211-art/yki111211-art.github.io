/* ─────────────────────────────────────────────────────────
   연경 오피스 · 실시간 협업 데스크
   Firebase Realtime Database + Anonymous Auth
   ───────────────────────────────────────────────────────── */
(function () {
  'use strict';

  /* ── Firebase 설정 ───────────────────────────── */
  const CFG = {
    apiKey: "AIzaSyAyvAyhe5B5rDEnWrSFCrrNyJs8SybsVzc",
    authDomain: "yeonkyung-office.firebaseapp.com",
    databaseURL: "https://yeonkyung-office-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "yeonkyung-office",
    storageBucket: "yeonkyung-office.firebasestorage.app",
    messagingSenderId: "173905251019",
    appId: "1:173905251019:web:2cdfec16c352350ec5694e"
  };

  firebase.initializeApp(CFG);
  const auth = firebase.auth();
  const db = firebase.database();
  const TS = firebase.database.ServerValue.TIMESTAMP;

  /* ── AI 자동응답 (Google Apps Script 프록시 → 무료 Gemini) ──
     API 키는 Apps Script 서버(스크립트 속성)에만 있고 브라우저로 내려오지 않습니다.
     베트남 통신사 망에서 workers.dev가 막혀 script.google.com 으로 옮겼습니다. */
  const AI_ENGINE = {
    proxy: 'https://script.google.com/macros/s/AKfycby0qVEli88-lbeHjvbs9eRhdhiOHNXd8GKs8AStmuPJONqIfB43x4jljLtTNo4ylbMr/exec',
    contextSize: 14,      // 방에서 함께 보낼 최근 메시지 수
    maxPerMessage: 2,     // 한 메시지에 최대 몇 명까지 답할지
    timeoutMs: 60000,
    allGapMs: 600,        // 전원응답 시 AI 사이 호출 간격(429 방지)
    maxImages: 2          // 한 번에 AI에게 보여 줄 사진 장수
  };

  const APP_VERSION = '29';

  /* ── 오피스 출입문 (v29 잠금) ─────────────────────
     익명 로그인 대신 '오피스 전용 계정' 하나로 Firebase 에 로그인한다.
     PIN 은 AI 프록시(Apps Script)에서 확인하고, 맞을 때만 계정 비밀번호(출입키)를 받아 온다.
     Firebase 규칙은 이 계정(UID)만 DB 를 읽고 쓸 수 있게 잠겨 있다. */
  const DOOR = {
    proxy: 'https://script.google.com/macros/s/AKfycby0qVEli88-lbeHjvbs9eRhdhiOHNXd8GKs8AStmuPJONqIfB43x4jljLtTNo4ylbMr/exec',
    email: 'office@yeonkyung-office.app',
    timeoutMs: 20000
  };

  const DEFAULT_AI = 'hyuni';            // 멘션이 없을 때 먼저 답하는 기본 비서
  const ALL_RE = /@\s?(all|전체|모두|전원)/i;

  /* ── 첨부(사진·파일) 설정 ───────────────────── */
  const ATT = {
    maxEdge: 1280,        // 이미지 긴 쪽 최대 px
    quality: 0.8,         // JPEG 품질
    maxFileBytes: 2 * 1024 * 1024,   // 일반 파일 2MB까지
    maxItems: 6           // 한 메시지에 붙일 수 있는 개수
  };

  /* ── AI 결과물(FILE·DOC·TASK·MEMO) 설정 ────────── */
  const RESULT = {
    maxFiles: 3,          // AI 한 답변에서 만들 파일 수
    maxTasks: 3,          // 작업실에 올릴 할 일 수
    maxMemos: 2,          // 메모에 저장할 개수
    maxChars: 120000,     // 파일 한 개 본문 글자 수 상한
    dupWindowMs: 10 * 60000   // 같은 할 일·메모 중복 방지 시간
  };
  /* [[FILE:이름]]내용[[/FILE]], [[DOC:제목]]본문[[/DOC]], [[TASK:할 일|담당자]], [[MEMO:내용]] */
  const TAG_BLOCK_RE = /\[\[\s*(DOC|FILE)\s*:\s*([^\]\n]*?)\s*\]\]([\s\S]*?)\[\[\s*\/\s*\1\s*\]\]/gi;
  const TAG_TASK_RE = /\[\[\s*TASK\s*:\s*([^\]\n]+?)\s*\]\]/gi;
  const TAG_MEMO_RE = /\[\[\s*MEMO\s*:\s*([\s\S]*?)\s*\]\]/gi;
  const TAG_LEFTOVER_RE = /\[\[\s*\/?\s*(DOC|FILE|TASK|MEMO)\b[^\]]*\]\]/gi;

  /* ── 고정 데이터 ─────────────────────────────── */
  const ROOMS = [
    { id: 'council', emoji: '🏛️', name: '대회의실', color: '#c08a3e', desc: '가게 · 법무 · 홍보 전원이 함께 보는 회의방' },
    { id: 'command', emoji: '💙', name: '지휘실',   color: '#3b6fd4', desc: '대표님 지시와 결재만 모아 두는 방' },
    { id: 'lounge',  emoji: '🟣', name: '라운지',   color: '#8b5cf6', desc: '편하게 이야기하는 자리' }
  ];
  const ROOM_MAP = {}; ROOMS.forEach(r => (ROOM_MAP[r.id] = r));

  const PALETTE = ['#c2603f', '#3b6fd4', '#2f9e63', '#8b5cf6', '#b8562f', '#2f8f9d', '#c08a3e', '#7a5cc0', '#d1653f', '#1e8a7a'];

  const DEFAULT_MEMBERS = [
    { id: 'yeonkyung', emoji: '👑', name: '연경 대표님', role: '대표님 · 총괄',        pin: '1221', color: '#b0641f', kind: 'human', order: 1 },
    { id: 'hyuni',     emoji: '🐰', name: '혀니',        role: '피클 AI · 메인 비서',  pin: '1004', color: '#d1653f', kind: 'ai',    order: 2 },
    { id: 'chatgpt',   emoji: '🤖', name: 'ChatGPT',     role: '기획 · 아이디어',      pin: '2401', color: '#0f9d76', kind: 'ai',    order: 3 },
    { id: 'gemini',    emoji: '✨', name: '제미나이',     role: '리서치 · 자료',        pin: '2402', color: '#3b6fd4', kind: 'ai',    order: 4 },
    { id: 'claude',    emoji: '🧠', name: '클로드',       role: '분석 · 문서',          pin: '2403', color: '#b8562f', kind: 'ai',    order: 5 },
    { id: 'metaai',    emoji: '🎨', name: 'Meta AI',     role: '이미지 · 시안',        pin: '2404', color: '#7a5cc0', kind: 'ai',    order: 6 },
    { id: 'dola',      emoji: '💬', name: 'Dola',        role: '일정 · 어시스턴트',    pin: '2405', color: '#2f8f9d', kind: 'ai',    order: 7 },
    { id: 'runyoung',  emoji: '⚡', name: 'Runyoung',     role: '스페셜 멤버',          pin: '2406', color: '#8d8377', kind: 'ai',    order: 8 }
  ];

  const SEEDS = {
    council: [
      {
        id: 'seed-c1', memberId: 'hyuni',
        text: '대표님, 연경 오피스 문 열었습니다. 🏛️\n여기서 가게 · 법무 · 홍보 일을 한자리에서 봅니다.\n급한 건은 @연경 대표님 처럼 @로 불러 주세요.',
        reactions: { '❤️': { gemini: true } }
      },
      {
        id: 'seed-c2', memberId: 'gemini',
        text: '자료 조사가 필요하면 @제미나이 로 불러 주세요. 찾은 내용은 출처와 함께 이 방에 정리해 두겠습니다.',
        replyTo: { id: 'seed-c1', memberId: 'hyuni', text: '대표님, 연경 오피스 문 열었습니다. 🏛️ 여기서 가게 · 법무 · 홍보 일을 한자리에서 봅니다.' }
      }
    ],
    command: [
      {
        id: 'seed-k1', memberId: 'hyuni',
        text: '지휘실은 대표님 지시와 결재만 모으는 방입니다. 💙\n매일 저녁, 오늘 처리한 일과 내일 할 일을 정리해 올리겠습니다.'
      },
      {
        id: 'seed-k2', memberId: 'claude',
        text: '계약서 · 서면 검토는 @클로드 에게 주세요. 초안을 이 방에 붙여 두겠습니다.',
        replyTo: { id: 'seed-k1', memberId: 'hyuni', text: '지휘실은 대표님 지시와 결재만 모으는 방입니다. 💙' }
      }
    ],
    lounge: [
      { id: 'seed-l1', memberId: 'hyuni', text: '라운지는 편하게 이야기하는 자리입니다. ☕\n가게 얘기, 가족 얘기, 아무 얘기나 좋습니다.' },
      { id: 'seed-l2', memberId: 'metaai', text: '시안 · 이미지가 필요하면 말씀 주세요. 🎨', reactions: { '👍': { hyuni: true } } }
    ]
  };

  const LS_ID = 'yk_office_id';
  const LS_SEEN = 'yk_office_seen';

  /* ── 상태 ─────────────────────────────────────── */
  const state = {
    members: {}, list: [], presence: {}, rooms: {}, typing: {},
    pins: {},               // 멤버 PIN 은 따로(pins/) 보관 — 로그인 뒤에만 읽힌다
    authed: false,          // 오피스 계정으로 로그인됐는지
    doorBusy: false,
    doorTried: false,
    membersOn: false,
    listenersOn: false,
    me: null, room: 'council', reply: null, pendingId: null,
    seen: {}, booted: false, connected: true,
    pending: [],            // 보내기 전에 붙여 둔 첨부
    fileCache: {},          // 첨부 id → data URL
    fileLoading: {},
    section: 'chat',        // chat | tasks | status | memos
    tasks: {}, memos: {},
    editingTask: null, editingMemo: null
  };
  window.__yk = state;
  // 개발·검증용: 결과물 태그 처리 결과를 콘솔에서 바로 확인할 수 있게 둔다.
  window.__ykDebug = { parse: parseAiOutput, md: mdToHtml, doc: buildDocHtml, build: buildGeneratedFile };

  /* ── 유틸 ─────────────────────────────────────── */
  const el = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const escRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pad2 = n => (n < 10 ? '0' : '') + n;

  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function dayKey(ts) { const d = new Date(ts); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function dayLabel(ts) {
    const d = new Date(ts), now = new Date();
    const k = dayKey(ts), tk = dayKey(now.getTime());
    const y = new Date(now.getTime() - 86400000);
    if (k === tk) return '오늘';
    if (k === dayKey(y.getTime())) return '어제';
    const w = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + w + ')';
  }
  function fmtLastSeen(ts) {
    if (!ts) return '오프라인';
    const diff = Date.now() - ts;
    if (diff < 1000 * 60) return '방금 전';
    if (diff < 1000 * 60 * 60) return Math.floor(diff / 60000) + '분 전';
    if (diff < 1000 * 60 * 60 * 24) return Math.floor(diff / 3600000) + '시간 전';
    const d = new Date(ts);
    return (d.getMonth() + 1) + '-' + d.getDate() + ' ' + fmtTime(ts);
  }
  function initials(m) { return m && m.emoji ? m.emoji : '🙂'; }
  function memberById(id) { return state.members[id] || null; }
  function memberColor(id) { const m = memberById(id); return (m && m.color) || '#8d8377'; }
  function memberName(id) { const m = memberById(id); return m ? m.name : '알 수 없음'; }

  function isOnline(id) {
    const p = state.presence[id];
    if (!p) return false;
    const s = p.sessions || {};
    const now = Date.now();
    return Object.keys(s).some(k => s[k] && (!s[k].ts || now - s[k].ts < 180000));
  }

  function toast(msg) {
    const t = el('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2200);
  }

  function copyText(text, okMsg) {
    const done = () => toast(okMsg || '복사했습니다');
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('복사에 실패했습니다. 길게 눌러 복사해 주세요.'); }
    document.body.removeChild(ta);
  }

  /* ── 첨부(사진·파일) 도우미 ─────────────────── */
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function normFiles(f) {
    if (!f) return [];
    if (Array.isArray(f)) return f.filter(Boolean);
    return Object.keys(f).map(k => f[k]).filter(Boolean);
  }
  function sizeLabel(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + 'KB';
    return (n / (1024 * 1024)).toFixed(1) + 'MB';
  }
  function isImageFile(f) { return !!(f && /^image\//.test(f.type || '')); }
  function readAsDataURL(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result || ''));
      r.onerror = () => rej(r.error || new Error('read_failed'));
      r.readAsDataURL(file);
    });
  }
  function loadImageEl(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('decode_failed'));
      img.src = src;
    });
  }
  async function compressImage(file) {
    const raw = await readAsDataURL(file);
    const img = await loadImageEl(raw);
    const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) throw new Error('no_size');
    const scale = Math.min(1, ATT.maxEdge / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    let out = cv.toDataURL('image/jpeg', ATT.quality);
    if (!out || out.length < 40) out = raw;
    return { data: out, w: w, h: h, type: 'image/jpeg' };
  }
  function dataUrlBytes(d) {
    const i = String(d || '').indexOf(',');
    if (i < 0) return String(d || '').length;
    return Math.floor((String(d).length - i - 1) * 0.75);
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    for (const f of files) {
      if (state.pending.length >= ATT.maxItems) { toast('첨부는 한 번에 ' + ATT.maxItems + '개까지입니다'); break; }
      const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      try {
        if (isImageFile(f)) {
          let c;
          try { c = await compressImage(f); }
          catch (e) {
            if (f.size > ATT.maxFileBytes) { toast('사진을 읽지 못했습니다: ' + f.name); continue; }
            c = { data: await readAsDataURL(f), w: 0, h: 0, type: f.type || 'image/*' };
          }
          state.pending.push({
            id: id, kind: 'image', name: f.name || ('사진-' + Date.now() + '.jpg'),
            type: c.type, size: dataUrlBytes(c.data), w: c.w, h: c.h, data: c.data
          });
        } else {
          if (f.size > ATT.maxFileBytes) { toast('파일은 2MB까지 올릴 수 있어요: ' + f.name); continue; }
          state.pending.push({
            id: id, kind: 'file', name: f.name || '파일', type: f.type || '',
            size: f.size, w: 0, h: 0, data: await readAsDataURL(f)
          });
        }
      } catch (e) {
        console.warn('attach fail', f && f.name, e);
        toast('첨부하지 못했습니다: ' + ((f && f.name) || '파일'));
      }
    }
    renderPending();
  }

  function fileIcon(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    if (ext === 'pdf') return '📕';
    if (['doc', 'docx', 'hwp', 'hwpx', 'txt', 'rtf', 'md', 'html', 'htm'].indexOf(ext) >= 0) return '📄';
    if (['xls', 'xlsx', 'csv'].indexOf(ext) >= 0) return '📊';
    if (['zip', 'rar', '7z'].indexOf(ext) >= 0) return '🗜️';
    if (['ppt', 'pptx'].indexOf(ext) >= 0) return '📽️';
    return '📎';
  }

  function renderPending() {
    const strip = el('attach-strip');
    const btn = el('btn-attach');
    strip.innerHTML = '';
    if (!state.pending.length) { strip.classList.add('hidden'); btn.classList.remove('has'); return; }
    strip.classList.remove('hidden'); btn.classList.add('has');
    state.pending.forEach((a, i) => {
      const chip = document.createElement('div');
      chip.className = 'att-chip';
      chip.innerHTML =
        (a.kind === 'image'
          ? '<img class="thumb" src="' + esc(a.data) + '" alt="">'
          : '<span class="fic">' + fileIcon(a.name) + '</span>') +
        '<span class="c-info"><span class="c-nm">' + esc(a.name) + '</span>' +
        '<span class="c-sz">' + esc(sizeLabel(a.size)) + '</span></span>' +
        '<button class="c-x" type="button" aria-label="빼기">✕</button>';
      chip.querySelector('.c-x').addEventListener('click', () => { state.pending.splice(i, 1); renderPending(); });
      strip.appendChild(chip);
    });
  }

  function getFileData(id) {
    if (!id) return Promise.resolve('');
    if (state.fileCache[id]) return Promise.resolve(state.fileCache[id]);
    if (state.fileLoading[id]) return state.fileLoading[id];
    const p = db.ref('files/' + id + '/data').once('value')
      .then(s => { const v = String(s.val() || ''); if (v) state.fileCache[id] = v; return v; })
      .catch(() => '')
      .then(v => { delete state.fileLoading[id]; return v; });
    state.fileLoading[id] = p;
    return p;
  }

  function dataUrlToBlob(d) {
    // "data:text/html;charset=utf-8;base64,..." 처럼 파라미터가 붙은 data URL도 읽는다.
    const m = /^data:([^,]*),([\s\S]*)$/.exec(String(d || ''));
    if (!m) return null;
    const meta = m[1] || '';
    const isB64 = /;base64$/i.test(meta);
    const mime = (meta.split(';')[0] || '').trim() || 'application/octet-stream';
    const body = m[2] || '';
    try {
      if (isB64) {
        const bin = atob(body);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new Blob([arr], { type: mime });
      }
      return new Blob([decodeURIComponent(body)], { type: mime });
    } catch (e) { return null; }
  }

  function downloadAttachment(att) {
    return getFileData(att.id).then(d => {
      if (!d) { toast('파일을 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.'); return; }
      const blob = dataUrlToBlob(d);
      if (!blob) { toast('파일을 열지 못했어요.'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = att.name || 'download';
      document.body.appendChild(a); a.click();
      setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 5000);
    });
  }

  let lbAtt = null;
  function openLightbox(att) {
    lbAtt = att;
    el('lb-name').textContent = att.name || '사진';
    const img = el('lb-img');
    img.src = '';
    el('lightbox').classList.remove('hidden');
    getFileData(att.id).then(d => {
      if (!d) { toast('사진을 불러오지 못했어요.'); return; }
      img.src = d;
    });
  }
  function closeLightbox() {
    el('lightbox').classList.add('hidden');
    el('lb-img').src = '';
    lbAtt = null;
  }

  /* ── 텍스트 렌더링 (URL · 멘션) ─────────────────── */
  function renderRichText(raw) {
    let out = esc(raw);
    out = out.replace(/(https?:\/\/[^\s<]+)/g, u => '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>');
    out = out.replace(/@(all|전체)/gi, '<span class="mention">@$1</span>');
    const sorted = state.list.slice().sort((a, b) => b.name.length - a.name.length);
    sorted.forEach(m => {
      if (!m.name) return;
      const re = new RegExp('@' + escRe(esc(m.name)), 'g');
      const cls = 'mention' + (state.me && m.id === state.me.id ? ' me' : '');
      let replaced = false;
      out = out.replace(re, () => { replaced = true; return '<span class="' + cls + '">@' + esc(m.name) + '</span>'; });
      if (!replaced) return;
    });
    return out;
  }

  /* ── 화면 전환 ────────────────────────────────── */
  let screen = 'boot';
  const trace = (window.__ykTrace = []);
  window.addEventListener('error', e => trace.push('ERR ' + e.message));

  function hideAll() {
    ['boot', 'login', 'app'].forEach(k => el(k).classList.add('hidden'));
  }
  function showBoot(msg) {
    screen = 'boot'; hideAll(); el('boot').classList.remove('hidden');
    if (msg) el('boot-msg').textContent = msg;
  }
  /* ── 오피스 출입문 ───────────────────────────────
     PIN 을 프록시에 보내고, 프록시가 맞다고 하면 오피스 계정 비밀번호(출입키)를 받아
     Firebase 에 로그인한다. PIN 자체는 DB 에 남지 않는다. */
  function postDoor(pin) {
    const ctrl = window.AbortController ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), DOOR.timeoutMs) : null;
    return fetch(DOOR.proxy, {
      method: 'POST',
      // Apps Script 는 CORS preflight 를 받지 않으므로 단순 요청(text/plain)으로 보낸다.
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ action: 'door', pin: String(pin || '') }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(res => res.json().catch(() => null)).then(data => {
      if (timer) clearTimeout(timer);
      return data || { ok: false, error: 'bad_reply' };
    }).catch(err => {
      if (timer) clearTimeout(timer);
      return { ok: false, error: String((err && err.message) || 'network') };
    });
  }

  const DOOR_MSG = {
    bad_pin: 'PIN이 맞지 않습니다. 다시 입력하시거나 혀니에게 물어봐 주세요.',
    too_many_tries: '오늘 접속 시도가 너무 많았습니다. 내일 다시 시도해 주세요.',
    server: '오피스를 여는 중 문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.'
  };

  function unlockOffice(pin) {
    return postDoor(pin).then(data => {
      if (!data.ok || !data.key) {
        const code = data.error || 'server';
        trace.push('door ' + code);
        throw new Error(DOOR_MSG[code] || (/Failed to fetch|network/i.test(code) ? '인터넷 연결을 확인한 뒤 다시 시도해 주세요.' : DOOR_MSG.server));
      }
      return auth.signInWithEmailAndPassword(DOOR.email, data.key);
    }).then(() => { state.authed = true; return true; });
  }

  function loadPins() {
    return db.ref('pins').once('value')
      .then(snap => { state.pins = snap.val() || {}; })
      .catch(() => { state.pins = {}; });
  }

  function pinOf(id) { return String((state.pins || {})[id] || '').trim(); }

  function showPinError(msg) {
    const inp = el('pin-input');
    inp.classList.add('err'); inp.value = '';
    el('pin-hint').textContent = msg;
    setTimeout(() => inp.classList.remove('err'), 400);
  }

  function showLogin(preselect) {
    screen = 'login'; hideAll(); el('login').classList.remove('hidden');
    renderLoginGrid();
    if (preselect && state.members[preselect]) pickMember(preselect);
    else { state.pendingId = null; showStep('pick'); }
  }
  function showStep(which) {
    el('step-pick').classList.toggle('hidden', which !== 'pick');
    el('step-pin').classList.toggle('hidden', which !== 'pin');
  }

  /* ── 로그인 ───────────────────────────────────── */
  function renderLoginGrid() {
    const grid = el('login-grid');
    grid.innerHTML = '';
    state.list.forEach(m => {
      const b = document.createElement('button');
      b.className = 'member-pick';
      b.innerHTML =
        '<span class="avatar" style="--c:' + esc(m.color || '#8d8377') + '">' + esc(initials(m)) + '</span>' +
        '<span><span class="nm">' + esc(m.name) + '</span><span class="rl">' + esc(m.role || '') + '</span></span>';
      b.addEventListener('click', () => pickMember(m.id));
      grid.appendChild(b);
    });
  }

  function pickMember(id) {
    const m = state.members[id];
    if (!m) return;
    state.pendingId = id;
    el('pin-avatar').textContent = initials(m);
    el('pin-avatar').style.setProperty('--c', m.color || '#8d8377');
    el('pin-name').textContent = m.name;
    el('pin-role').textContent = m.role || '';
    const inp = el('pin-input');
    inp.value = ''; inp.classList.remove('err');
    el('pin-hint').textContent = 'PIN을 잊으시면 혀니에게 “내 PIN 알려줘”라고 하시면 됩니다.';
    showStep('pin');
    setTimeout(() => inp.focus(), 60);
  }

  function tryPin() {
    const m = state.members[state.pendingId];
    trace.push('tryPin ' + state.pendingId + ' ' + (m ? 'found' : 'missing') + ' authed=' + state.authed);
    const val = (el('pin-input').value || '').trim();
    if (!val) return showPinError('PIN을 입력해 주세요.');
    if (state.doorBusy) return;

    // 이미 오피스가 열려 있으면 PIN 만 맞춰 본다(멤버 바꾸기).
    if (state.authed && m) {
      if (val === pinOf(m.id)) { localStorage.setItem(LS_ID, m.id); enterApp(m.id); }
      else showPinError(DOOR_MSG.bad_pin);
      return;
    }
    // 이미 열려 있는데 멤버만 안 고른 경우 → 멤버 목록으로
    if (state.authed && !m) {
      loadPins().then(() => { state.booted = false; resolveInitialScreen(); });
      return;
    }

    // 잠금 상태: 프록시에 PIN 확인 → 오피스 계정 로그인 → PIN 맞는지 확인
    state.doorBusy = true;
    el('pin-hint').textContent = '오피스를 여는 중…';
    unlockOffice(val)
      .then(() => loadPins())
      .then(() => {
        const me = state.members[state.pendingId];
        if (me && val === pinOf(me.id)) { localStorage.setItem(LS_ID, me.id); enterApp(me.id); return; }
        // PIN 은 맞았지만 아직 멤버를 고르지 않은 경우(잠금 화면) → 멤버 목록
        if (!state.list.length) return;
        if (me) showPinError(DOOR_MSG.bad_pin);
        else { state.booted = false; resolveInitialScreen(); }
      })
      .catch(err => showPinError(String((err && err.message) || DOOR_MSG.server)))
      .then(() => { state.doorBusy = false; });
  }

  /* ── 입장 / 퇴장 ──────────────────────────────── */
  function enterApp(id) {
    const m = state.members[id];
    trace.push('enterApp ' + id + ' ' + (m ? 'ok' : 'missing'));
    if (!m || !m.id) return showLogin();
    if (state.me && state.me.id === id && screen === 'app') return;
    state.me = m;
    state.reply = null;
    screen = 'app'; hideAll(); el('app').classList.remove('hidden');
    renderAll(true);
    setSection('chat');
    goRoom(state.room, true);
    startPresence();
    setTimeout(() => { el('input').focus(); }, 150);
  }

  function logout() {
    const m = state.me;
    if (m) {
      db.ref('presence/' + m.id + '/sessions/' + SESSION_ID).remove().catch(() => {});
      db.ref('typing/' + state.room + '/' + m.id).remove().catch(() => {});
    }
    localStorage.removeItem(LS_ID);
    state.me = null; state.authed = false; screen = 'boot';
    try { auth.signOut(); } catch (e) {}
    const base = location.origin + location.pathname;
    location.replace(base);
  }

  /* ── Presence ─────────────────────────────────── */
  let presenceTimer = null;
  const SESSION_ID = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function startPresence() {
    const m = state.me; if (!m) return;
    trace.push('presence start ' + m.id);
    const root = db.ref('presence/' + m.id);
    const sess = root.child('sessions/' + SESSION_ID);
    sess.onDisconnect().remove();
    const beat = () => {
      sess.set({ ts: Date.now(), name: m.name }).catch(e => trace.push('presence fail ' + e.code));
      root.update({ lastSeen: Date.now() }).catch(() => {});
    };
    beat();
    clearInterval(presenceTimer);
    presenceTimer = setInterval(beat, 45000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) beat(); });
    window.addEventListener('pagehide', () => { try { sess.remove(); } catch (e) {} });
  }

  /* ── 입력 중 표시 ──────────────────────────────── */
  let typingClearTimer = null, lastTypingWrite = 0;
  function signalTyping() {
    const m = state.me; if (!m) return;
    const now = Date.now();
    if (now - lastTypingWrite > 1200) {
      lastTypingWrite = now;
      const r = db.ref('typing/' + state.room + '/' + m.id);
      r.set({ name: m.name, ts: Date.now() }).catch(() => {});
      r.onDisconnect().remove();
    }
    clearTimeout(typingClearTimer);
    typingClearTimer = setTimeout(() => {
      db.ref('typing/' + state.room + '/' + m.id).remove().catch(() => {});
      lastTypingWrite = 0;
    }, 6000);
  }

  /* ── 방 이동 ──────────────────────────────────── */
  function goRoom(id, silent) {
    if (!ROOM_MAP[id]) id = 'council';
    if (state.me && state.room && state.room !== id) {
      db.ref('typing/' + state.room + '/' + state.me.id).remove().catch(() => {});
    }
    state.room = id;
    state.reply = null;
    renderReply();
    state.seen[id] = Date.now();
    saveSeen();
    renderTabs(); renderChatHead(); renderMessages(true); renderTyping(); renderSidebar();
    if (!silent) closePeople();
  }

  function saveSeen() { try { localStorage.setItem(LS_SEEN, JSON.stringify(state.seen)); } catch (e) {} }
  function loadSeen() { try { state.seen = JSON.parse(localStorage.getItem(LS_SEEN) || '{}') || {}; } catch (e) { state.seen = {}; } }

  /* ── 렌더: 전체 ────────────────────────────────── */
  function renderAll(forceBottom) {
    renderHeader(); renderTabs(); renderChatHead(); renderMessages(forceBottom); renderSidebar(); renderTyping();
    renderReply();
    renderQuickMentions();
    if (state.me) el('me-chip').textContent = initials(state.me) + ' ' + state.me.name;
    const vt = el('ver-tag');
    if (vt) { vt.textContent = 'v' + APP_VERSION; vt.title = '앱 버전 v' + APP_VERSION; }
  }

  function renderHeader() {
    el('brand-sub').textContent = state.list.length + '인 오피스 · 실시간 협업 데스크';
    const on = state.list.filter(m => isOnline(m.id)).length;
    const pill = el('status-pill');
    if (!state.connected) {
      pill.className = 'status-pill off';
      pill.innerHTML = '<span class="dot"></span> 연결 중…';
    } else {
      pill.className = 'status-pill';
      pill.innerHTML = '<span class="dot"></span> ON <b>' + on + '</b>명';
    }
  }

  function renderTabs() {
    const wrap = el('tabs');
    wrap.innerHTML = '';
    ROOMS.forEach(r => {
      const msgs = (state.rooms[r.id] && state.rooms[r.id].messages) || {};
      const count = Object.keys(msgs).length;
      const seen = state.seen[r.id] || 0;
      const unread = Object.keys(msgs).filter(id => (msgs[id].ts || 0) > seen).length;
      const b = document.createElement('button');
      b.className = 'tab' + (state.room === r.id ? ' active' : '');
      b.style.setProperty('--rc', r.color);
      b.innerHTML = esc(r.emoji) + ' <span>' + esc(r.name) + '</span>' +
        ' <span class="cnt">' + count + '</span>' +
        (unread > 0 && state.room !== r.id ? '<span class="newdot"></span>' : '');
      b.addEventListener('click', () => goRoom(r.id));
      wrap.appendChild(b);
    });
  }

  function renderChatHead() {
    const r = ROOM_MAP[state.room];
    const msgs = (state.rooms[state.room] && state.rooms[state.room].messages) || {};
    el('room-title').textContent = r.emoji + ' ' + r.name;
    el('room-desc').textContent = r.desc;
    el('room-count').textContent = Object.keys(msgs).length + '개 메시지';
    if (state.me) el('me-chip').textContent = initials(state.me) + ' ' + state.me.name;
  }

  /* ── 렌더: 메시지 ──────────────────────────────── */
  function renderMessages(forceBottom) {
    const box = el('messages');
    const r = state.rooms[state.room];
    const raw = (r && r.messages) || {};
    const list = Object.keys(raw).map(id => Object.assign({ id: id }, raw[id]))
      .sort((a, b) => (a.ts || Number.MAX_SAFE_INTEGER) - (b.ts || Number.MAX_SAFE_INTEGER));

    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
    const prevTop = box.scrollTop;

    box.innerHTML = '';
    if (!list.length) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.innerHTML = '<div class="big">💬</div><div>아직 메시지가 없습니다.</div><div style="font-size:12px">첫 인사를 건네 보세요.</div>';
      box.appendChild(e);
    }

    let lastDay = null;
    list.forEach(msg => {
      const ts = msg.ts || Date.now();
      const dk = dayKey(ts);
      if (dk !== lastDay) {
        lastDay = dk;
        const sep = document.createElement('div');
        sep.className = 'day-sep';
        sep.innerHTML = '<span>' + esc(dayLabel(ts)) + '</span>';
        box.appendChild(sep);
      }
      box.appendChild(buildMessage(msg));
    });

    if (forceBottom || atBottom) box.scrollTop = box.scrollHeight;
    else box.scrollTop = prevTop;
  }

  function buildMessage(msg) {
    const m = memberById(msg.memberId) || { id: msg.memberId, name: msg.memberId || '알 수 없음', emoji: '🙂', role: '', color: '#8d8377' };
    const mine = state.me && msg.memberId === state.me.id;
    const wrap = document.createElement('div');
    wrap.className = 'msg' + (mine ? ' me' : '');
    wrap.dataset.id = msg.id;
    wrap.dataset.author = msg.memberId || '';

    const av = document.createElement('div');
    av.className = 'avatar';
    av.style.setProperty('--c', m.color || '#8d8377');
    av.textContent = initials(m);

    const body = document.createElement('div');
    body.className = 'msg-body';

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.innerHTML = '<span class="who">' + esc(m.name) + '</span>' +
      (m.role ? '<span class="role">' + esc(m.role) + '</span>' : '') +
      (msg.auto ? '<span class="auto-tag">자동응답</span>' : '') +
      '<span class="time">' + esc(fmtTime(msg.ts)) + '</span>';

    const bubble = document.createElement('div');
    bubble.className = 'bubble';

    if (msg.replyTo && msg.replyTo.text) {
      const q = document.createElement('div');
      q.className = 'quote';
      q.innerHTML = '<span class="q-who">' + esc(memberName(msg.replyTo.memberId) || msg.replyTo.memberId || '') + '</span>' +
        '<span class="q-text">' + esc(String(msg.replyTo.text).slice(0, 160)) + '</span>';
      q.addEventListener('click', () => jumpTo(msg.replyTo.id));
      bubble.appendChild(q);
    }

    const attBlock = buildAttachmentBlock(msg);
    if (attBlock) bubble.appendChild(attBlock);

    if (String(msg.text || '').trim()) {
      const text = document.createElement('div');
      text.className = 'text';
      text.innerHTML = renderRichText(msg.text || '');
      bubble.appendChild(text);
    }

    const reactions = msg.reactions || {};
    const keys = Object.keys(reactions).filter(k => reactions[k] && Object.keys(reactions[k]).length);
    if (keys.length) {
      const re = document.createElement('div');
      re.className = 'reactions';
      keys.forEach(k => {
        const who = Object.keys(reactions[k] || {});
        const chip = document.createElement('button');
        chip.className = 'react' + (state.me && reactions[k][state.me.id] ? ' mine' : '');
        chip.innerHTML = '<span>' + esc(k) + '</span><b>' + who.length + '</b>';
        chip.title = who.map(memberName).join(', ');
        chip.addEventListener('click', e => { e.stopPropagation(); toggleReaction(msg.id, k); });
        re.appendChild(chip);
      });
      bubble.appendChild(re);
    }

    body.appendChild(meta);
    body.appendChild(bubble);
    body.appendChild(buildActions(msg, mine));
    wrap.appendChild(av);
    wrap.appendChild(body);

    if (isTouchy()) {
      bubble.addEventListener('click', e => {
        if (e.target.closest('a, .quote, .react')) return;
        e.stopPropagation();
        document.querySelectorAll('.msg.open').forEach(x => { if (x !== wrap) x.classList.remove('open'); });
        wrap.classList.toggle('open');
      });
    }
    return wrap;
  }

  function buildAttachmentBlock(msg) {
    const atts = normFiles(msg.files);
    if (!atts.length) return null;
    const wrap = document.createElement('div');
    wrap.className = 'att-wrap';
    const imgs = atts.filter(a => a.kind === 'image');
    const files = atts.filter(a => a.kind !== 'image');

    if (imgs.length) {
      const row = document.createElement('div');
      row.className = 'att-imgs';
      imgs.forEach(a => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'att-img-btn loading';
        btn.title = (a.name || '사진') + ' — 눌러서 크게 보기';
        const img = document.createElement('img');
        img.alt = a.name || '사진';
        btn.appendChild(img);
        btn.addEventListener('click', e => { e.stopPropagation(); openLightbox(a); });
        row.appendChild(btn);
        getFileData(a.id).then(d => {
          btn.classList.remove('loading');
          if (!d) { btn.title = '사진을 불러오지 못했습니다'; return; }
          img.src = d;
        });
      });
      wrap.appendChild(row);
    }

    files.forEach(a => {
      const card = document.createElement('div');
      card.className = 'att-file';
      card.innerHTML =
        '<span class="fic">' + fileIcon(a.name) + '</span>' +
        '<span class="f-info"><span class="f-nm">' + esc(a.name || '파일') + '</span>' +
        '<span class="f-sz">' + esc(sizeLabel(a.size)) + '</span></span>' +
        '<button class="f-dl" type="button">다운로드</button>';
      card.querySelector('.f-dl').addEventListener('click', e => { e.stopPropagation(); downloadAttachment(a); });
      wrap.appendChild(card);
    });

    return wrap;
  }

  function buildActions(msg, mine) {
    const bar = document.createElement('div');
    bar.className = 'msg-actions';
    const mk = (label, title, fn, cls) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.title = title;
      if (cls) b.className = cls;
      b.addEventListener('click', e => { e.stopPropagation(); fn(); });
      return b;
    };
    bar.appendChild(mk('↩', '답글', () => setReply(msg)));
    const sep = document.createElement('span'); sep.className = 'sep'; bar.appendChild(sep);
    ['❤️', '👍', '😄'].forEach(em => {
      bar.appendChild(mk(em, em + ' 반응', () => toggleReaction(msg.id, em)));
    });
    if (mine) {
      const s2 = document.createElement('span'); s2.className = 'sep'; bar.appendChild(s2);
      bar.appendChild(mk('🗑', '삭제', () => deleteMessage(msg), 'del'));
    }
    return bar;
  }

  function jumpTo(id) {
    if (!id) return;
    const n = document.querySelector('.msg[data-id="' + CSS.escape(String(id)) + '"]');
    if (!n) return;
    n.scrollIntoView({ behavior: 'smooth', block: 'center' });
    n.style.transition = 'background .4s';
    n.style.background = 'rgba(194,96,63,.08)';
    setTimeout(() => { n.style.background = ''; }, 1200);
  }

  /* ── 답글 ─────────────────────────────────────── */
  function setReply(msg) {
    state.reply = { id: msg.id, memberId: msg.memberId, text: String(msg.text || '').slice(0, 200) };
    renderReply();
    el('input').focus();
  }
  function renderReply() {
    const box = el('reply-preview');
    if (!state.reply) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    el('rp-who').textContent = memberName(state.reply.memberId) || '';
    el('rp-text').textContent = state.reply.text.replace(/\s+/g, ' ');
  }

  /* ── 전송 ─────────────────────────────────────── */
  let sending = false;
  function send() {
    const ta = el('input');
    const text = (ta.value || '').replace(/\s+$/, '');
    const atts = state.pending.slice();
    if ((!text.trim() && !atts.length) || !state.me || sending) return;
    sending = true;
    el('send').disabled = true;
    const payload = {
      memberId: state.me.id,
      text: text.slice(0, 4000),
      ts: TS,
      replyTo: state.reply ? { id: state.reply.id, memberId: state.reply.memberId, text: state.reply.text } : null
    };
    if (atts.length) {
      payload.files = atts.map(a => ({
        id: a.id, name: a.name, size: a.size, type: a.type, kind: a.kind, w: a.w || 0, h: a.h || 0
      }));
    }
    const roomId = state.room;
    const finish = () => { sending = false; el('send').disabled = false; };

    // 1) 첨부 본문(files/<id>) 먼저 올리고 2) 메시지를 남긴다
    const uploads = atts.map(a => db.ref('files/' + a.id).set({
      name: a.name, type: a.type, size: a.size, kind: a.kind,
      w: a.w || 0, h: a.h || 0, data: a.data, ts: Date.now(), by: state.me.id
    }));

    Promise.all(uploads).then(() => {
      const ref = db.ref('rooms/' + roomId + '/messages').push(payload);
      const newId = ref.key;
      ref.then(() => {
        ta.value = ''; autoGrow(ta);
        state.pending = []; renderPending();
        state.reply = null; renderReply();
        db.ref('typing/' + roomId + '/' + state.me.id).remove().catch(() => {});
        scrollBottom(true);
        finish();
        callAiMembers(roomId, Object.assign({ id: newId }, payload), atts);
      }, err => {
        console.error(err);
        toast('전송하지 못했습니다. 연결을 확인해 주세요.');
        finish();
      });
    }).catch(err => {
      console.error('첨부 업로드 실패', err);
      toast('사진·파일을 올리지 못했습니다. 잠시 뒤 다시 보내 주세요.');
      finish();
    });
  }

  function scrollBottom(force) {
    const box = el('messages');
    if (force) {
      requestAnimationFrame(() => {
        if (box) box.scrollTop = box.scrollHeight;
        window.scrollTo(0, Math.max(document.body.scrollHeight, document.documentElement.scrollHeight));
      });
    }
  }

  /* ── AI 멤버 자동응답 ────────────────────────────
     · 사람이 보낸 메시지에서 AI 멤버 이름(@이름 또는 이름)을 찾아 그 멤버로 답글을 남깁니다.
     · AI가 쓴 답글은 auto:true 로 기록되고, auto 메시지는 다시 AI를 부르지 않습니다(무한 반복 방지).
     · AI 이름으로 로그인한 화면에서는 자동응답이 돌지 않습니다. */
  const aiBusy = {};

  function findAiTargets(text, senderId) {
    const src = String(text || '');
    const hits = [];
    state.list.forEach(m => {
      if (!m || m.kind !== 'ai' || m.id === senderId) return;
      const name = String(m.name || '').trim();
      if (!name) return;
      if (src.indexOf('@' + name) !== -1) { hits.push({ m: m, rank: 0 }); return; }
      // 이름만 있어도 부르는 것으로 본다 (조사·호격이 붙어도 인식: 혀니야 / 제미나이한테 / 클로드는 …)
      const re = new RegExp('(^|[^가-힣A-Za-z0-9_])' + escRe(name) +
        '($|[^가-힣A-Za-z0-9_]|야|아|님|한테|에게|한테서|께|이랑|랑|와|과|은|는|이|가|을|를|도|만|부터|까지)');
      if (re.test(src)) hits.push({ m: m, rank: 1 });
    });
    hits.sort((a, b) => a.rank - b.rank || (a.m.order || 99) - (b.m.order || 99));
    return hits.slice(0, AI_ENGINE.maxPerMessage).map(h => h.m);
  }

  /* 누가 답할지 정한다.
     · @all / @전체   → AI 전원
     · @이름 / 이름   → 그 AI (최대 2명)
     · 아무도 안 부름  → 기본 비서(혀니). 답글을 단 상대가 AI면 그 AI. */
  function planReplies(text, senderId, replyTo) {
    const src = String(text || '');
    const ais = state.list.filter(m => m && m.kind === 'ai' && m.id !== senderId);
    if (ALL_RE.test(src)) {
      return { targets: ais.slice().sort((a, b) => (a.order || 99) - (b.order || 99)), all: true };
    }
    const hits = findAiTargets(src, senderId);
    if (hits.length) return { targets: hits, all: false };

    if (replyTo && replyTo.memberId) {
      const t = state.members[replyTo.memberId];
      if (t && t.kind === 'ai' && t.id !== senderId) return { targets: [t], all: false, fallback: true };
    }
    const def = state.members[DEFAULT_AI] || ais[0];
    if (def && def.kind === 'ai' && def.id !== senderId) return { targets: [def], all: false, fallback: true };
    return { targets: [], all: false };
  }

  /* 여러 창이 켜져 있어도 한 메시지에 한 AI는 한 번만 답하도록 선점한다. */
  function claimReply(triggerId, memberId) {
    if (!triggerId) return Promise.resolve(true);
    return db.ref('claims/' + triggerId + '/' + memberId)
      .transaction(cur => (cur === null ? { ts: Date.now(), by: SESSION_ID } : undefined))
      .then(res => !!(res && res.committed))
      .catch(() => true);
  }

  function callAiMembers(roomId, trigger, localAtts) {
    if (!state.me || state.me.kind === 'ai') return;
    if (trigger.auto) return;
    const plan = planReplies(trigger.text, state.me.id, trigger.replyTo);
    if (!plan.targets.length) return;
    const total = plan.targets.length;
    (async () => {
      let ok = 0;
      for (let i = 0; i < plan.targets.length; i++) {
        const m = plan.targets[i];
        if (await claimReply(trigger.id, m.id)) {
          const done = await aiReply(roomId, m, trigger, { all: plan.all, idx: i, total: total }, localAtts);
          if (done) ok++;
        }
        if (i < plan.targets.length - 1) await sleep(AI_ENGINE.allGapMs);
      }
      if (plan.all && ok < total && state.room === roomId) {
        toast('전원응답 ' + ok + '/' + total + '명이 답했습니다 — 못한 멤버는 다시 불러 주세요');
      }
    })().catch(e => console.warn('AI 순차 응답 오류', e));
  }

  function attachNote(m) {
    const fs = normFiles(m && m.files);
    if (!fs.length) return '';
    const imgs = fs.filter(f => f.kind === 'image').length;
    const others = fs.length - imgs;
    const parts = [];
    if (imgs) parts.push('사진 ' + imgs + '장');
    if (others) parts.push('파일 ' + others + '개');
    return ' [' + parts.join(', ') + ' 첨부]';
  }

  function aiContext(roomId, trigger) {
    const raw = (state.rooms[roomId] || {}).messages || {};
    const list = Object.keys(raw).map(id => Object.assign({ id: id }, raw[id]))
      .sort((a, b) => (a.ts || 0) - (b.ts || 0))
      .slice(-AI_ENGINE.contextSize)
      .map(m => ({
        name: memberName(m.memberId),
        ai: (memberById(m.memberId) || {}).kind === 'ai',
        text: (String(m.raw || m.text || '') + attachNote(m)).trim().slice(0, m.raw ? 900 : 700)
      }));
    // 방금 보낸 메시지가 아직 목록에 반영되지 않았을 수 있으니 마지막에 확실히 붙인다
    if (trigger && (trigger.text || normFiles(trigger.files).length)) {
      const t = (String(trigger.text || '') + attachNote(trigger)).trim().slice(0, 700);
      const last = list[list.length - 1];
      if (!last || last.text !== t) {
        list.push({ name: memberName(trigger.memberId), ai: false, text: t });
      }
    }
    return list;
  }

  function imagesForTrigger(trigger, localAtts) {
    const metas = normFiles(trigger && trigger.files).filter(f => f.kind === 'image').slice(0, AI_ENGINE.maxImages);
    if (!metas.length) return Promise.resolve([]);
    const local = {};
    (localAtts || []).forEach(a => { if (a && a.id && a.data) local[a.id] = a.data; });
    return Promise.all(metas.map(f => {
      const p = local[f.id] ? Promise.resolve(local[f.id]) : getFileData(f.id);
      return p.then(d => {
        const m = /^data:([^;,]+);base64,([\s\S]*)$/.exec(d || '');
        return m ? { mimeType: m[1], data: m[2] } : null;
      }).catch(() => null);
    })).then(list => list.filter(Boolean));
  }

  function postEngine(body, attempt) {
    const ctrl = window.AbortController ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), AI_ENGINE.timeoutMs) : null;
    return fetch(AI_ENGINE.proxy, {
      method: 'POST',
      // Apps Script 는 CORS preflight(OPTIONS)를 지원하지 않으므로
      // 단순 요청(text/plain)으로 보내 302 리다이렉트·JSON 응답을 그대로 받는다.
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(res => res.json().catch(() => null).then(data => {
      if (timer) clearTimeout(timer);
      if (!res.ok || !data || !data.ok) {
        throw new Error((data && (data.error || data.message)) || ('HTTP ' + res.status));
      }
      return String(data.text || '').trim();
    })).catch(err => {
      if (timer) clearTimeout(timer);
      const msg = String((err && err.message) || '');
      // 무료 등급 분당 제한(429/RESOURCE_EXHAUSTED)이면 잠시 쉬었다 한 번 더
      if (attempt < 2 && /429|resource_exhausted|quota|rate.?limit|overloaded/i.test(msg)) {
        return sleep(2500).then(() => postEngine(body, attempt + 1));
      }
      throw err;
    });
  }

  function decodeTextDataUrl(dataUrl, isHtml) {
    try {
      const m = /^data:[^;,]+(?:;charset=[^;,]+)?;base64,([\s\S]*)$/i.exec(String(dataUrl || ''));
      if (!m) return '';
      const bin = atob(m[1].replace(/\s/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      let txt = new TextDecoder('utf-8').decode(bytes);
      if (isHtml) {
        txt = txt.replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<[^>]+>/g, ' ');
      }
      return txt.replace(/\s+/g, ' ').trim().slice(0, 1800);
    } catch (e) {
      return '';
    }
  }

  function contextFilesForRoom(roomId) {
    const raw = (state.rooms[roomId] || {}).messages || {};
    const list = Object.keys(raw).map(id => Object.assign({ id: id }, raw[id]))
      .sort((a, b) => (b.ts || 0) - (a.ts || 0))
      .slice(0, AI_ENGINE.contextSize);
    const candidates = [];
    const seen = {};
    list.forEach(m => {
      normFiles(m.files).forEach(f => {
        if (candidates.length >= 3 || !f.id || seen[f.id]) return;
        const ext = extOf(f.name || '');
        const mime = String(f.mime || '').toLowerCase();
        const isText = mime.indexOf('text/') === 0 || mime.indexOf('json') >= 0 ||
          ['html', 'htm', 'txt', 'md', 'csv', 'json', 'xml'].indexOf(ext) >= 0;
        if (!isText) return;
        seen[f.id] = 1;
        candidates.push({ id: f.id, name: f.name || '문서', isHtml: ext === 'html' || ext === 'htm' || mime.indexOf('html') >= 0 });
      });
    });
    if (!candidates.length) return Promise.resolve([]);
    return Promise.all(candidates.map(c =>
      getFileData(c.id).then(d => {
        const text = decodeTextDataUrl(d, c.isHtml);
        return text ? { name: c.name, text: text } : null;
      }).catch(() => null)
    )).then(arr => arr.filter(Boolean));
  }

  function askAiEngine(roomId, member, trigger, meta, localAtts) {
    return Promise.all([
      imagesForTrigger(trigger, localAtts),
      contextFilesForRoom(roomId)
    ]).then(([images, contextFiles]) => {
      const memos = memoItems().slice(0, 5).map(m => String(m.text || '').trim().slice(0, 500)).filter(Boolean);
      const body = {
        memberId: member.id,
        memberName: member.name,
        memberRole: member.role || '',
        room: roomId,
        all: !!(meta && meta.all),
        index: meta && meta.total > 1 ? meta.idx + 1 : 0,
        total: (meta && meta.total) || 1,
        messages: aiContext(roomId, trigger)
      };
      if (images.length) body.images = images;
      if (contextFiles.length) body.contextFiles = contextFiles;
      if (memos.length) body.memos = memos;
      return postEngine(body, 0);
    });
  }

  /* ── AI 결과물 처리 (v27) ────────────────────────
     AI 답변 끝의 [[DOC:]]·[[FILE:]]·[[TASK:]]·[[MEMO:]] 태그를 읽어
     파일 첨부 · 작업실 할 일 · 메모로 바꾸고, 말풍선에서는 태그를 지운다. */

  function parseAiOutput(raw) {
    const src = String(raw || '');
    const files = [], tasks = [], memos = [];
    let text = src.replace(TAG_BLOCK_RE, (m, kind, name, body) => {
      files.push({
        doc: String(kind).toUpperCase() === 'DOC',
        name: String(name || '').trim(),
        body: String(body || '').replace(/^\s*\n+/, '').replace(/\s+$/, '')
      });
      return '';
    });
    text = text.replace(TAG_TASK_RE, (m, spec) => {
      const parts = String(spec || '').split('|');
      tasks.push({ title: String(parts[0] || '').trim(), owner: String(parts[1] || '').trim() });
      return '';
    });
    text = text.replace(TAG_MEMO_RE, (m, body) => {
      const t = String(body || '').trim();
      if (t) memos.push(t);
      return '';
    });
    text = text.replace(TAG_LEFTOVER_RE, '');
    text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { text: text, files: files, tasks: tasks, memos: memos };
  }

  const MIME_BY_EXT = {
    html: 'text/html', htm: 'text/html', txt: 'text/plain', md: 'text/markdown',
    csv: 'text/csv', json: 'application/json', xml: 'application/xml'
  };

  function extOf(name) {
    const m = /\.([A-Za-z0-9]{2,5})$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function safeFileName(name, fallbackExt) {
    let n = String(name || '')
      .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+/, '')
      .trim()
      .slice(0, 60)
      .trim();
    if (!n) n = '오피스 문서';
    if (!extOf(n)) n = n + '.' + (fallbackExt || 'txt');
    return n;
  }

  /* 글자 → UTF-8 base64 data URL (다운로드·미리보기 모두 이 형식을 그대로 쓴다) */
  function textToDataUrl(text, mime) {
    const bytes = new TextEncoder().encode(String(text || ''));
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return 'data:' + (mime || 'text/plain') + ';charset=utf-8;base64,' + btoa(bin);
  }

  function mdInline(s) {
    return String(s)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function mdTableHtml(rows) {
    const cells = rows.map(r => {
      const arr = r.split('|').map(c => c.trim());
      if (arr.length && arr[0] === '') arr.shift();
      if (arr.length && arr[arr.length - 1] === '') arr.pop();
      return arr;
    });
    const head = cells[0] || [];
    let html = '<table><thead><tr>' + head.map(c => '<th>' + mdInline(c) + '</th>').join('') + '</tr></thead><tbody>';
    for (let i = 1; i < cells.length; i++) {
      html += '<tr>' + cells[i].map(c => '<td>' + mdInline(c) + '</td>').join('') + '</tr>';
    }
    return html + '</tbody></table>';
  }

  /* AI가 준 마크다운/텍스트를 인쇄·모바일에서 읽기 좋은 HTML로 바꿔 준다. */
  function mdToHtml(src) {
    const lines = esc(String(src || '')).replace(/\r/g, '').split('\n');
    const out = [];
    let list = null, para = [], table = null;
    const closeList = () => { if (list) { out.push('</' + list + '>'); list = null; } };
    const flushPara = () => { if (para.length) { out.push('<p>' + para.map(mdInline).join('<br>') + '</p>'); para = []; } };
    const flushTable = () => { if (table) { out.push(mdTableHtml(table)); table = null; } };
    const flushAll = () => { flushPara(); closeList(); flushTable(); };

    lines.forEach(line0 => {
      const line = line0.replace(/\s+$/, '');
      const t = line.trim();
      if (!t) { flushAll(); return; }
      let m;
      if (/^\|.*\|$/.test(t)) {
        if (/^\|[\s:|-]+\|$/.test(t) && t.indexOf('-') >= 0) return;   // |---|---| 구분줄
        flushPara(); closeList();
        (table = table || []).push(t);
        return;
      }
      flushTable();
      if ((m = /^(#{1,6})\s+(.*)$/.exec(t))) {
        flushAll();
        const lv = m[1].length <= 2 ? 2 : 3;
        out.push('<h' + lv + '>' + mdInline(m[2]) + '</h' + lv + '>');
        return;
      }
      if ((m = /^[-*•·]\s+(.*)$/.exec(t))) {
        flushPara();
        if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
        out.push('<li>' + mdInline(m[1]) + '</li>');
        return;
      }
      if ((m = /^\d+[.)]\s+(.*)$/.exec(t))) {
        flushPara();
        if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
        out.push('<li>' + mdInline(m[1]) + '</li>');
        return;
      }
      if (/^([-*_=])\1{2,}$/.test(t)) { flushAll(); out.push('<hr>'); return; }
      closeList();
      para.push(t);
    });
    flushAll();
    return out.join('\n');
  }

  function todayLabel() {
    const d = new Date();
    const w = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + w + ')';
  }

  const DOC_CSS = `
:root{--ink:#1f1d1a;--muted:#6b6560;--line:#ddd6cc;--bg:#f6f3ee}
*{box-sizing:border-box}
body{margin:0;padding:28px 16px 60px;background:var(--bg);color:var(--ink);
 font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR','Segoe UI',sans-serif;
 font-size:16px;line-height:1.75;-webkit-text-size-adjust:100%}
.doc{max-width:760px;margin:0 auto;background:#fff;padding:44px 42px 52px;border:1px solid var(--line);border-radius:4px}
.doc h1{font-size:26px;line-height:1.35;margin:0 0 8px;letter-spacing:-.02em}
.doc .meta{color:var(--muted);font-size:13px;padding-bottom:16px;margin-bottom:26px;border-bottom:2px solid var(--ink)}
.doc h2{font-size:19px;margin:30px 0 10px;letter-spacing:-.01em}
.doc h3{font-size:16px;margin:22px 0 8px}
.doc p{margin:0 0 12px}
.doc ul,.doc ol{margin:0 0 14px;padding-left:22px}
.doc li{margin:0 0 6px}
.doc table{width:100%;border-collapse:collapse;margin:6px 0 16px;font-size:14.5px}
.doc th,.doc td{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
.doc th{background:#f3efe7;font-weight:700}
.doc strong{font-weight:700}
.doc code{background:#f3efe7;padding:1px 5px;border-radius:3px;font-size:14px}
.doc hr{border:0;border-top:1px solid var(--line);margin:24px 0}
.doc .foot{margin-top:34px;padding-top:14px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}
@media print{body{background:#fff;padding:0}.doc{max-width:none;border:0;border-radius:0;padding:0;box-shadow:none}
 .doc h2{page-break-after:avoid}.doc table{page-break-inside:avoid}}
@media (max-width:560px){body{background:#fff;padding:0}.doc{border:0;border-radius:0;padding:24px 18px 40px}}
`;

  function buildDocHtml(title, body, byName) {
    const t = esc(String(title || '문서').trim() || '문서');
    return [
      '<!DOCTYPE html>',
      '<html lang="ko"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      '<title>' + t + '</title>',
      '<style>' + DOC_CSS + '</style></head><body>',
      '<article class="doc">',
      '<h1>' + t + '</h1>',
      '<div class="meta">연경 오피스' + (byName ? ' · ' + esc(byName) : '') + ' · ' + esc(todayLabel()) + '</div>',
      mdToHtml(body),
      '<div class="foot">연경 오피스에서 만든 문서입니다. 인쇄하거나 저장해서 쓰세요.</div>',
      '</article></body></html>'
    ].join('\n');
  }

  /* AI가 <html> 없이 본문 조각(표·목록)만 준 경우에도 바로 열리는 문서로 만든다. */
  function wrapLooseHtml(title, content) {
    return [
      '<!DOCTYPE html>',
      '<html lang="ko"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      '<title>' + esc(title) + '</title>',
      '<style>' + DOC_CSS + '</style></head><body>',
      '<article class="doc">',
      '<h1>' + esc(title) + '</h1>',
      '<div class="meta">연경 오피스 · ' + esc(todayLabel()) + '</div>',
      String(content || ''),
      '<div class="foot">연경 오피스에서 만든 문서입니다.</div>',
      '</article></body></html>'
    ].join('\n');
  }

  /* 태그 하나를 실제 저장할 파일 내용으로 바꾼다. */
  function buildGeneratedFile(f, byName) {
    const body = String(f.body || '').slice(0, RESULT.maxChars);
    if (!body.trim()) return null;
    let name, content, mime, size;
    if (f.doc) {
      const title = String(f.name || '문서').replace(/\.[A-Za-z0-9]{2,5}$/, '').trim() || '문서';
      name = safeFileName(title + '.html', 'html');
      content = buildDocHtml(title, body, byName);
      mime = 'text/html';
    } else {
      name = safeFileName(f.name, 'txt');
      const ext = extOf(name);
      mime = MIME_BY_EXT[ext] || 'text/plain';
      if (ext === 'html' || ext === 'htm') {
        let html = body.replace(/<script[\s\S]*?<\/script>/gi, '');
        const title = name.replace(/\.[A-Za-z0-9]{2,5}$/, '');
        if (!/<html[\s>]/i.test(html)) html = wrapLooseHtml(title, html);
        else if (!/<meta[^>]+charset/i.test(html)) {
          html = html.replace(/<head[^>]*>/i, m => m + '<meta charset="utf-8">');
        }
        content = html;
      } else {
        content = body;
      }
    }
    size = new TextEncoder().encode(content).length;
    if (size > 700000) return null;   // 너무 큰 결과물은 저장하지 않는다
    const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    return { id: id, name: name, type: mime, size: size, data: textToDataUrl(content, mime) };
  }

  function resolveMemberId(v) {
    const key = String(v || '').trim();
    if (!key) return '';
    if (state.members[key]) return key;
    const low = key.toLowerCase();
    const hit = state.list.find(m => String(m.name || '').toLowerCase() === low || String(m.id || '').toLowerCase() === low);
    return hit ? hit.id : '';
  }

  function isDuplicateTask(title) {
    const now = Date.now();
    return Object.keys(state.tasks || {}).some(id => {
      const t = state.tasks[id];
      return t && String(t.title || '').trim() === title && now - (t.ts || 0) < RESULT.dupWindowMs;
    });
  }

  function isDuplicateMemo(text) {
    const now = Date.now();
    return Object.keys(state.memos || {}).some(id => {
      const m = state.memos[id];
      return m && String(m.text || '').trim() === text && now - (m.ts || 0) < RESULT.dupWindowMs;
    });
  }

  /* AI 답변 하나를 파일·작업실·메모·채팅 메시지로 나눠 저장한다. */
  function saveAiResults(roomId, member, trigger, rawText, parsed) {
    const notes = [];
    const metas = [];
    const writes = [];
    const taskTitles = [];
    let memoCount = 0;

    (parsed.files || []).slice(0, RESULT.maxFiles).forEach(f => {
      const built = buildGeneratedFile(f, member.name);
      if (!built) return;
      metas.push({ id: built.id, name: built.name, size: built.size, type: built.type, kind: 'file', w: 0, h: 0 });
      writes.push(db.ref('files/' + built.id).set({
        name: built.name, type: built.type, size: built.size, kind: 'file', w: 0, h: 0,
        data: built.data, ts: Date.now(), by: member.id, auto: true
      }).catch(err => {
        console.warn('결과물 파일 저장 실패', built.name, err);
        const i = metas.findIndex(x => x.id === built.id);
        if (i >= 0) metas.splice(i, 1);
      }));
    });

    (parsed.tasks || []).slice(0, RESULT.maxTasks).forEach(t => {
      const title = String(t.title || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!title || isDuplicateTask(title)) return;
      const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      writes.push(db.ref('tasks/' + id).set({
        title: title, status: 'todo', owner: resolveMemberId(t.owner), due: '',
        by: member.id, ts: Date.now(), updated: Date.now(), auto: true
      }).then(() => { taskTitles.push(title); }).catch(err => console.warn('할 일 저장 실패', err)));
    });

    (parsed.memos || []).slice(0, RESULT.maxMemos).forEach(txt => {
      const body = String(txt || '').trim().slice(0, 4000);
      if (!body || isDuplicateMemo(body)) return;
      const id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      writes.push(db.ref('memos/' + id).set({
        text: body, by: member.id, ts: Date.now(), updated: Date.now(), auto: true
      }).then(() => { memoCount++; }).catch(err => console.warn('메모 저장 실패', err)));
    });

    return Promise.all(writes).then(() => {
      if (metas.length) notes.push('📎 ' + metas.map(m => m.name).join(', ') + ' 파일 첨부');
      if (taskTitles.length) notes.push('📋 작업실에 등록: ' + taskTitles.join(', '));
      if (memoCount) notes.push('📝 메모에 저장');

      const clean = String(parsed.text || '').trim().slice(0, 1200);
      let body = clean;
      if (notes.length) body = (clean ? clean + '\n\n' : '') + '(' + notes.join(' · ') + ')';
      if (!body) body = '📎 결과물을 만들어 두었습니다.';

      const payload = {
        memberId: member.id,
        text: body,
        ts: TS,
        auto: true,
        replyTo: {
          id: trigger.id,
          memberId: trigger.memberId,
          text: String(trigger.text || '').slice(0, 200) || (normFiles(trigger.files).length ? '📎 사진·파일' : '')
        }
      };
      if (metas.length) payload.files = metas;
      if (rawText) payload.raw = String(rawText).slice(0, 6000);
      return db.ref('rooms/' + roomId + '/messages').push(payload);
    });
  }

  function aiReply(roomId, member, trigger, meta, localAtts) {
    const key = roomId + '/' + member.id;
    if (aiBusy[key]) return Promise.resolve(false);
    aiBusy[key] = true;
    const typingRef = db.ref('typing/' + roomId + '/' + member.id);
    const beatTyping = () => typingRef.set({ name: member.name, ts: Date.now() }).catch(() => {});
    beatTyping();
    const beat = setInterval(beatTyping, 3500);
    return askAiEngine(roomId, member, trigger, meta, localAtts).then(text => {
      if (!text) return false;
      const parsed = parseAiOutput(text);
      return saveAiResults(roomId, member, trigger, text, parsed).then(() => true);
    }).catch(err => {
      console.warn('AI 응답 실패', member.name, err);
      // 실패한 답글은 선점을 풀어 다시 부를 수 있게 한다
      db.ref('claims/' + trigger.id + '/' + member.id).remove().catch(() => {});
      if (state.room === roomId && !(meta && meta.all)) {
        toast(member.name + ' 연결이 잠시 막혔어요. 조금 뒤에 다시 불러 주세요.');
      }
      return false;
    }).then(ok => {
      clearInterval(beat);
      typingRef.remove().catch(() => {});
      delete aiBusy[key];
      return ok === true;
    });
  }

  function toggleReaction(msgId, emoji) {
    if (!state.me) return;
    const r = db.ref('rooms/' + state.room + '/messages/' + msgId + '/reactions/' + emoji + '/' + state.me.id);
    const msg = ((state.rooms[state.room] || {}).messages || {})[msgId] || {};
    const mine = msg.reactions && msg.reactions[emoji] && msg.reactions[emoji][state.me.id];
    r.set(mine ? null : true).catch(() => toast('반응을 저장하지 못했습니다.'));
  }

  function deleteMessage(msg) {
    if (!state.me || msg.memberId !== state.me.id) return;
    if (!confirm('이 메시지를 삭제할까요?')) return;
    const roomId = state.room;
    db.ref('rooms/' + roomId + '/messages/' + msg.id).remove().catch(() => toast('삭제하지 못했습니다.'));
    normFiles(msg.files).forEach(a => { if (a && a.id) db.ref('files/' + a.id).remove().catch(() => {}); });
    db.ref('claims/' + msg.id).remove().catch(() => {});
  }

  /* ── 렌더: 사이드바(멤버) ──────────────────────── */
  function renderSidebar() {
    el('member-count').textContent = state.list.length + '명';
    const list = el('member-list');
    list.innerHTML = '';
    state.list.forEach(m => {
      const p = state.presence[m.id] || {};
      const online = isOnline(m.id);
      const row = document.createElement('div');
      row.className = 'member-row' + (online ? ' online' : '');
      const meTag = state.me && state.me.id === m.id ? '<span class="me-tag">나</span>' : '';
      const statusText = online ? '온라인' : (m.kind === 'ai' ? '대기 중' : fmtLastSeen(p.lastSeen));
      row.innerHTML =
        '<span class="avatar" style="--c:' + esc(m.color || '#8d8377') + '">' + esc(initials(m)) + '</span>' +
        '<span class="info"><span class="nm">' + esc(m.name) + meTag + '</span>' +
        '<span class="rl">' + esc(m.role || '') + '</span></span>' +
        '<span class="st"><span class="d"></span>' + esc(statusText) + '</span>';
      list.appendChild(row);
    });
  }

  function renderTyping() {
    const box = el('typing-line');
    const t = state.typing[state.room] || {};
    const now = Date.now();
    const names = Object.keys(t)
      .filter(id => !state.me || id !== state.me.id)
      .filter(id => t[id] && t[id].ts && now - t[id].ts < 12000)
      .map(id => (t[id].name || memberName(id)));
    box.textContent = names.length ? (names.slice(0, 3).join(', ') + '님이 입력 중…') : '';
  }

  /* ── 멘션 자동완성 ─────────────────────────────── */
  let mentionSel = 0, mentionItems = [];
  const ALL_ITEM = { id: '__all', name: 'all', role: 'AI 7명 전원에게', emoji: '📣', color: '#c2603f', kind: 'all' };

  function updateMentionPop() {
    const ta = el('input');
    const caret = ta.selectionStart || 0;
    const before = ta.value.slice(0, caret);
    const mm = before.match(/(^|[\s\n])@([^\s@]{0,12})$/);
    const pop = el('mention-pop');
    if (!mm) { pop.classList.add('hidden'); mentionItems = []; return; }
    const q = mm[2].replace(/\s/g, '').toLowerCase();
    mentionItems = [];
    if (!q || 'all'.indexOf(q) === 0 || '전체'.indexOf(q) === 0 || '전원'.indexOf(q) === 0) {
      mentionItems.push(ALL_ITEM);
    }
    mentionItems = mentionItems.concat(
      state.list.filter(m => m.name.replace(/\s/g, '').toLowerCase().includes(q)).slice(0, 8)
    );
    if (!mentionItems.length) { pop.classList.add('hidden'); return; }
    mentionSel = 0;
    pop.innerHTML = '';
    mentionItems.forEach((m, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mention-item' + (i === 0 ? ' sel' : '');
      b.innerHTML = '<span class="avatar sm" style="--c:' + esc(m.color || '#8d8377') + '">' + esc(initials(m)) + '</span>' +
        '<span>' + esc(m.name) + '</span><span class="rl">' + esc(m.role || '') + '</span>';
      b.addEventListener('mousedown', e => { e.preventDefault(); insertMention(m); });
      pop.appendChild(b);
    });
    pop.classList.remove('hidden');
  }

  function insertMention(m) {
    const ta = el('input');
    const caret = ta.selectionStart || 0;
    const before = ta.value.slice(0, caret);
    const after = ta.value.slice(caret);
    const mm = before.match(/(^|[\s\n])@([^\s@]{0,12})$/);
    if (!mm) return;
    const start = before.length - mm[0].length + mm[1].length;
    ta.value = before.slice(0, start) + '@' + m.name + ' ' + after;
    const pos = start + m.name.length + 2;
    ta.setSelectionRange(pos, pos);
    el('mention-pop').classList.add('hidden');
    ta.focus(); autoGrow(ta);
    signalTyping();
  }

  function autoGrow(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 170) + 'px';
  }

  /* ── 메인 섹션: 회의실 · 작업실 · 비서현황 · 메모 ── */
  const SEC_IDS = ['chat', 'tasks', 'status', 'memos'];

  function setSection(id) {
    if (SEC_IDS.indexOf(id) < 0) id = 'chat';
    state.section = id;
    Array.prototype.forEach.call(document.querySelectorAll('.sec'), b => {
      b.classList.toggle('active', b.getAttribute('data-sec') === id);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#app > .sec-panel'), p => {
      p.classList.toggle('hidden', p.id !== 'sec-' + id);
    });
    if (id === 'chat') { closePeople(); }
    if (id === 'tasks') renderTasks();
    if (id === 'status') renderStatus();
    if (id === 'memos') renderMemos();
  }

  /* ── 원터치 @멘션 칩 ── */
  function renderQuickMentions() {
    const wrap = el('quick-mentions');
    if (!wrap) return;
    wrap.innerHTML = '';
    const mk = (label, val, cls, title) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'qm' + (cls ? ' ' + cls : '');
      b.textContent = label;
      if (title) b.title = title;
      b.addEventListener('click', () => insertAtCursor(val));
      wrap.appendChild(b);
    };
    mk('@all', '@all', 'all', 'AI 7명가 전원에게');
    state.list.forEach(m => {
      if (!m || !m.name) return;
      if (state.me && state.me.id === m.id) return;
      mk('@' + m.name, '@' + m.name, '', m.role || '');
    });
  }

  function insertAtCursor(str) {
    const ta = el('input');
    if (!ta) return;
    const s = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    const e = ta.selectionEnd == null ? ta.value.length : ta.selectionEnd;
    const v = ta.value;
    const before = v.slice(0, s), after = v.slice(e);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    const ins = pad + str + ' ';
    ta.value = before + ins + after;
    const pos = (before + ins).length;
    ta.focus();
    try { ta.setSelectionRange(pos, pos); } catch (err) {}
    autoGrow(ta);
    signalTyping();
    el('mention-pop').classList.add('hidden');
  }

  /* ── 작업실 (tasks/) ── */
  const TASK_STATUS = [
    { id: 'todo', label: '할 일' },
    { id: 'doing', label: '진행중' },
    { id: 'done', label: '완료' }
  ];

  function taskItems() {
    return Object.keys(state.tasks || {}).map(id => Object.assign({ id: id }, state.tasks[id]))
      .filter(t => t && String(t.title || '').trim())
      .sort((a, b) => (a.doneAt || a.ts || 0) - (b.doneAt || b.ts || 0));
  }

  function renderTaskOwners() {
    const sel = el('task-owner');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '<option value="">담당 (선택)</option>';
    state.list.forEach(m => {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = initials(m) + ' ' + m.name;
      sel.appendChild(o);
    });
    if (cur) sel.value = cur;
  }

  function renderTasks() {
    if (!el('list-todo')) return;
    const list = taskItems();
    TASK_STATUS.forEach(s => {
      const box = el('list-' + s.id);
      const cnt = el('cnt-' + s.id);
      if (!box) return;
      box.innerHTML = '';
      const items = list.filter(t => (t.status || 'todo') === s.id);
      if (cnt) cnt.textContent = items.length;
      if (!items.length) {
        const e = document.createElement('div');
        e.className = 'tempty';
        e.textContent = '아직 없습니다';
        box.appendChild(e);
        return;
      }
      items.forEach(t => box.appendChild(buildTaskCard(t)));
    });
  }

  function buildTaskCard(t) {
    const card = document.createElement('div');
    card.className = 'tcard';
    const owner = t.owner ? state.members[t.owner] : null;
    const mine = state.me && (t.by === state.me.id || t.owner === state.me.id);
    const canEdit = mine || (state.me && state.me.kind === 'human');
    const ownerTxt = owner ? initials(owner) + ' ' + owner.name : '';
    card.innerHTML =
      '<div class="t-top"><span class="t-title">' + esc(t.title) + '</span></div>' +
      '<div class="t-meta">' +
        (ownerTxt ? '<span class="tbadge">' + esc(ownerTxt) + '</span>' : '') +
        (t.due ? '<span class="tbadge due">📅 ' + esc(t.due) + '</span>' : '') +
        '<span>' + esc(fmtTime(t.ts)) + '</span>' +
      '</div>';
    const acts = document.createElement('div');
    acts.className = 't-acts';
    const mkBtn = (label, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn'; b.textContent = label;
      b.addEventListener('click', fn);
      acts.appendChild(b);
    };
    const st = t.status || 'todo';
    if (st !== 'doing') mkBtn('▶ 진행', () => setTaskStatus(t, 'doing'));
    if (st !== 'done') mkBtn('✓ 완료', () => setTaskStatus(t, 'done'));
    if (st !== 'todo') mkBtn('↩ 되돌리기', () => setTaskStatus(t, 'todo'));
    if (canEdit) mkBtn('🗑', () => deleteTask(t));
    card.appendChild(acts);
    return card;
  }

  function setTaskStatus(t, status) {
    if (!state.me) return;
    const patch = { status: status, updated: Date.now(), updatedBy: state.me.id, doneAt: status === 'done' ? Date.now() : null };
    db.ref('tasks/' + t.id).update(patch).catch(() => toast('작업을 바꾸지 못했습니다'));
  }

  function addTask() {
    const title = (el('task-title').value || '').trim();
    if (!title) return toast('할 일을 적어 주세요');
    if (!state.me) return;
    const id = 't' + Date.now().toString(36);
    db.ref('tasks/' + id).set({
      title: title.slice(0, 140),
      status: 'todo',
      owner: el('task-owner').value || '',
      due: (el('task-due').value || '').trim(),
      by: state.me.id, ts: Date.now(), updated: Date.now()
    }).then(() => {
      el('task-title').value = ''; el('task-due').value = ''; el('task-owner').value = '';
      el('task-add').classList.add('hidden');
      toast('작업을 올렸습니다');
    }).catch(() => toast('작업을 올리지 못했습니다'));
  }

  function deleteTask(t) {
    if (!confirm('이 작업을 지울까요?\n' + t.title)) return;
    db.ref('tasks/' + t.id).remove().catch(() => toast('지우지 못했습니다'));
  }

  /* ── 비서현황 ── */
  const AI_TRAITS = {
    hyuni: '대표님을 가장 가까이서 챙기는 기본 비서. 감정을 먼저 알아주고 다음 행동을 짚어 줍니다.',
    chatgpt: '기획·아이디어 담당. 막힌 지점에 바로 쓸 안 2~3개를 제안합니다.',
    gemini: '리서치·자료 담당. 수치와 근거를 붙여 차분하게 정리합니다.',
    claude: '분석·문서 담당. 위험한 부분과 빠진 부분을 먼저 짚습니다.',
    metaai: '이미지·시안 담당. 색·구도·글자 배치를 구체적으로 제안합니다.',
    dola: '일정·할일 담당. 날짜와 순서를 정리하고 준비물을 챙깁니다.',
    runyoung: '스페셜 멤버. 다른 멤버가 놓친 각도를 가볍게 짚습니다.'
  };

  function renderStatus() {
    const grid = el('status-grid');
    if (!grid) return;
    grid.innerHTML = '';
    state.list.forEach(m => {
      const online = isOnline(m.id);
      const isHuman = m.kind !== 'ai';
      const card = document.createElement('div');
      card.className = 'scard' + (online ? ' online' : '');
      const desc = isHuman
        ? '대표님 · 모든 방과 결재를 총괄합니다.'
        : (AI_TRAITS[m.id] || '방에서 이름을 부르면 자기 역할로 답합니다.');
      const last = state.presence[m.id] ? fmtLastSeen(state.presence[m.id].lastSeen) : '오프라인';
      const stateTxt = isOnline(m.id)
        ? (isHuman ? '온라인' : '대기 중 · 부르면 바로 답합니다')
        : (isHuman ? last : '대기 중 · 부르면 바로 답합니다');
      card.innerHTML =
        '<span class="avatar" style="--c:' + esc(m.color || '#8d8377') + '">' + esc(initials(m)) + '</span>' +
        '<div class="sinfo">' +
          '<div class="sname">' + esc(m.name) +
            '<span class="skind' + (isHuman ? ' human' : '') + '">' + (isHuman ? '대표' : 'AI') + '</span>' +
            (state.me && state.me.id === m.id ? '<span class="skind human">나</span>' : '') +
          '</div>' +
          '<div class="srole">' + esc(m.role || '') + ' · ' + (isHuman ? '사람' : 'Gemini 공유 엔진') + '</div>' +
          '<div class="sdesc">' + esc(desc) + '</div>' +
          '<div class="sstate"><span class="d"></span>' + esc(stateTxt) + '</div>' +
        '</div>';
      grid.appendChild(card);
    });
  }

  /* ── 메모 (memos/) ── */
  function memoItems() {
    return Object.keys(state.memos || {}).map(id => Object.assign({ id: id }, state.memos[id]))
      .filter(m => m && String(m.text || '').trim())
      .sort((a, b) => (b.updated || b.ts || 0) - (a.updated || a.ts || 0));
  }

  function renderMemos() {
    const box = el('memo-list');
    if (!box) return;
    box.innerHTML = '';
    const list = memoItems();
    if (!list.length) {
      const e = document.createElement('div');
      e.className = 'tempty';
      e.textContent = '아직 메모가 없습니다. ＋ 새 메모로 시작해 보세요.';
      box.appendChild(e);
      return;
    }
    list.forEach(m => {
      const mine = state.me && m.by === state.me.id;
      const canEdit = mine || (state.me && state.me.kind === 'human');
      const card = document.createElement('div');
      card.className = 'memo-card';
      const who = state.members[m.by];
      card.innerHTML =
        '<div class="m-text">' + esc(m.text) + '</div>' +
        '<div class="m-foot"><span>' + esc(who ? initials(who) + ' ' + who.name : '알 수 없음') +
          ' · ' + esc(fmtTime(m.updated || m.ts)) + '</span></div>';
      if (canEdit) {
        const acts = document.createElement('div');
        acts.className = 'm-acts';
        const b1 = document.createElement('button');
        b1.type = 'button'; b1.className = 'btn'; b1.textContent = '수정';
        b1.addEventListener('click', () => startMemoEdit(m));
        const b2 = document.createElement('button');
        b2.type = 'button'; b2.className = 'btn'; b2.textContent = '🗑';
        b2.addEventListener('click', () => deleteMemo(m));
        acts.appendChild(b1); acts.appendChild(b2);
        card.querySelector('.m-foot').appendChild(acts);
      }
      box.appendChild(card);
    });
  }

  function openMemo() {
    state.editingMemo = null;
    el('memo-text').value = '';
    el('memo-add').classList.remove('hidden');
    el('memo-text').focus();
  }

  function startMemoEdit(m) {
    state.editingMemo = m.id;
    el('memo-text').value = m.text || '';
    el('memo-add').classList.remove('hidden');
    el('memo-text').focus();
  }

  function saveMemo() {
    const text = (el('memo-text').value || '').replace(/\s+$/, '');
    if (!text.trim()) return toast('메모 내용을 적어 주세요');
    if (!state.me) return;
    if (state.editingMemo) {
      db.ref('memos/' + state.editingMemo).update({ text: text.slice(0, 4000), updated: Date.now(), updatedBy: state.me.id })
        .then(() => { closeMemoEditor(); toast('메모를 고쳤습니다'); })
        .catch(() => toast('저장하지 못했습니다'));
    } else {
      const id = 'm' + Date.now().toString(36);
      db.ref('memos/' + id).set({ text: text.slice(0, 4000), by: state.me.id, ts: Date.now(), updated: Date.now() })
        .then(() => { closeMemoEditor(); toast('메모를 남겼습니다'); })
        .catch(() => toast('저장하지 못했습니다'));
    }
  }

  function closeMemoEditor() {
    state.editingMemo = null;
    el('memo-text').value = '';
    el('memo-add').classList.add('hidden');
  }

  function deleteMemo(m) {
    if (!confirm('이 메모를 지울까요?')) return;
    db.ref('memos/' + m.id).remove().catch(() => toast('지우지 못했습니다'));
  }

  /* ── 모달: 접속 안내 ───────────────────────────── */
  function baseUrl() { return location.origin + location.pathname; }
  function linkFor(m) { return baseUrl() + '?m=' + encodeURIComponent(m.id) + '&pin=' + encodeURIComponent(pinOf(m.id)); }

  function openInvite() {
    const hero = el('invite-hero');
    const boss = state.list.find(m => m.id === 'yeonkyung') || state.list[0];
    if (boss) {
      hero.innerHTML =
        '<div class="h-top"><span class="avatar sm" style="--c:' + esc(boss.color || '#b0641f') + '">' + esc(initials(boss)) + '</span>' +
        '<span>' + esc(boss.name) + ' · 내 링크</span></div>' +
        '<code>' + esc(linkFor(boss)) + '</code>' +
        '<div class="h-btns"><button class="btn tiny" id="hero-copy">링크 복사</button>' +
        '<button class="btn tiny" id="hero-open">새 창에서 열기</button></div>';
      el('hero-copy').addEventListener('click', () => copyText(linkFor(boss), '내 접속 링크를 복사했습니다'));
      el('hero-open').addEventListener('click', () => window.open(linkFor(boss), '_blank'));
    } else hero.innerHTML = '';

    const list = el('invite-list');
    list.innerHTML = '';
    state.list.forEach(m => {
      const row = document.createElement('div');
      row.className = 'invite-row';
      row.innerHTML =
        '<span class="avatar sm" style="--c:' + esc(m.color || '#8d8377') + '">' + esc(initials(m)) + '</span>' +
        '<span class="info"><span class="nm">' + esc(m.name) + '</span>' +
        '<span class="pin">PIN <b>' + esc(pinOf(m.id) || '----') + '</b> · ' + esc(m.role || '') + '</span></span>' +
        '<button class="btn tiny">링크 복사</button>';
      row.querySelector('button').addEventListener('click', () => copyText(linkFor(m), m.name + ' 접속 링크를 복사했습니다'));
      list.appendChild(row);
    });
    showModal('modal-invite');
  }

  function copyAllInvites() {
    const lines = ['[연경 오피스] 멤버별 접속 정보', baseUrl(), ''];
    state.list.forEach(m => {
      lines.push('• ' + m.name + ' (' + (m.role || '') + ') — PIN ' + pinOf(m.id));
      lines.push('  ' + linkFor(m));
    });
    lines.push('', '· 링크를 열면 그 멤버 이름으로 바로 입장합니다.');
    lines.push('· AI 멤버(ChatGPT·제미나이·클로드·Meta AI·Dola)는 스스로 접속하지 못하니, 그 AI의 답변을 해당 이름으로 붙여넣어 기록해 두시면 됩니다.');
    copyText(lines.join('\n'), '전체 접속 정보를 복사했습니다');
  }

  /* ── 모달: 멤버 관리 ───────────────────────────── */
  let editingId = null;

  function openMembers() { editingId = null; renderMemberEditor(); showModal('modal-members'); }

  function renderMemberEditor() {
    const wrap = el('edit-list');
    wrap.innerHTML = '';
    state.list.forEach(m => {
      const row = document.createElement('div');
      row.className = 'edit-row';
      if (editingId === m.id) {
        row.innerHTML =
          '<div class="editing" style="grid-column:1/-1">' +
          '<input class="inp" data-f="emoji" maxlength="4" value="' + esc(m.emoji || '') + '">' +
          '<input class="inp" data-f="name" value="' + esc(m.name || '') + '" placeholder="이름">' +
          '<input class="inp" data-f="role" value="' + esc(m.role || '') + '" placeholder="역할">' +
          '<input class="inp" data-f="pin" maxlength="4" inputmode="numeric" value="' + esc(pinOf(m.id)) + '" placeholder="PIN">' +
          '</div>' +
          '<div class="edit-actions" style="grid-column:1/-1">' +
          '<button class="btn tiny primary" data-act="save">저장</button>' +
          '<button class="btn tiny" data-act="cancel">취소</button>' +
          '<button class="btn tiny" data-act="del">삭제</button>' +
          '</div>';
        row.querySelector('[data-act="save"]').addEventListener('click', () => saveMember(m.id, row));
        row.querySelector('[data-act="cancel"]').addEventListener('click', () => { editingId = null; renderMemberEditor(); });
        row.querySelector('[data-act="del"]').addEventListener('click', () => deleteMember(m));
      } else {
        row.innerHTML =
          '<span class="avatar sm" style="--c:' + esc(m.color || '#8d8377') + '">' + esc(initials(m)) + '</span>' +
          '<span class="info"><span class="nm">' + esc(m.name) + '</span>' +
          '<span class="rl">' + esc(m.role || '') + ' · PIN ' + esc(pinOf(m.id) || '----') + '</span></span>' +
          '<span class="btns"><button class="icon-btn" title="수정">✏️</button></span>';
        row.querySelector('button').addEventListener('click', () => { editingId = m.id; renderMemberEditor(); });
      }
      wrap.appendChild(row);
    });
  }

  function saveMember(id, row) {
    const get = f => (row.querySelector('[data-f="' + f + '"]').value || '').trim();
    const name = get('name');
    const pin = get('pin');
    if (!name) return toast('이름을 입력해 주세요');
    if (!/^\d{2,6}$/.test(pin)) return toast('PIN은 숫자 2~6자리로 정해 주세요');
    const patch = { name: name, role: get('role'), emoji: get('emoji') || '🙂' };
    db.ref('members/' + id).update(patch)
      .then(() => db.ref('pins/' + id).set(pin))
      .then(() => {
        state.pins[id] = pin;
        editingId = null;
        if (state.me && state.me.id === id) { Object.assign(state.me, patch); }
        renderAll();
        toast('저장했습니다');
      }).catch(() => toast('저장하지 못했습니다'));
  }

  function deleteMember(m) {
    if (!confirm('“' + m.name + '” 멤버를 삭제할까요?\n지난 대화는 그대로 남습니다.')) return;
    db.ref('members/' + m.id).remove()
      .then(() => db.ref('pins/' + m.id).remove())
      .then(() => {
        delete state.pins[m.id];
        if (state.me && state.me.id === m.id) return logout();
        editingId = null; renderMemberEditor();
        toast('삭제했습니다');
      }).catch(() => toast('삭제하지 못했습니다'));
  }

  function addMember() {
    const name = (el('new-name').value || '').trim();
    const role = (el('new-role').value || '').trim();
    const emoji = (el('new-emoji').value || '').trim() || '🙂';
    let pin = (el('new-pin').value || '').trim();
    if (!name) return toast('이름을 입력해 주세요');
    if (!/^\d{2,6}$/.test(pin)) pin = String(Math.floor(1000 + Math.random() * 9000));
    const id = 'm' + Date.now().toString(36);
    const order = state.list.reduce((n, x) => Math.max(n, x.order || 0), 0) + 1;
    const color = PALETTE[Math.floor(Math.random() * PALETTE.length)];
    db.ref('members/' + id).set({ name: name, role: role, emoji: emoji, color: color, kind: 'ai', order: order })
      .then(() => db.ref('pins/' + id).set(pin))
      .then(() => {
        state.pins[id] = String(pin);
        el('new-name').value = ''; el('new-role').value = ''; el('new-pin').value = ''; el('new-emoji').value = '🙂';
        toast(name + ' 멤버를 추가했습니다 · PIN ' + pin);
      }).catch(() => toast('추가하지 못했습니다'));
  }

  /* ── 모달 공통 ────────────────────────────────── */
  function showModal(id) { el(id).classList.remove('hidden'); }
  function closeModal(id) { el(id).classList.add('hidden'); }

  function openPeople() { el('sidebar').classList.add('open'); el('scrim').classList.add('show'); }
  function closePeople() { el('sidebar').classList.remove('open'); el('scrim').classList.remove('show'); }

  /* ── 데이터 구독 ───────────────────────────────── */
  function sortMembers(obj) {
    return Object.keys(obj).map(id => Object.assign({ id: id }, obj[id]))
      .sort((a, b) => (a.order || 99) - (b.order || 99) || String(a.name).localeCompare(String(b.name), 'ko'));
  }

  async function ensureSeed() {
    const snap = await db.ref('meta/seed').once('value');
    if (snap.val()) return;
    const mUpd = {}, pUpd = {}, upd = {};
    DEFAULT_MEMBERS.forEach(m => {
      mUpd[m.id] = { name: m.name, role: m.role, emoji: m.emoji, color: m.color, kind: m.kind, order: m.order };
      if (m.pin) pUpd[m.id] = String(m.pin);
    });
    const now = Date.now();
    Object.keys(SEEDS).forEach(room => {
      SEEDS[room].forEach((s, i) => {
        upd[room + '/messages/' + s.id] = {
          memberId: s.memberId, text: s.text, ts: now + i * 90000,
          replyTo: s.replyTo || null, reactions: s.reactions || null
        };
      });
    });
    await db.ref('members').update(mUpd);
    await db.ref('pins').update(pUpd);
    if (Object.keys(upd).length) await db.ref('rooms').update(upd);
    await db.ref('meta/seed').set(now);
  }

  /* 로그인 화면용 공개 정보 — 이름·역할 보기만 한다(PIN·대화는 로그인 뒤). */
  function attachMembers() {
    if (state.membersOn) return;
    state.membersOn = true;
    db.ref('members').on('value', snap => {
      const obj = snap.val() || {};
      const list = sortMembers(obj);
      const byId = {};
      list.forEach(mm => { byId[mm.id] = mm; });
      state.members = byId;
      state.list = list;
      trace.push('members ' + state.list.length + ' screen=' + screen);
      if (!state.list.length) return;

      if (screen === 'app' && state.me) {
        const fresh = state.members[state.me.id];
        if (!fresh) { logout(); return; }
        state.me = fresh;
        renderAll();
        renderMemberEditorIfOpen();
        if (state.section === 'tasks') { renderTaskOwners(); renderTasks(); }
        if (state.section === 'status') renderStatus();
        if (state.section === 'memos') renderMemos();
        return;
      }
      if (!state.booted) { resolveInitialScreen(); return; }
      if (screen === 'login') {
        const keep = state.pendingId;
        renderLoginGrid();
        renderMemberEditorIfOpen();
        if (keep && state.members[keep]) { state.pendingId = keep; showStep('pin'); }
        else { state.pendingId = null; showStep('pick'); }
      }
    });
  }

  function attachListeners() {
    if (state.listenersOn) return;
    state.listenersOn = true;

    db.ref('.info/connected').on('value', s => {
      state.connected = !!s.val();
      renderHeader();
    });

    db.ref('presence').on('value', snap => {
      state.presence = snap.val() || {};
      renderHeader(); renderSidebar();
    });

    db.ref('typing').on('value', snap => { state.typing = snap.val() || {}; renderTyping(); });

    db.ref('tasks').on('value', snap => {
      state.tasks = snap.val() || {};
      if (state.section === 'tasks') renderTasks();
    });

    db.ref('memos').on('value', snap => {
      state.memos = snap.val() || {};
      if (state.section === 'memos') renderMemos();
    });

    db.ref('rooms').on('value', snap => {
      state.rooms = snap.val() || {};
      if (!state.me) return;
      state.seen[state.room] = Date.now(); saveSeen();
      const msgs = (state.rooms[state.room] || {}).messages || {};
      const box = el('messages');
      const atBottom = (box.scrollHeight - box.scrollTop - box.clientHeight < 120) || (document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 180);
      renderTabs(); renderChatHead(); renderMessages(atBottom);
      if (atBottom) scrollBottom(true);
    }, err => {
      console.error('rooms', err);
      trace.push('rooms denied ' + (err && err.code));
      toast('오피스 대화를 읽지 못했습니다. 잠금 상태를 확인해 주세요.');
    });
  }

  function resolveInitialScreen() {
    if (state.booted) return;
    if (!state.authed) return;        // 오피스 계정 로그인 뒤에만 화면을 고른다
    if (!state.list.length) return;   // 멤버 목록을 기다린다
    state.booted = true;
    const params = new URLSearchParams(location.search);
    const urlM = params.get('m'), urlPin = params.get('pin');
    const stored = localStorage.getItem(LS_ID);
    if (urlM && state.members[urlM] && urlPin != null && pinOf(urlM) === String(urlPin).trim()) {
      localStorage.setItem(LS_ID, urlM);
      enterApp(urlM);
      return;
    }
    if (stored && state.members[stored]) { enterApp(stored); return; }
    showLogin(urlM && state.members[urlM] ? urlM : null);
  }

  function renderMemberEditorIfOpen() {
    if (!el('modal-members').classList.contains('hidden')) renderMemberEditor();
  }

  /* ── 부팅 ─────────────────────────────────────── */
  function boot() {
    loadSeen();
    showBoot('연결하는 중…');
    attachMembers();      // 로그인 화면에 쓸 이름·역할만 먼저 받아 둔다(공개)

    auth.onAuthStateChanged(user => {
      // v28 까지 쓰던 익명 세션이 남아 있으면 정리하고 출입문으로 보낸다.
      if (user && (user.isAnonymous || (user.email || '') !== DOOR.email)) {
        trace.push('stale auth → signOut');
        state.authed = false;
        try { auth.signOut(); } catch (e) {}
        return;
      }
      state.authed = !!user;
      trace.push('auth ' + (user ? 'in' : 'out'));
      if (user) { openOffice(); return; }
      autoDoor();
    });
  }

  /* 로그인이 확인되면 실제 데이터 구독을 붙이고 화면을 고른다. */
  function openOffice() {
    if (screen === 'app') return;
    el('boot-msg').textContent = '대화방을 여는 중…';
    Promise.all([loadPins(), ensureSeed().catch(err => { console.warn('seed', err); })])
      .then(() => {
        attachListeners();
        if (!state.booted) resolveInitialScreen();
      })
      .catch(err => {
        console.error('open', err);
        attachListeners();
        if (!state.booted) resolveInitialScreen();
      });
  }

  /* 잠금 상태로 접속할 때: 주소(또는 아무 데도)에 있는 PIN 으로 출입문을 연다. */
  function autoDoor() {
    const params = new URLSearchParams(location.search);
    const urlM = params.get('m'), urlPin = params.get('pin');
    const pin = urlPin == null ? '' : String(urlPin).trim();

    if (!pin) { showLoginWhenReady(urlM); return; }
    if (state.doorTried) { showLoginWhenReady(urlM); return; }
    state.doorTried = true;

    showBoot('오피스를 여는 중…');
    unlockOffice(pin)
      .then(() => loadPins())
      .then(() => {
        // onAuthStateChanged 가 openOffice 를 부른다.
        if (screen === 'boot' && !state.booted) openOffice();
      })
      .catch(err => {
        trace.push('autoDoor fail');
        const msg = String((err && err.message) || DOOR_MSG.server);
        if (state.list.length) {
          showLogin(urlM && state.members[urlM] ? urlM : null);
          showPinError(msg);
        } else {
          showPinOnly(urlM);
          showPinError(msg);
        }
      });
  }

  function showLoginWhenReady(urlM) {
    if (state.list.length) { showLogin(urlM && state.members[urlM] ? urlM : null); return; }
    showPinOnly(urlM);
  }

  /* 멤버 목록은 오피스 계정으로 들어온 뒤에만 보이므로, 잠금 상태에서는 PIN 칸부터 보여 준다. */
  function showPinOnly(urlM) {
    screen = 'login'; hideAll(); el('login').classList.remove('hidden');
    el('login-grid').innerHTML = '';
    el('pin-avatar').textContent = '🔒';
    el('pin-avatar').style.setProperty('--c', '#b0641f');
    el('pin-name').textContent = '연경 오피스';
    el('pin-role').textContent = 'PIN 을 입력하면 열립니다';
    el('pin-input').value = '';
    el('pin-hint').textContent = 'PIN을 입력하시면 오피스가 열립니다.';
    state.pendingId = null;
    showStep('pin');
    setTimeout(() => el('pin-input').focus(), 80);
  }

  /* ── 화면 크기 · 입력 힌트 ─────────────────────── */
  function isTouchy() {
    return window.matchMedia('(hover: none)').matches || window.innerWidth < 860;
  }
  function syncPlaceholder() {
    el('input').placeholder = isTouchy()
      ? '메시지를 입력하세요'
      : '메시지를 입력하세요  ·  Enter 전송 / Shift+Enter 줄바꿈';
  }

  /* ── 이벤트 연결 ───────────────────────────────── */
  function bind() {
    syncPlaceholder();
    window.addEventListener('resize', syncPlaceholder);
    el('pin-back').addEventListener('click', () => { state.pendingId = null; showStep('pick'); });
    el('pin-submit').addEventListener('click', tryPin);
    el('pin-input').addEventListener('input', e => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
      if (e.target.value.length === 4) tryPin();
    });
    el('pin-input').addEventListener('keydown', e => { if (e.key === 'Enter') tryPin(); });

    el('btn-invite').addEventListener('click', openInvite);
    el('btn-logout').addEventListener('click', () => {
      if (state.me && confirm(state.me.name + '으로 로그아웃할까요?')) logout();
    });
    el('btn-manage').addEventListener('click', openMembers);
    el('btn-people').addEventListener('click', openPeople);
    el('btn-close-people').addEventListener('click', closePeople);
    el('scrim').addEventListener('click', closePeople);

    el('btn-copy-all').addEventListener('click', copyAllInvites);
    el('btn-add-member').addEventListener('click', addMember);

    // ── 메인 섹션 · 작업실 · 메모 ──
    Array.prototype.forEach.call(document.querySelectorAll('.sec'), b => {
      b.addEventListener('click', () => setSection(b.getAttribute('data-sec')));
    });
    el('btn-task-open').addEventListener('click', () => {
      const box = el('task-add');
      box.classList.toggle('hidden');
      if (!box.classList.contains('hidden')) { renderTaskOwners(); el('task-title').focus(); }
    });
    el('btn-task-save').addEventListener('click', addTask);
    el('btn-task-cancel').addEventListener('click', () => el('task-add').classList.add('hidden'));
    el('task-title').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTask(); } });
    el('btn-manage2').addEventListener('click', openMembers);
    el('btn-memo-open').addEventListener('click', openMemo);
    el('btn-memo-save').addEventListener('click', saveMemo);
    el('btn-memo-cancel').addEventListener('click', closeMemoEditor);

    const aiHint = el('ai-hint');
    if (localStorage.getItem('yk_ai_hint') === 'off') aiHint.classList.add('hidden');
    el('ai-hint-close').addEventListener('click', () => {
      aiHint.classList.add('hidden');
      try { localStorage.setItem('yk_ai_hint', 'off'); } catch (e) {}
    });

    document.querySelectorAll('[data-close]').forEach(b => {
      b.addEventListener('click', () => closeModal(b.getAttribute('data-close')));
    });
    document.querySelectorAll('.modal').forEach(m => {
      m.addEventListener('click', e => { if (e.target === m) m.classList.add('hidden'); });
    });

    const emojis = ['🙂', '👑', '🐰', '🤖', '✨', '🧠', '🎨', '💬', '⚡', '📣', '🧾', '🍖', '🎬', '💼', '🌸', '🦊'];
    const q = el('emoji-quick');
    emojis.forEach(e => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = e;
      b.addEventListener('click', () => { el('new-emoji').value = e; });
      q.appendChild(b);
    });

    el('input').addEventListener('input', e => {
      autoGrow(e.target);
      updateMentionPop();
      signalTyping();
    });
    el('input').addEventListener('keydown', e => {
      const pop = el('mention-pop');
      if (!pop.classList.contains('hidden') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        mentionSel = (mentionSel + (e.key === 'ArrowDown' ? 1 : -1) + mentionItems.length) % mentionItems.length;
        Array.from(pop.children).forEach((c, i) => c.classList.toggle('sel', i === mentionSel));
        return;
      }
      if (!pop.classList.contains('hidden') && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (mentionItems[mentionSel]) insertMention(mentionItems[mentionSel]);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
    el('input').addEventListener('blur', () => setTimeout(() => el('mention-pop').classList.add('hidden'), 120));

    el('send').addEventListener('click', send);

    // ── 사진·파일 첨부 ──
    el('btn-attach').addEventListener('click', () => el('file-input').click());
    el('file-input').addEventListener('change', e => {
      addFiles(e.target.files);
      e.target.value = '';
    });
    el('input').addEventListener('paste', e => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      const picked = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].kind === 'file') { const f = items[i].getAsFile(); if (f) picked.push(f); }
      }
      if (picked.length) { e.preventDefault(); addFiles(picked); }
    });

    const chatEl = document.querySelector('.chat');
    let dragDepth = 0;
    const showDrop = v => el('drop-overlay').classList.toggle('hidden', !v);
    const hasFiles = dt => !!(dt && Array.prototype.indexOf.call(dt.types || [], 'Files') >= 0);
    if (chatEl) {
      chatEl.addEventListener('dragenter', e => {
        if (!hasFiles(e.dataTransfer)) return;
        e.preventDefault(); dragDepth++; showDrop(true);
      });
      chatEl.addEventListener('dragover', e => {
        if (!hasFiles(e.dataTransfer)) return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
        showDrop(true);
      });
      chatEl.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) showDrop(false); });
      chatEl.addEventListener('drop', e => {
        if (!e.dataTransfer) return;
        e.preventDefault(); dragDepth = 0; showDrop(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
      });
    }

    el('lb-close').addEventListener('click', closeLightbox);
    el('lb-save').addEventListener('click', () => { if (lbAtt) downloadAttachment(lbAtt); });
    el('lightbox').addEventListener('click', e => {
      if (e.target === el('lightbox') || e.target === el('lb-stage')) closeLightbox();
    });

    el('rp-cancel').addEventListener('click', () => { state.reply = null; renderReply(); });

    el('messages').addEventListener('scroll', () => {
      document.querySelectorAll('.msg.open').forEach(x => x.classList.remove('open'));
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (!el('lightbox').classList.contains('hidden')) { closeLightbox(); return; }
        document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
        closePeople();
      }
    });
  }

  window.addEventListener('DOMContentLoaded', () => { bind(); boot(); });
})();
