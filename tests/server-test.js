// 구글 서비스를 흉내 내서 Code.js 를 검사합니다.  실행: node tests/server-test.js
const fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');
const dir = path.join(__dirname, '..', '구글시트판');
class Range { constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  setNumberFormat() { return this; } setFontWeight() { return this; }
  setValues(v) { if (v.length !== this.nr) throw new Error('row count'); v.forEach((row, i) => { const rr = this.r + i - 1; while (this.sh.data.length <= rr) this.sh.data.push([]); row.forEach((x, j) => { if (typeof x === 'string' && x.length > 50000) throw new Error('cell too long'); this.sh.data[rr][this.c + j - 1] = x; }); }); return this; }
  getValues() { return Array.from({ length: this.nr }, (_, i) => Array.from({ length: this.nc }, (_, j) => { const v = (this.sh.data[this.r + i - 1] || [])[this.c + j - 1]; return v === undefined ? '' : v; })); }
}
class Sheet { constructor(n) { this.name = n; this.data = []; } getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); } getMaxRows() { return 1000; }
  getLastRow() { return this.data.length; } setFrozenRows() {} deleteRow(r) { this.data.splice(r - 1, 1); } }
const book = { sheets: [new Sheet('시트1')], getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }, insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }, getSheets() { return this.sheets; }, deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); } };
const cache = new Map(); const props = new Map();
const toSigned = b => Array.from(b, x => x > 127 ? x - 256 : x);
const toBuf = v => Buffer.from(typeof v === 'string' ? v : v.map(x => x & 255));
const logs = [];
let gemini = { code: 200, calls: [], reply: null };
const ctx = {
  console: { log: m => logs.push(String(m)), error: console.error, warn: console.warn },
  Date, Math, JSON,
  SpreadsheetApp: { getActive: () => book, flush() {} },
  Utilities: { getUuid: () => crypto.randomUUID(), DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (a, v) => toSigned(crypto.createHash('sha256').update(toBuf(v)).digest()),
    computeHmacSha256Signature: (v, k) => toSigned(crypto.createHmac('sha256', toBuf(k)).update(toBuf(v)).digest()),
    newBlob: s => ({ getBytes: () => toSigned(Buffer.from(s)) }),
    formatDate: (d, tz, f) => f.replace('yyyy', '2026').replace('MM', '12').replace('dd', '12').replace('M월', '12월').replace('d일', '12일').replace('HH', '14').replace('mm', '05') },
  CacheService: { getScriptCache: () => ({ get: k => cache.get(k) ?? null, put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v), getProperties: () => Object.fromEntries(props) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock() { return true; }, releaseLock() {} }) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ text: t, setMimeType() { return this; } }) },
  UrlFetchApp: { fetch: (url, opt) => { const body = JSON.parse(opt.payload); gemini.calls.push({ url, opt, body });
    const reply = gemini.reply || { title: '주일 행사 준비 회의', sections: [{ heading: '성탄 행사', points: ['장소는 본당', ''] }], decisions: ['24일 저녁 7시'], todos: [{ task: '현수막 주문', who: '김집사' }] };
    const text = '```json\n' + JSON.stringify(reply) + '\n```';
    return { getResponseCode: () => gemini.code, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ thought: true, text: 'x' }, { text }] } }] }) }; } }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(dir, 'Code.js'), 'utf8'), ctx, { filename: 'Code.js' });
const run = name => vm.runInContext(name, ctx);
const api = (...a) => JSON.parse(JSON.stringify(run('api')(...a)));
const ok = (cond, msg) => { if (!cond) { console.error('FAIL', msg); process.exitCode = 1; } else console.log('ok', msg); };

ok(api('entrance').status === 503, 'not ready before initialize');
run('initialize')();
const temp = (logs.find(l => l.includes('임시 비밀번호')) || '').match(/(\d{6})/)[1];
ok(!!temp && !book.getSheetByName('시트1'), 'initialize prints temp pw, removes 시트1');
let r = api('entrance');
ok(r.status === 200 && r.data.people.length === 1 && r.data.people[0].name === '관리자' && !('password' in r.data.people[0]), 'entrance list, no hash leak');
ok(api('login', { id: 'admin', password: 'wrong1' }).status === 403, 'wrong pw');
const admin = api('login', { id: 'admin', password: temp }).data.token;
let h = api('home', {}, admin).data;
ok(h.account.master && h.account.mustChange && h.aiReady === false, 'admin must change, ai not ready');
ok(api('password', { current: temp, password: '12345' }, admin).status === 400, 'short pw rejected');
ok(api('password', { current: temp, password: 'newadmin1' }, admin).status === 200, 'admin pw changed');
ok(api('home', {}, admin).data.account.mustChange === false, 'mustChange cleared');
// people
ok(api('person', { name: '김집사', password: 'temp123' }, admin).status === 200, 'add person');
ok(api('person', { name: '김집사', password: 'temp123' }, admin).status === 400, 'duplicate name');
const kim = api('login', { id: 'u1', password: 'temp123' }).data.token;
h = api('home', {}, kim).data;
ok(h.account.mustChange && !h.account.master && !h.people, 'member must change, no people list');
ok(api('person', { name: 'x', password: 'abcdef' }, kim).status === 403, 'member cannot add');
// meeting without AI key
r = api('start', {}, kim);
ok(r.status === 200 && r.data.id === 1 && r.data.title.startsWith('12월 12일 회의'), 'start meeting');
const mid = r.data.id;
r = api('push', { id: mid, lines: [{ seq: 1, at: '14:05', text: '성탄 행사 장소는 본당으로 합시다' }, { seq: 2, text: '  ' }] }, kim);
ok(r.status === 200 && r.data.lastSeq === 1 && /AI 키/.test(r.data.aiNote) && gemini.calls.length === 0, 'push stores, no key note');
ok(api('push', { id: mid, lines: [{ seq: 1, text: '중복' }] }, kim).data.lastSeq === 1, 'duplicate seq ignored');
ok(api('push', { id: mid, lines: [{ seq: 2, text: 'x' }] }, admin).status === 200, 'master may push');
const other = api('login', { id: 'admin', password: 'newadmin1' }).data.token;
api('person', { name: '이권사', password: 'temp456' }, other);
const lee = api('login', { id: 'u2', password: 'temp456' }).data.token;
ok(api('push', { id: mid, lines: [{ seq: 9, text: 'x' }] }, lee).status === 403, 'other member cannot push');
// with AI key
props.set('GEMINI_API_KEY', 'test-key');
r = api('push', { id: mid, lines: [{ seq: 3, text: '24일 저녁 7시로 결정. 현수막은 김집사님이 주문' }], force: true }, kim);
const call = gemini.calls[0];
ok(r.status === 200 && r.data.outline && r.data.outline.sections[0].points.length === 1 && r.data.aiNote === '', 'outline created and cleaned');
ok(call && call.opt.headers['x-goog-api-key'] === 'test-key' && call.url.includes('gemini-3.5-flash-lite') && !call.url.includes('test-key'), 'key in header, default model');
ok(call.body.contents[0].parts[0].text.startsWith('전체 녹취') && call.body.generationConfig.responseMimeType === 'application/json', 'first prompt uses full transcript, JSON mode');
r = api('push', { id: mid, lines: [{ seq: 4, text: '다음 안건' }] }, kim);
ok(gemini.calls.length === 1, 'throttled within 25s');
r = api('push', { id: mid, lines: [], force: true }, kim);
ok(gemini.calls.length === 2 && gemini.calls[1].body.contents[0].parts[0].text.startsWith('지금까지의 정리본') && gemini.calls[1].body.contents[0].parts[0].text.includes('다음 안건') && !gemini.calls[1].body.contents[0].parts[0].text.includes('성탄 행사 장소'), 'incremental prompt with only new lines');
ok(api('push', { id: mid, lines: [], force: true }, kim) && gemini.calls.length === 2, 'no new text -> no call');
gemini.code = 429;
r = api('push', { id: mid, lines: [{ seq: 5, text: '추가' }], force: true }, kim);
ok(r.status === 200 && /사용량/.test(r.data.aiNote) && r.data.outline.title === '주일 행사 준비 회의', '429 keeps old outline + note');
gemini.code = 200;
// viewer
let v = api('meeting', { id: mid, since: 2 }, lee).data;
ok(v.lines.length === 3 && v.lines[0].seq === 3 && v.status === 'rec', 'viewer gets lines since');
// finish
r = api('finish', { id: mid }, kim);
ok(r.status === 200 && r.data.status === 'done' && r.data.title === '주일 행사 준비 회의', 'finish sets AI title');
ok(gemini.calls[gemini.calls.length - 1].body.contents[0].parts[0].text.startsWith('전체 녹취'), 'final pass uses full transcript');
ok(api('rename', { id: mid, title: '성탄 준비' }, lee).status === 403, 'other cannot rename');
ok(api('rename', { id: mid, title: '성탄 준비' }, kim).status === 200 && api('home', {}, lee).data.meetings[0].title === '성탄 준비', 'rename + shared list');
// rename person keeps authorship
ok(api('person', { id: 'u1', name: '김영수 집사' }, other).status === 200 && api('home', {}, lee).data.meetings[0].author === '김영수 집사', 'rename person updates author');
ok(api('rename', { id: mid, title: '성탄 준비2' }, kim).status === 200, 'renamed author still owns');
// delete
ok(api('delete', { id: mid }, kim).status === 200 && api('home', {}, kim).data.meetings.length === 0 && book.getSheetByName('lines').data.length === 1, 'delete meeting + lines');
ok(api('person-delete', { id: 'admin' }, other).status === 400, 'cannot delete admin');
ok(api('person-delete', { id: 'u2' }, other).status === 200 && api('home', {}, lee).status === 401, 'delete person ends access');
// lockout + doPost
for (let i = 0; i < 8; i++) api('login', { id: 'u1', password: 'bad' });
ok(api('login', { id: 'u1', password: 'temp123' }).status === 429, 'lockout');
const out = run('doPost')({ postData: { contents: JSON.stringify({ path: 'entrance' }) } });
ok(JSON.parse(out.text).status === 200, 'doPost JSON');
ok(JSON.parse(run('doPost')({ postData: { contents: 'garbage' } }).text).status === 401, 'doPost garbage handled');
