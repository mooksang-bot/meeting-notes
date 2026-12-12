'use strict';
(() => {
  const API = window.APP_CONFIG.api;
  const app = document.getElementById('app');
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const ua = navigator.userAgent || '';
  const inKakao = /KAKAOTALK/i.test(ua);
  const PUSH_MS = 6000;
  const FINALIZE_MS = 6000; // 아이폰·아이패드는 말이 '확정'되지 않고 계속 쌓여서, 이 시간마다 끊어 확정해요.

  const store = {
    get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* 저장 못 해도 동작 */ } },
    del(key) { try { localStorage.removeItem(key); } catch (e) { /* 무시 */ } }
  };

  let token = store.get('mtoken') || '';
  let home = null;
  let view = null;          // 지금 보고 있는 회의 상태
  let rec = null;           // 녹음 상태
  let pollTimer = null;

  /* ---------- 도구 ---------- */
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hhmm = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';

  function toast(text) {
    const box = document.getElementById('toast');
    box.textContent = text;
    box.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => box.classList.remove('show'), 2600);
  }

  async function call(path, body) {
    let response;
    try {
      response = await fetch(API, { method: 'POST', body: JSON.stringify({ path, body: body || {}, token }) });
    } catch (e) {
      throw new Error('인터넷 연결을 확인해 주세요.');
    }
    let data;
    try { data = await response.json(); } catch (e) { throw new Error('서버 응답을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.'); }
    if (data.status === 401 && path !== 'login') { signOut(true); throw new Error(data.error); }
    if (data.status !== 200) throw new Error(data.error || '요청을 처리하지 못했어요.');
    return data.data;
  }

  function signOut(silent) {
    token = '';
    store.del('mtoken');
    home = null;
    stopPolling();
    if (!silent) call('logout').catch(() => {});
    showEntrance();
  }

  function stopPolling() { clearTimeout(pollTimer); pollTimer = null; }

  /* ---------- 입장 ---------- */
  async function showEntrance() {
    stopPolling();
    app.innerHTML = '<p class="center muted">불러오는 중…</p>';
    let people = [];
    try { people = (await call('entrance')).people; } catch (e) { app.innerHTML = '<div class="note">' + esc(e.message) + '</div>'; return; }
    let picked = people.length === 1 ? people[0].id : '';
    const draw = () => {
      app.innerHTML = `
        <h1>회의 정리</h1>
        <p class="muted">녹음 버튼 하나로 회의 내용을 목차와 요점으로 정리해요.</p>
        <h2>내 이름을 고르세요</h2>
        <div class="grid2">${people.map(p => `<button class="pick${p.id === picked ? ' on' : ''}" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>
        <form id="login" ${picked ? '' : 'hidden'}>
          <label for="pw">비밀번호</label>
          <input id="pw" type="password" autocomplete="current-password" required>
          <button class="btn primary" style="width:100%;margin-top:12px">입장</button>
          <p id="loginMsg" class="note" hidden></p>
        </form>`;
      app.querySelectorAll('.pick').forEach(b => b.onclick = () => {
        const typed = app.querySelector('#pw') ? app.querySelector('#pw').value : '';
        picked = b.dataset.id; draw();
        app.querySelector('#pw').value = typed;
        app.querySelector('#pw').focus();
      });
      const form = app.querySelector('#login');
      form.onsubmit = async event => {
        event.preventDefault();
        const password = form.querySelector('#pw').value;
        const button = form.querySelector('button');
        const msg = form.querySelector('#loginMsg');
        button.disabled = true;
        button.textContent = '들어가는 중… (몇 초 걸려요)';
        msg.hidden = true;
        try {
          token = (await call('login', { id: picked, password })).token;
          store.set('mtoken', token);
          await showHome(password);
        } catch (e) {
          msg.textContent = e.message;
          msg.hidden = false;
          button.disabled = false;
          button.textContent = '입장';
        }
      };
    };
    draw();
  }

  function showFirstPassword(current) {
    app.innerHTML = `
      <h1>새 비밀번호 정하기</h1>
      <p class="muted">처음 입장하셨어요. 나만 아는 새 비밀번호를 정해 주세요. (6자 이상)</p>
      <form id="pwform">
        ${current ? '' : '<label for="cur">지금(임시) 비밀번호</label><input id="cur" type="password" autocomplete="current-password" required>'}
        <label for="p1">새 비밀번호</label><input id="p1" type="password" autocomplete="new-password" minlength="6" required>
        <label for="p2">새 비밀번호 확인</label><input id="p2" type="password" autocomplete="new-password" minlength="6" required>
        <button class="btn primary" style="width:100%;margin-top:14px">저장하고 시작</button>
      </form>`;
    const form = app.querySelector('#pwform');
    form.onsubmit = async event => {
      event.preventDefault();
      const p1 = form.querySelector('#p1').value, p2 = form.querySelector('#p2').value;
      if (p1 !== p2) { toast('새 비밀번호 두 칸이 서로 달라요.'); return; }
      try {
        await call('password', { current: current || form.querySelector('#cur').value, password: p1 });
        toast('새 비밀번호를 저장했어요.');
        showHome();
      } catch (e) { toast(e.message); }
    };
  }

  /* ---------- 홈 ---------- */
  function speechHelp() {
    if (SpeechRecognition && !inKakao) return '';
    const here = location.href;
    if (inKakao) {
      return `<div class="note">카카오톡 안에서는 녹음이 안 돼요. 아래 버튼으로 Safari나 Chrome에서 열어 주세요.
        <div class="row" style="margin-top:8px"><a class="btn small primary" href="kakaotalk://web/openExternal?url=${encodeURIComponent(here)}">다른 브라우저로 열기</a></div></div>`;
    }
    return '<div class="note">이 브라우저는 음성 인식을 지원하지 않아요. 아이폰은 Safari, 안드로이드·PC는 Chrome에서 열어 주세요.</div>';
  }

  async function showHome(justTyped) {
    stopPolling();
    view = null;
    try { home = await call('home'); } catch (e) { if (token) app.innerHTML = '<div class="note">' + esc(e.message) + '</div>'; return; }
    if (home.account.mustChange) { showFirstPassword(justTyped); return; }
    const canRecord = SpeechRecognition && !inKakao;
    const live = home.meetings.filter(m => m.status === 'rec');
    app.innerHTML = `
      <div class="top"><div><h1>회의 정리</h1><div class="who">${esc(home.account.name)}님</div></div>
        <button class="icon" id="menu" aria-label="설정">⚙️</button></div>
      ${speechHelp()}
      ${!home.aiReady ? '<div class="note">AI 정리 키가 아직 없어요. 지금은 자막만 저장돼요.' + (home.account.master ? ' (Apps Script 스크립트 속성에 GEMINI_API_KEY를 넣어 주세요)' : '') + '</div>' : ''}
      <button class="mic" id="mic" ${canRecord ? '' : 'disabled style="opacity:.5"'}>${MIC}<span>회의 녹음 시작</span></button>
      <p class="center muted small">누르면 바로 듣기 시작하고, 20초쯤마다 목차·요점으로 정리해요.</p>
      ${live.length ? '<h2>지금 녹음 중</h2>' + live.map(itemHtml).join('') : ''}
      <h2>지난 회의</h2>
      ${groupedHtml(home.meetings.filter(m => m.status !== 'rec')) || '<p class="muted">아직 회의가 없어요.</p>'}`;
    app.querySelector('#menu').onclick = showMenu;
    if (canRecord) app.querySelector('#mic').onclick = () => startRecording();
    app.querySelectorAll('.item').forEach(b => b.onclick = () => openMeeting(Number(b.dataset.id)));
  }

  // 날짜(요일)별로 묶고, 그 안에서는 시간 순서로 보여 줘요.
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  function dayLabel(day) {
    const [y, mo, d] = String(day).split('-').map(Number);
    if (!y || !mo || !d) return day || '날짜 없음';
    const date = new Date(y, mo - 1, d);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((today - date) / 86400000);
    const base = `${mo}월 ${d}일 (${WEEK[date.getDay()]})`;
    const year = y !== today.getFullYear() ? y + '년 ' : '';
    return year + base + (diff === 0 ? ' · 오늘' : diff === 1 ? ' · 어제' : '');
  }

  function groupedHtml(list) {
    const groups = [];
    list.forEach(m => {
      const last = groups[groups.length - 1];
      if (last && last.day === m.day) last.items.push(m); else groups.push({ day: m.day, items: [m] });
    });
    return groups.map(g => {
      const items = g.items.slice().sort((a, b) => String(a.start).localeCompare(String(b.start)));
      return `<h3 class="dayhead">${esc(dayLabel(g.day))} <span class="muted small">${items.length}건</span></h3>${items.map(itemHtml).join('')}`;
    }).join('');
  }

  function itemHtml(m) {
    return `<button class="item timed" data-id="${m.id}">
      <div class="time">${esc(m.start)}${m.end ? `<small>~${esc(m.end)}</small>` : ''}</div>
      <div class="info"><div class="t">${esc(m.title)}${m.status === 'rec' ? '<span class="badge rec">녹음 중</span>' : ''}</div>
      <div class="m">${esc(m.author)}</div></div></button>`;
  }

  /* ---------- 정리본 그리기 ---------- */
  function outlineHtml(outline, live) {
    if (!outline || (!outline.sections.length && !outline.decisions.length && !outline.todos.length)) {
      return `<div class="card muted">${live ? '말씀을 시작하면 20~30초 뒤에 목차와 요점이 나타나요.' : '정리된 내용이 없어요.'}</div>`;
    }
    const s = outline.sections;
    return `
      ${s.length ? `<div class="card toc"><h3>목차</h3><ol>${s.map((x, i) => `<li><a href="#sec${i}">${esc(x.heading)}</a></li>`).join('')}</ol></div>` : ''}
      ${s.map((x, i) => `<div class="card section" id="sec${i}"><h3>${i + 1}. ${esc(x.heading)}</h3><ul>${x.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>`).join('')}
      ${outline.decisions.length ? `<div class="card box"><h3>✅ 결정된 것</h3><ul>${outline.decisions.map(d => `<li>${esc(d)}</li>`).join('')}</ul></div>` : ''}
      ${outline.todos.length ? `<div class="card box"><h3>📌 할 일</h3><ul>${outline.todos.map(t => `<li>${esc(t.task)}${t.who ? `<span class="who-tag">${esc(t.who)}</span>` : ''}</li>`).join('')}</ul></div>` : ''}`;
  }

  function liveHtml(lines, interim) {
    const recent = lines.slice(-3);
    if (!recent.length && !interim) return '<div class="card live" id="live"><span class="muted">🎙️ 말씀을 기다리는 중…</span></div>';
    return `<div class="card live" id="live">${recent.map(l => `<p>${esc(l.text)}</p>`).join('')}${interim ? `<p class="interim">${esc(interim)}</p>` : ''}</div>`;
  }

  function linesHtml(lines, interim) {
    if (!lines.length && !interim) return '<div class="card muted">아직 받아 적은 말이 없어요.</div>';
    return `<div class="card lines">${lines.map(l => `<p><span class="at">${esc(l.at)}</span>${esc(l.text)}</p>`).join('')}
      ${interim ? `<p class="interim">${esc(interim)}</p>` : ''}</div>`;
  }

  function plainText(v) {
    const o = v.outline;
    const out = [v.title, v.day + ' ' + v.start + (v.end ? '~' + v.end : '') + ' · ' + v.author, ''];
    if (o && o.sections.length) {
      out.push('■ 목차');
      o.sections.forEach((s, i) => out.push((i + 1) + '. ' + s.heading));
      out.push('', '■ 내용');
      o.sections.forEach((s, i) => { out.push((i + 1) + '. ' + s.heading); s.points.forEach(p => out.push('  - ' + p)); });
    }
    if (o && o.decisions.length) { out.push('', '■ 결정된 것'); o.decisions.forEach(d => out.push('  - ' + d)); }
    if (o && o.todos.length) { out.push('', '■ 할 일'); o.todos.forEach(t => out.push('  - ' + t.task + (t.who ? ' (' + t.who + ')' : ''))); }
    if (!o) { out.push('■ 받아 적은 내용'); v.lines.forEach(l => out.push(l.text)); }
    return out.join('\n');
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('복사했어요. 카톡에 붙여 넣으세요.'); }
    catch (e) {
      const area = document.createElement('textarea');
      area.value = text; document.body.appendChild(area); area.select();
      try { document.execCommand('copy'); toast('복사했어요.'); } catch (err) { toast('복사하지 못했어요.'); }
      area.remove();
    }
  }

  /* ---------- 회의 화면 (녹음 중 · 보기 공용) ---------- */
  function drawMeeting() {
    if (!view) return;
    const mine = rec && rec.id === view.id;
    const canEdit = home && (view.author === home.account.name || home.account.master);
    const scrollY = window.scrollY;
    const statusLine = mine
      ? `<span class="dot"></span>${rec.paused ? '멈춤 <button class="btn small primary" id="relisten">다시 듣기</button>' : '듣는 중'} · <span id="clock">${clock()}</span>${rec.sending ? ' · 저장 중' : ''}`
      : view.status === 'rec' ? '<span class="dot"></span>다른 분이 녹음 중 · 자동으로 새로 고쳐요' : '';
    app.innerHTML = `
      <div class="top"><button class="icon" id="back" aria-label="뒤로">←</button>
        <div style="flex:1;min-width:0"><h1 style="font-size:19px">${esc(view.title)}</h1>
        <div class="who">${esc(view.day)} ${esc(view.start)}${view.end ? '~' + esc(view.end) : ''} · ${esc(view.author)}</div></div></div>
      ${view.aiNote ? `<div class="note">${esc(view.aiNote)}</div>` : ''}
      <div class="tabs"><button data-tab="outline" class="${view.tab === 'outline' ? 'on' : ''}">목차·요점</button>
        <button data-tab="lines" class="${view.tab === 'lines' ? 'on' : ''}">받아 적은 말</button></div>
      <div id="body">${view.tab === 'outline'
        ? (view.status === 'rec' ? '<h3 class="livehead">실시간 자막</h3>' + liveHtml(view.lines, mine ? rec.interim : '') + '<h3 class="livehead">목차·요점 <span class="muted small">(약 20초마다 자동 정리)</span></h3>' : '') + outlineHtml(view.outline, view.status === 'rec')
        : linesHtml(view.lines, mine ? rec.interim : '')}</div>
      ${!mine ? `<div class="grid2" style="margin-top:14px">
        <button class="btn" id="copy">📋 복사</button>
        ${canEdit ? '<button class="btn" id="rename">✏️ 제목 바꾸기</button>' : '<span></span>'}
        ${canEdit && view.status === 'rec' && view.author === home.account.name && SpeechRecognition && !inKakao ? '<button class="btn primary" id="resume">🎙️ 이어서 녹음</button>' : ''}
        ${canEdit ? '<button class="btn danger" id="del">삭제</button>' : ''}</div>` : ''}
      ${mine ? `<div class="bar"><div class="inner"><div class="status">${statusLine}</div>
        <button class="btn small" id="now">지금 정리</button><button class="btn stop" id="stop">■ 끝내기</button></div></div>`
        : statusLine ? `<p class="muted small center" style="margin-top:12px">${statusLine}</p>` : ''}`;
    window.scrollTo(0, scrollY);
    app.querySelector('#back').onclick = () => { if (mine) { toast('녹음을 끝내려면 ■ 끝내기를 눌러 주세요.'); return; } showHome(); };
    app.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { view.tab = b.dataset.tab; drawMeeting(); });
    const on = (id, fn) => { const el = app.querySelector('#' + id); if (el) el.onclick = fn; };
    on('copy', () => copyText(plainText(view)));
    on('rename', renameMeeting);
    on('del', deleteMeeting);
    on('resume', () => startRecording(view));
    on('stop', stopRecording);
    on('now', () => flush(true));
    on('relisten', () => { if (!rec) return; rec.blocked = false; rec.denied = 0; rec.listening = false; restartListening(); });
  }

  function clock() {
    if (!rec) return '';
    const s = Math.floor((Date.now() - rec.began) / 1000);
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  async function openMeeting(id) {
    stopPolling();
    app.innerHTML = '<p class="center muted">불러오는 중…</p>';
    try {
      const data = await call('meeting', { id, since: 0 });
      view = Object.assign(data, { tab: 'outline' });
      drawMeeting();
      if (view.status === 'rec') schedulePoll();
    } catch (e) { toast(e.message); showHome(); }
  }

  function schedulePoll() {
    stopPolling();
    pollTimer = setTimeout(async () => {
      if (!view || (rec && rec.id === view.id)) return;
      try {
        const since = view.lines.length ? view.lines[view.lines.length - 1].seq : 0;
        const data = await call('meeting', { id: view.id, since });
        if (!view || view.id !== data.id) return;
        const lines = view.lines.concat(data.lines);
        Object.assign(view, data, { lines, tab: view.tab });
        drawMeeting();
        if (view.status === 'rec') schedulePoll();
      } catch (e) { schedulePoll(); }
    }, 8000);
  }

  async function renameMeeting() {
    const title = prompt('새 제목', view.title);
    if (!title || !title.trim()) return;
    try { await call('rename', { id: view.id, title: title.trim() }); view.title = title.trim(); drawMeeting(); toast('제목을 바꿨어요.'); }
    catch (e) { toast(e.message); }
  }

  async function deleteMeeting() {
    if (!confirm('이 회의 기록을 지울까요? 되돌릴 수 없어요.')) return;
    try { await call('delete', { id: view.id }); toast('지웠어요.'); showHome(); } catch (e) { toast(e.message); }
  }

  /* ---------- 녹음 ---------- */
  function pendingKey(id) { return 'pending:' + id; }

  async function startRecording(existing) {
    if (rec) return;
    stopPolling();
    const recognizer = makeRecognizer();
    rec = { id: existing ? existing.id : 0, recognizer, seq: existing ? existing.lastSeq || 0 : 0, pending: [], interim: '',
      began: Date.now(), cIdx: -1, cLen: 0, lastIdx: -1, lastText: '', listening: false, lastEnd: Date.now(), stopping: false, sending: false, paused: false, restarts: 0, wake: null };
    // 사용자 손가락 동작 안에서 바로 듣기 시작 (아이폰은 이렇게 해야 마이크가 켜져요)
    bindRecognizer(recognizer);
    try { recognizer.start(); rec.listening = true; } catch (e) { /* 감시가 다시 켜요 */ }
    keepAwake();
    if (existing) {
      const saved = store.get(pendingKey(rec.id));
      if (saved) {
        try { rec.pending = JSON.parse(saved).filter(l => l.seq > rec.seq); } catch (e) { rec.pending = []; }
        rec.pending.forEach(l => view.lines.push(l));
        rec.seq = rec.pending.reduce((max, l) => Math.max(max, l.seq), rec.seq);
      }
      view.tab = 'outline';
      drawMeeting();
    } else {
      view = { id: 0, title: '새 회의', day: '', start: hhmm(), end: '', author: home.account.name, status: 'rec',
        outline: null, lines: [], aiNote: '', tab: 'outline' };
      drawMeeting();
      try {
        const made = await call('start');
        rec.id = made.id;
        const d = new Date();
        Object.assign(view, { id: made.id, title: made.title,
          day: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') });
        store.set(pendingKey(rec.id), JSON.stringify(rec.pending));
        drawMeeting();
      } catch (e) {
        toast(e.message);
        abortRecording();
        showHome();
        return;
      }
    }
    rec.timer = setInterval(() => flush(false), PUSH_MS);
    rec.tick = setInterval(() => { finalizeIfStuck(); watchdog(); const c = document.getElementById('clock'); if (c) c.textContent = clock(); }, 1000);
  }

  function makeRecognizer() {
    const r = new SpeechRecognition();
    r.lang = 'ko-KR';
    r.continuous = true;
    r.interimResults = true;
    return r;
  }

  function bindRecognizer(recognizer) {
    recognizer.onstart = () => {
      if (!rec || rec.recognizer !== recognizer) return;
      rec.listening = true;
      if (rec.paused) { rec.paused = false; drawMeeting(); }
    };
    recognizer.onresult = event => {
      if (!rec || rec.recognizer !== recognizer) return;
      const parts = [];
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const raw = result[0].transcript;
        // 이미 앞에서 기록해 둔 부분은 빼고 새로 나온 말만 써요.
        const fresh = (i === rec.cIdx ? raw.slice(rec.cLen) : raw).trim();
        if (result.isFinal) {
          if (fresh) addLine(fresh);
          if (i === rec.cIdx) { rec.cIdx = -1; rec.cLen = 0; }
        } else {
          if (fresh) parts.push(fresh);
          rec.lastIdx = i;
          rec.lastText = raw;
        }
      }
      const next = parts.join(' ');
      if (next && !rec.interim) rec.interimSince = Date.now();
      rec.interim = next;
      rec.restarts = 0;
      rec.listening = true;
      refreshCaption();
    };
    recognizer.onerror = event => {
      if (!rec || rec.recognizer !== recognizer) return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        // 처음 한 번은 다시 시도하고, 계속 막히면 안내해요.
        rec.denied = (rec.denied || 0) + 1;
        if (rec.denied >= 3) {
          toast('마이크 사용을 허용해 주세요. (설정 > 브라우저 > 마이크)');
          rec.paused = true;
          rec.blocked = true;
          drawMeeting();
        }
      }
    };
    recognizer.onend = () => {
      if (!rec || rec.recognizer !== recognizer) return;
      rec.listening = false;
      rec.lastEnd = Date.now();
      // 확정되지 못하고 남은 말은 그대로 기록해요.
      if (rec.interim) { addLine(rec.interim); rec.interim = ''; refreshCaption(); }
      rec.cIdx = -1; rec.cLen = 0; rec.lastIdx = -1; rec.lastText = '';
      if (rec.stopping || rec.blocked) return;
      // 잠깐 조용하거나 브라우저가 멈추면 바로 다시 켜요.
      rec.restarts += 1;
      setTimeout(restartListening, rec.restarts > 8 ? 1000 : 150);
    };
  }

  // 듣기를 다시 켜요. 안 되면 새 듣기 장치를 만들어서 켜요.
  function restartListening() {
    if (!rec || rec.stopping || rec.blocked || rec.listening) return;
    try {
      rec.recognizer.start();
      rec.listening = true;
      return;
    } catch (e) {
      // 이미 듣고 있는 중이면 그대로 둬요(끊지 않음).
      if (e && e.name === 'InvalidStateError') { rec.listening = true; return; }
    }
    try { rec.recognizer.abort(); } catch (e) { /* 무시 */ }
    const fresh = makeRecognizer();
    rec.recognizer = fresh;
    bindRecognizer(fresh);
    try { fresh.start(); rec.listening = true; } catch (e) {
      if (!rec.paused) { rec.paused = true; drawMeeting(); }
    }
  }

  // 1초마다 살펴서, 듣기가 꺼져 있으면 다시 켜요(끊김 방지 감시).
  function watchdog() {
    if (!rec || rec.stopping || rec.blocked) return;
    if (!rec.listening && Date.now() - rec.lastEnd > 2500) { rec.lastEnd = Date.now(); restartListening(); }
  }

  // 화면 전체를 다시 그리지 않고 자막 부분만 바꿔서 끊김 없이 보이게 해요.
  function refreshCaption() {
    if (!view || !rec || rec.id !== view.id) return;
    const live = document.getElementById('live');
    if (live) live.outerHTML = liveHtml(view.lines, rec.interim);
    else if (view.tab === 'lines') {
      const body = document.getElementById('body');
      if (body) { body.innerHTML = linesHtml(view.lines, rec.interim); }
    }
  }

  // 오래 확정되지 않은 말을 강제로 확정시켜요(듣기를 잠깐 끊었다가 바로 다시 켬).
  // 듣기를 끊지 않고, 지금까지 들린 말을 먼저 기록해 둬요(뒤에 이어지는 말만 따로 붙여요).
  function finalizeIfStuck() {
    if (!rec || rec.stopping || !rec.interim || rec.lastIdx < 0) return;
    if (Date.now() - (rec.interimSince || Date.now()) < FINALIZE_MS) return;
    addLine(rec.interim);
    rec.cIdx = rec.lastIdx;
    rec.cLen = rec.lastText.length;
    rec.interim = '';
    refreshCaption();
  }

  function addLine(text) {
    // 아이패드가 같은 문장을 두 번 보내는 경우 한 번만 적어요.
    const prev = view.lines[view.lines.length - 1];
    if (prev && prev.text === text && Date.now() - (rec.lastAdd || 0) < 10000) return;
    rec.lastAdd = Date.now();
    rec.seq += 1;
    const line = { seq: rec.seq, at: hhmm(), text };
    rec.pending.push(line);
    view.lines.push(line);
    rec.interimSince = Date.now();
    if (rec.id) store.set(pendingKey(rec.id), JSON.stringify(rec.pending));
  }

  async function flush(force) {
    if (!rec || !rec.id || rec.sending) return;
    if (!rec.pending.length && !force) return;
    rec.sending = true;
    const batch = rec.pending.slice(0, 200);
    try {
      const data = await call('push', { id: rec.id, lines: batch, force: !!force });
      rec.pending = rec.pending.filter(l => l.seq > data.lastSeq);
      store.set(pendingKey(rec.id), JSON.stringify(rec.pending));
      if (data.outline) view.outline = data.outline;
      view.aiNote = data.aiNote || '';
      if (force) toast(data.outline ? '정리했어요.' : (data.aiNote || '아직 정리할 말이 없어요.'));
    } catch (e) {
      if (force) toast(e.message);
    } finally {
      if (rec) rec.sending = false;
      drawMeeting();
    }
  }

  function releaseAwake() { if (rec && rec.wake) { rec.wake.release().catch(() => {}); rec.wake = null; } }
  async function keepAwake() {
    try { if (navigator.wakeLock && rec) rec.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* 지원 안 함 */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !rec) return;
    if (!rec.wake) keepAwake();
    restartListening();
  });

  function abortRecording() {
    if (!rec) return;
    rec.stopping = true;
    clearInterval(rec.timer); clearInterval(rec.tick);
    try { rec.recognizer.abort(); } catch (e) { /* 무시 */ }
    releaseAwake();
    rec = null;
  }

  async function stopRecording() {
    if (!rec || !confirm('녹음을 끝내고 최종 정리를 할까요?')) return;
    rec.stopping = true;
    try { rec.recognizer.stop(); } catch (e) { /* 무시 */ }
    if (rec.interim) { addLine(rec.interim); rec.interim = ''; }
    const id = rec.id;
    clearInterval(rec.timer); clearInterval(rec.tick);
    app.querySelector('.bar .status').textContent = '마지막 내용 저장 중…';
    for (let i = 0; i < 3 && rec.pending.length; i += 1) { rec.sending = false; await flush(false); }
    const left = rec.pending.length;
    releaseAwake();
    rec = null;
    if (left) { toast('인터넷이 불안정해 일부 내용을 아직 못 보냈어요. 다시 열면 이어서 보낼 수 있어요.'); }
    else store.del(pendingKey(id));
    app.innerHTML = '<p class="center muted" style="margin-top:40vh">최종 정리 중이에요… (10~30초)</p>';
    try { await call('finish', { id }); } catch (e) { toast(e.message); }
    openMeeting(id);
  }

  window.addEventListener('beforeunload', event => {
    if (rec) { event.preventDefault(); event.returnValue = ''; }
  });

  /* ---------- 설정 ---------- */
  function sheet(html) {
    const bg = document.createElement('div');
    bg.className = 'sheet-bg';
    bg.innerHTML = '<div class="sheet">' + html + '</div>';
    bg.onclick = event => { if (event.target === bg) bg.remove(); };
    document.body.appendChild(bg);
    return bg;
  }

  function showMenu() {
    const master = home.account.master;
    const people = home.people || [];
    const box = sheet(`
      <h2 style="margin-top:0">설정</h2>
      <form id="chg" class="card">
        <h3>비밀번호 바꾸기</h3>
        <label for="c0">지금 비밀번호</label><input id="c0" type="password" autocomplete="current-password" required>
        <label for="c1">새 비밀번호 (6자 이상)</label><input id="c1" type="password" autocomplete="new-password" minlength="6" required>
        <label for="c2">새 비밀번호 확인</label><input id="c2" type="password" autocomplete="new-password" minlength="6" required>
        <button class="btn primary" style="width:100%;margin-top:10px">바꾸기</button>
      </form>
      ${master ? `<div class="card"><h3>사람 관리</h3>
        <p class="muted small">이름과 임시 비밀번호를 정해 주면, 처음 입장할 때 본인이 새 비밀번호로 바꿔요. 임시 비밀번호는 단체방 말고 한 사람씩 따로 알려 주세요.</p>
        ${people.map(p => `<div class="person"><div>${esc(p.name)}${p.role === 'master' ? ' <span class="muted small">(관리자)</span>' : ''}</div>
          <div class="acts">${p.role === 'master' ? '' : `<button class="btn small" data-reset="${esc(p.id)}" data-name="${esc(p.name)}">임시 비번</button>
          <button class="btn small danger" data-del="${esc(p.id)}" data-name="${esc(p.name)}">삭제</button>`}</div></div>`).join('')}
        <form id="add"><label for="n1">새 사람 이름</label><input id="n1" type="text" maxlength="30" required>
          <label for="n2">임시 비밀번호 (6자 이상)</label><input id="n2" type="text" minlength="6" required autocomplete="off">
          <button class="btn primary" style="width:100%;margin-top:10px">추가</button></form></div>` : ''}
      <button class="btn" style="width:100%" id="out">나가기</button>`);
    box.querySelector('#out').onclick = () => { box.remove(); signOut(); };
    box.querySelector('#chg').onsubmit = async event => {
      event.preventDefault();
      const f = event.target;
      if (f.c1.value !== f.c2.value) { toast('새 비밀번호 두 칸이 서로 달라요.'); return; }
      try { await call('password', { current: f.c0.value, password: f.c1.value }); toast('비밀번호를 바꿨어요.'); box.remove(); }
      catch (e) { toast(e.message); }
    };
    if (!master) return;
    box.querySelector('#add').onsubmit = async event => {
      event.preventDefault();
      const f = event.target;
      try { await call('person', { name: f.n1.value.trim(), password: f.n2.value }); toast(f.n1.value.trim() + '님을 추가했어요.'); box.remove(); await showHome(); showMenu(); }
      catch (e) { toast(e.message); }
    };
    box.querySelectorAll('[data-reset]').forEach(b => b.onclick = async () => {
      const password = prompt(b.dataset.name + '님의 새 임시 비밀번호 (6자 이상)');
      if (!password) return;
      try { await call('person', { id: b.dataset.reset, name: b.dataset.name, password }); toast('임시 비밀번호를 바꿨어요.'); }
      catch (e) { toast(e.message); }
    });
    box.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!confirm(b.dataset.name + '님을 지울까요? 이분이 녹음한 회의는 남아 있어요.')) return;
      try { await call('person-delete', { id: b.dataset.del }); toast('지웠어요.'); box.remove(); await showHome(); showMenu(); }
      catch (e) { toast(e.message); }
    });
  }

  /* ---------- 시작 ---------- */
  if (!API || API.indexOf('https://') !== 0) {
    app.innerHTML = '<div class="note">앱 주소 설정이 아직 안 됐어요.</div>';
  } else if (token) {
    showHome();
  } else {
    showEntrance();
  }
})();
