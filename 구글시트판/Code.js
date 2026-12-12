/**
 * @OnlyCurrentDoc
 * 회의 정리 앱 · 구글 시트판 (저장·AI 정리 담당)
 * 화면은 GitHub Pages(docs/)에 있고, 이 스크립트는 doPost로 요청을 받습니다.
 * Gemini API 키는 코드에 넣지 않고 [프로젝트 설정 > 스크립트 속성]의 GEMINI_API_KEY에 저장합니다.
 */
'use strict';

const SESSION_SECONDS = 6 * 3600;
const HASH_ROUNDS = 800;
const SUMMARY_GAP_MS = 20000;
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const TABLES = {
  accounts: ['id', 'name', 'role', 'password'],
  meetings: ['id', 'title', 'day', 'start', 'end', 'author', 'status', 'lastSeq', 'outline', 'outlineSeq', 'outlineAt', 'aiNote'],
  lines: ['meeting', 'seq', 'at', 'text'],
  settings: ['key', 'value']
};
const NUMERIC = ['lastSeq', 'outlineSeq', 'outlineAt', 'seq'];

class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* ---------- 웹 진입 ---------- */
function doGet() {
  return ContentService.createTextOutput('회의 정리 앱 서버가 동작 중입니다.');
}

function doPost(e) {
  let request = {};
  try { request = JSON.parse(e && e.postData ? e.postData.contents : '{}') || {}; } catch (err) { request = {}; }
  const result = api(request.path, request.body, request.token);
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- 시트 저장소 ---------- */
function sheet(name) {
  const book = SpreadsheetApp.getActive();
  let tab = book.getSheetByName(name);
  if (!tab) {
    tab = book.insertSheet(name);
    tab.getRange(1, 1, tab.getMaxRows(), TABLES[name].length).setNumberFormat('@');
    tab.getRange(1, 1, 1, TABLES[name].length).setValues([TABLES[name]]).setFontWeight('bold');
    tab.setFrozenRows(1);
  }
  return tab;
}

function readRows(name) {
  const tab = sheet(name);
  const count = tab.getLastRow() - 1;
  if (count < 1) return [];
  const columns = TABLES[name];
  return tab.getRange(2, 1, count, columns.length).getValues().map((values, index) => {
    const row = { _row: index + 2 };
    columns.forEach((key, i) => { row[key] = NUMERIC.includes(key) ? Number(values[i]) || 0 : String(values[i]); });
    return row;
  });
}

function cells(name, item) {
  return [TABLES[name].map(key => item[key] === undefined || item[key] === null ? '' : String(item[key]))];
}

function insert(name, item) {
  const tab = sheet(name);
  tab.getRange(tab.getLastRow() + 1, 1, 1, TABLES[name].length).setNumberFormat('@').setValues(cells(name, item));
}

function insertMany(name, items) {
  if (!items.length) return;
  const tab = sheet(name);
  tab.getRange(tab.getLastRow() + 1, 1, items.length, TABLES[name].length).setNumberFormat('@')
    .setValues(items.map(item => cells(name, item)[0]));
}

function update(name, row) {
  sheet(name).getRange(row._row, 1, 1, TABLES[name].length).setValues(cells(name, row));
}

function removeRows(name, predicate) {
  const tab = sheet(name);
  readRows(name).filter(predicate).reverse().forEach(row => tab.deleteRow(row._row));
}

function nextId(name) {
  return String(readRows(name).reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1);
}

function setting(key) {
  const row = readRows('settings').find(item => item.key === key);
  return row ? row.value : '';
}

function saveSetting(key, value) {
  const row = readRows('settings').find(item => item.key === key);
  if (row) { row.value = value; update('settings', row); } else insert('settings', { key, value });
}

/* ---------- 처음 한 번: 편집기에서 initialize 실행 ---------- */
// 준비 여부는 스크립트 속성이 아니라 시트로 판단한다(속성 화면에서 실수로 지워져도 앱이 멈추지 않게).
function isReady() {
  const tab = SpreadsheetApp.getActive().getSheetByName('accounts');
  return !!tab && tab.getLastRow() >= 2;
}

function initialize() {
  if (isReady()) {
    console.log('이미 준비되었습니다. 관리자 임시 비밀번호가 필요하면 resetAdminPassword 를 실행하세요.');
    return;
  }
  Object.keys(TABLES).forEach(sheet);
  const book = SpreadsheetApp.getActive();
  const first = book.getSheetByName('시트1') || book.getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && book.getSheets().length > 1) book.deleteSheet(first);
  if (!readRows('accounts').some(row => row.id === 'admin')) {
    insert('accounts', { id: 'admin', name: '관리자', role: 'master', password: '' });
  }
  resetAdminPassword();
}

function resetAdminPassword() {
  const temp = String(Math.floor(100000 + Math.random() * 900000));
  const admin = readRows('accounts').find(row => row.id === 'admin');
  admin.password = passwordHash(temp);
  update('accounts', admin);
  saveSetting('temp:admin', '1');
  console.log('관리자 임시 비밀번호: ' + temp + '  (처음 입장할 때 새 비밀번호로 바꾸게 됩니다)');
  return temp;
}

/* ---------- 보안 도구 ---------- */
function bytesToHex(bytes) {
  return bytes.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}

function passwordHash(password, salt) {
  salt = salt || bytesToHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid())).slice(0, 32);
  let value = Utilities.newBlob(password).getBytes();
  const key = Utilities.newBlob(salt).getBytes();
  for (let i = 0; i < HASH_ROUNDS; i += 1) value = Utilities.computeHmacSha256Signature(value, key);
  return salt + ':' + bytesToHex(value);
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function digest(token) {
  return bytesToHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
}

function newSession(accountId) {
  const token = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put('s:' + digest(token), accountId, SESSION_SECONDS);
  return token;
}

function currentAccount(token) {
  const id = token ? CacheService.getScriptCache().get('s:' + digest(String(token))) : null;
  const account = id && readRows('accounts').find(row => row.id === id);
  if (!account) throw new Problem(401, '다시 입장해 주세요.');
  return account;
}

const isMaster = account => account.role === 'master';

/* ---------- 입력 검사 ---------- */
function trim(data, key, limit, required) {
  const value = data[key] === undefined ? '' : data[key];
  if (typeof value !== 'string' || value.length > limit) throw new Problem(400, '입력 형식과 글자 수를 확인해 주세요.');
  const result = value.trim();
  if (required && !result) throw new Problem(400, '필수 항목을 입력해 주세요.');
  return result;
}

function passwordValue(data, required) {
  const value = data.password === undefined ? '' : data.password;
  if (typeof value !== 'string' || (value && (value.length < 6 || value.length > 128)) || (required && !value)) {
    throw new Problem(400, '비밀번호를 6자 이상으로 입력해 주세요.');
  }
  return value;
}

/* ---------- 단일 진입점 ---------- */
function api(path, body, token) {
  try {
    if (!isReady()) {
      throw new Problem(503, '앱 준비 중입니다. 관리자가 편집기에서 initialize를 실행해야 합니다.');
    }
    body = body && typeof body === 'object' ? body : {};
    return { status: 200, data: route(String(path || ''), body, token) };
  } catch (error) {
    if (error instanceof Problem) return { status: error.status, error: error.message };
    console.error(error && error.stack || error);
    return { status: 500, error: '요청을 처리하지 못했습니다. 다시 시도해 주세요.' };
  }
}

function route(path, body, token) {
  if (path === 'entrance') return { people: readRows('accounts').map(r => ({ id: r.id, name: r.name, ready: r.password ? 1 : 0 })) };
  if (path === 'login') return login(body);
  if (path === 'logout') {
    if (token) CacheService.getScriptCache().remove('s:' + digest(String(token)));
    return {};
  }
  const account = currentAccount(token);
  if (path === 'home') return home(account);
  if (path === 'diag') {
    if (!isMaster(account)) throw new Problem(403, '관리자만 볼 수 있습니다.');
    // 값은 절대 돌려주지 않고 이름과 길이만 알려 준다.
    const props = PropertiesService.getScriptProperties().getProperties();
    return { keys: Object.keys(props).map(k => ({ name: JSON.stringify(k), length: String(props[k]).length })) };
  }
  if (path === 'meeting') return meetingView(body);
  if (path === 'push') return push(account, body);
  if (path === 'finish') return finish(account, body);
  return withLock(() => mutate(account, path, body));
}

function withLock(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Problem(503, '다른 사람이 저장 중입니다. 잠시 뒤 다시 시도해 주세요.');
  try { return work(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}

function login(body) {
  const user = trim(body, 'id', 24, true);
  const password = body.password;
  if (typeof password !== 'string' || password.length < 1 || password.length > 128) throw new Problem(400, '비밀번호를 입력해 주세요.');
  const cache = CacheService.getScriptCache();
  const failKey = 'f:' + user;
  const failures = Number(cache.get(failKey)) || 0;
  if (failures >= 8) throw new Problem(429, '입장 시도가 많습니다. 5분 뒤 다시 시도해 주세요.');
  const row = readRows('accounts').find(r => r.id === user);
  const stored = row && row.password ? row.password : '';
  const salt = stored ? stored.split(':')[0] : '0'.repeat(32);
  if (!sameText(passwordHash(password, salt), stored)) {
    cache.put(failKey, String(failures + 1), 300);
    throw new Problem(403, '이름 또는 비밀번호를 확인해 주세요.');
  }
  cache.remove(failKey);
  return { token: newSession(user) };
}

/* ---------- 조회 ---------- */
function parseOutline(text) {
  try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
}

function meetingSummary(m) {
  return { id: Number(m.id), title: m.title, day: m.day, start: m.start, end: m.end, author: m.author, status: m.status };
}

function home(account) {
  const meetings = readRows('meetings')
    .sort((a, b) => (b.day + b.start).localeCompare(a.day + a.start) || Number(b.id) - Number(a.id))
    .map(meetingSummary);
  const data = {
    account: { id: account.id, name: account.name, master: isMaster(account), mustChange: setting('temp:' + account.id) === '1' },
    meetings: meetings,
    aiReady: !!aiKey()
  };
  if (isMaster(account)) data.people = readRows('accounts').map(r => ({ id: r.id, name: r.name, role: r.role, ready: r.password ? 1 : 0 }));
  return data;
}

function findMeeting(id) {
  const meeting = readRows('meetings').find(r => r.id === String(id));
  if (!meeting) throw new Problem(404, '회의를 찾을 수 없습니다.');
  return meeting;
}

function meetingLines(id) {
  return readRows('lines').filter(r => r.meeting === String(id)).sort((a, b) => a.seq - b.seq);
}

function meetingView(body) {
  const meeting = findMeeting(body.id);
  const since = Number(body.since) || 0;
  return Object.assign(meetingSummary(meeting), {
    outline: parseOutline(meeting.outline),
    outlineAt: meeting.outlineAt,
    aiNote: meeting.aiNote,
    lastSeq: meeting.lastSeq,
    lines: meetingLines(meeting.id).filter(r => r.seq > since).map(r => ({ seq: r.seq, at: r.at, text: r.text }))
  });
}

/* ---------- 녹음 중: 자막 저장 + 30초마다 AI 정리 ---------- */
function now() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'HH:mm');
}

function push(account, body) {
  const id = String(body.id);
  const items = Array.isArray(body.lines) ? body.lines : [];
  if (items.length > 200) throw new Problem(400, '한 번에 보낼 수 있는 양을 넘었습니다.');
  const meeting = withLock(() => {
    const m = findMeeting(id);
    if (m.author !== account.name && !isMaster(account)) throw new Problem(403, '녹음한 사람만 자막을 보낼 수 있습니다.');
    const fresh = items.filter(item => Number.isInteger(item.seq) && item.seq > m.lastSeq && typeof item.text === 'string' && item.text.trim())
      .map(item => ({ meeting: id, seq: item.seq, at: typeof item.at === 'string' ? item.at.slice(0, 8) : now(), text: item.text.trim().slice(0, 4000) }));
    insertMany('lines', fresh);
    if (fresh.length) {
      m.lastSeq = fresh[fresh.length - 1].seq;
      update('meetings', m);
    }
    return m;
  });
  const due = Date.now() - meeting.outlineAt >= SUMMARY_GAP_MS || body.force === true;
  if (due && meeting.lastSeq > meeting.outlineSeq) summarize(meeting, false);
  const fresh = findMeeting(id);
  return { lastSeq: fresh.lastSeq, outline: parseOutline(fresh.outline), outlineAt: fresh.outlineAt, aiNote: fresh.aiNote };
}

function finish(account, body) {
  const meeting = findMeeting(body.id);
  if (meeting.author !== account.name && !isMaster(account)) throw new Problem(403, '녹음한 사람만 회의를 끝낼 수 있습니다.');
  if (meetingLines(meeting.id).length) summarize(meeting, true);
  return withLock(() => {
    const m = findMeeting(body.id);
    m.status = 'done';
    m.end = now();
    const outline = parseOutline(m.outline);
    if (outline && outline.title && /^\d{1,2}월 \d{1,2}일 회의/.test(m.title)) m.title = outline.title.slice(0, 60);
    update('meetings', m);
    return meetingSummary(m);
  });
}

/* ---------- Gemini 정리 ---------- */
function aiKey() {
  // 이름의 대소문자·띄어쓰기가 조금 달라도 찾는다.
  const props = PropertiesService.getScriptProperties().getProperties();
  const name = Object.keys(props).find(k => k.replace(/[\s_-]/g, '').toUpperCase() === 'GEMINIAPIKEY');
  return name ? String(props[name]).replace(/\s/g, '') : '';
}

const AI_RULES = [
  '너는 회의 기록 정리 도우미다. 음성 인식으로 받아 적은 회의 녹취를 읽고 목차와 요점 목록으로 정리한다.',
  '녹취에는 오타와 띄어쓰기 오류가 있을 수 있으니 문맥으로 바로잡되, 실제로 말한 내용만 쓰고 추측해서 지어내지 않는다.',
  '주제별로 묶어 회의가 진행된 순서대로 목차(heading)를 만들고, 각 목차 아래 요점(points)을 짧은 한 줄씩 쓴다.',
  '결정된 사항은 decisions에, 해야 할 일은 todos에 담고 담당자를 말했으면 who에 쓴다(없으면 빈 문자열).',
  'title은 회의 전체를 나타내는 짧은 제목(20자 이내)이다.',
  '기존 정리본이 주어지면 그 구조를 유지하면서 새 녹취 내용을 알맞은 목차에 더하거나 새 목차를 만든 뒤, 전체 정리본을 다시 출력한다.',
  '모두 한국어로 쓰고, 아래 JSON 형식만 출력한다.',
  '{"title":"","sections":[{"heading":"","points":[""]}],"decisions":[""],"todos":[{"task":"","who":""}]}'
].join('\n');

function cleanOutline(raw) {
  const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const list = value => Array.isArray(value) ? value : [];
  return {
    title: text(raw.title, 60),
    sections: list(raw.sections).slice(0, 40).map(s => ({
      heading: text(s && s.heading, 120),
      points: list(s && s.points).map(p => text(p, 400)).filter(Boolean).slice(0, 40)
    })).filter(s => s.heading || s.points.length),
    decisions: list(raw.decisions).map(d => text(d, 400)).filter(Boolean).slice(0, 40),
    todos: list(raw.todos).map(t => ({ task: text(t && t.task, 400), who: text(t && t.who, 60) })).filter(t => t.task).slice(0, 40)
  };
}

function callGemini(prompt) {
  const props = PropertiesService.getScriptProperties();
  const model = props.getProperty('GEMINI_MODEL') || DEFAULT_MODEL;
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  const payload = {
    systemInstruction: { parts: [{ text: AI_RULES }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'minimal' } }
  };
  const send = body => UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-goog-api-key': aiKey() }, payload: JSON.stringify(body)
  });
  let response = send(payload);
  if (response.getResponseCode() === 400) {
    delete payload.generationConfig.thinkingConfig;
    response = send(payload);
  }
  const code = response.getResponseCode();
  if (code === 429) throw new Problem(429, '오늘 무료 AI 사용량을 다 썼거나 너무 자주 요청했어요. 자막은 계속 저장됩니다.');
  if (code === 401 || code === 403) throw new Problem(code, 'AI 키가 맞지 않아요. 관리자에게 알려 주세요.');
  if (code !== 200) throw new Problem(502, 'AI 정리가 잠시 안 돼요. 자막은 계속 저장됩니다.');
  const data = JSON.parse(response.getContentText());
  const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
  const text = parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('');
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Problem(502, 'AI 정리 결과를 읽지 못했어요.');
  return cleanOutline(JSON.parse(match[0]));
}

function summarize(meeting, full) {
  const all = meetingLines(meeting.id);
  const upto = all.length ? all[all.length - 1].seq : 0;
  let note = '';
  let outline = null;
  if (!aiKey()) {
    note = 'AI 키가 아직 없어서 자막만 저장하고 있어요.';
  } else {
    const previous = parseOutline(meeting.outline);
    const fresh = all.filter(r => full || r.seq > meeting.outlineSeq).map(r => r.text).join('\n');
    const prompt = full || !previous
      ? '전체 녹취:\n' + fresh.slice(-120000)
      : '지금까지의 정리본:\n' + JSON.stringify(previous) + '\n\n새로 들어온 녹취:\n' + fresh.slice(-30000);
    try { outline = callGemini(prompt); } catch (e) {
      note = e instanceof Problem ? e.message : 'AI 정리가 잠시 안 돼요. 자막은 계속 저장됩니다.';
      if (!(e instanceof Problem)) console.error(e && e.stack || e);
    }
  }
  withLock(() => {
    const m = findMeeting(meeting.id);
    if (outline) { m.outline = JSON.stringify(outline); m.outlineSeq = upto; }
    m.outlineAt = Date.now();
    m.aiNote = note;
    update('meetings', m);
  });
}

/* ---------- 저장 · 관리 ---------- */
function mutate(account, path, body) {
  if (path === 'start') {
    const date = new Date();
    const id = nextId('meetings');
    const label = Utilities.formatDate(date, 'Asia/Seoul', 'M월 d일 회의 (HH:mm)');
    insert('meetings', {
      id: id, title: label, day: Utilities.formatDate(date, 'Asia/Seoul', 'yyyy-MM-dd'), start: now(), end: '',
      author: account.name, status: 'rec', lastSeq: 0, outline: '', outlineSeq: 0, outlineAt: 0, aiNote: ''
    });
    return { id: Number(id), title: label };
  }
  if (path === 'rename' || path === 'delete') {
    const m = findMeeting(body.id);
    if (m.author !== account.name && !isMaster(account)) throw new Problem(403, '녹음한 사람이나 관리자만 바꿀 수 있습니다.');
    if (path === 'delete') {
      removeRows('lines', r => r.meeting === m.id);
      removeRows('meetings', r => r.id === m.id);
      return {};
    }
    m.title = trim(body, 'title', 60, true);
    update('meetings', m);
    return {};
  }
  if (path === 'password') {
    const row = readRows('accounts').find(r => r.id === account.id);
    const current = body.current;
    if (typeof current !== 'string' || !current || !row.password ||
        !sameText(passwordHash(current, row.password.split(':')[0]), row.password)) {
      throw new Problem(403, '지금 비밀번호가 맞지 않습니다.');
    }
    const password = passwordValue(body, true);
    if (password === current) throw new Problem(400, '지금과 다른 새 비밀번호를 정해 주세요.');
    row.password = passwordHash(password);
    update('accounts', row);
    removeRows('settings', r => r.key === 'temp:' + account.id);
    return {};
  }
  if (path === 'person' || path === 'person-delete') {
    if (!isMaster(account)) throw new Problem(403, '관리자만 사람을 관리할 수 있습니다.');
    if (path === 'person-delete') {
      const id = trim(body, 'id', 24, true);
      if (id === 'admin' || id === account.id) throw new Problem(400, '관리자 계정은 지울 수 없습니다.');
      removeRows('accounts', r => r.id === id);
      removeRows('settings', r => r.key === 'temp:' + id);
      return {};
    }
    const name = trim(body, 'name', 30, true);
    const password = passwordValue(body, body.id === undefined);
    const people = readRows('accounts');
    let row = body.id !== undefined ? people.find(r => r.id === String(body.id)) : null;
    if (body.id !== undefined && !row) throw new Problem(404, '사람을 찾을 수 없습니다.');
    if (people.some(r => r.name === name && (!row || r.id !== row.id))) throw new Problem(400, '같은 이름이 이미 있습니다.');
    if (!row) {
      row = { id: 'u' + (people.reduce((max, r) => Math.max(max, Number(String(r.id).slice(1)) || 0), 0) + 1), name: name, role: 'member', password: '' };
      row.password = passwordHash(password);
      insert('accounts', row);
    } else {
      const oldName = row.name;
      row.name = name;
      if (password) row.password = passwordHash(password);
      update('accounts', row);
      if (oldName !== name) readRows('meetings').filter(m => m.author === oldName).forEach(m => { m.author = name; update('meetings', m); });
    }
    if (password && row.id !== account.id) saveSetting('temp:' + row.id, '1');
    return { id: row.id };
  }
  throw new Problem(404, '요청한 기능을 찾을 수 없습니다.');
}
