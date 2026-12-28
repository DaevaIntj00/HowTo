'use strict';
/* سرور سبک HowTo — بدون هیچ وابستگی (فقط Node.js ≥ 18)
   - سرو استاتیک پوشه app/ با هدرهای امنیتی پایه
   - POST /api/ai/task → پراکسی امن به مدل زبانی (کلید فقط سمت سرور)
   - GET  /api/health  → وضعیت AI برای فرانت‌اند
   امنیت: اعتبارسنجی ورودی per-task · محدودیت حجم بدنه (413) · محدودیت نرخ وزن‌دار (429+Retry-After)
          طبقه‌بندی خطاها بدون افشای جزئیات · redact کلید در لاگ · بدون ثبت محتوای کاربر
   اجرا: node server/server.js (پورت پیش‌فرض 3000) — متغیرها: .env.example */

const http = require('http');
const fs = require('fs');
const path = require('path');
require('./env');
const { createAI, redact } = require('./ai-service');

const AI = createAI();
const PORT = +(process.env.PORT || 3000);
const APP_DIR = path.join(__dirname, '..', 'app');
const MAX_BODY = Math.max(1024, +(process.env.MAX_BODY_BYTES || 65536));
const RL_WIN = 60000;
const WEIGHT = { roadmap: 3, profile: 1, assess: 1, chat: 1 };
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.md': 'text/plain; charset=utf-8' };

/* ── گزارش سرور: بدون محتوای کاربر؛ کلیدها redact می‌شوند ── */
function log(level, msg) { console.log('[' + new Date().toISOString() + '][' + level + '] ' + redact(String(msg == null ? '' : msg))); }

/* ── محدودیت نرخ وزن‌دار در حافظه (تک‌نمونه‌ای) ──
   roadmap=3 واحد (گران‌ترین)، بقیه=1؛ بودجه پیش‌فرض 20 واحد در دقیقه برای هر IP.
   برای اجرای چندنمونه‌ای، فروشگاه مشترک (مثل Redis) لازم است → docs/SECURITY.md */
const buckets = new Map();
function rateState(ip) { const now = Date.now(); let b = buckets.get(ip); if (!b) { b = []; buckets.set(ip, b); } while (b.length && now - b[0] > RL_WIN) b.shift(); return b; }
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) { if (!b.length || now - b[b.length - 1] > 300000) buckets.delete(k); } if (buckets.size > 20000) buckets.clear(); }, 120000).unref();

function json(res, code, obj, extra) {
  if (res.headersSent) return;
  const h = { 'Content-Type': 'application/json; charset=utf-8' };
  if (extra) Object.assign(h, extra);
  res.writeHead(code, h);
  res.end(JSON.stringify(obj));
}

function safePath(p) {
  // Resolve against the app directory, then verify the relative path boundary.
  // A plain startsWith(APP_DIR) check is unsafe because sibling paths can share
  // the same textual prefix (for example: /app-secret).
  const f = path.resolve(APP_DIR, '.' + (p.startsWith('/') ? p : '/' + p));
  const relative = path.relative(APP_DIR, f);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return null;
  return f;
}

/* ── اعتبارسنجی/پالایش ورودی (per-task) — خروجی: رشته خطا یا {task,payload} پالایش‌شده ──
   فیلدهای ناشناخته حذف می‌شوند؛ انواع/طول‌ها/بازه‌ها سخت‌گیرانه چک می‌شوند. */
function isStr(v, min, max) { return typeof v === 'string' && v.trim().length >= min && v.length <= max; }
function isInt(v, min, max) { return Number.isInteger(v) && v >= min && v <= max; }
function strArr(v, maxItems, maxLen) { return Array.isArray(v) && v.length >= 1 && v.length <= maxItems && v.every(x => isStr(x, 1, maxLen)); }
function cleanObj(o, depth) {
  if (o == null || typeof o !== 'object' || depth > 3) return null;
  if (Array.isArray(o)) { if (!o.length || o.length > 10) return null; const r = o.map(x => typeof x === 'string' ? (x.length <= 300 ? x : null) : (typeof x === 'number' && isFinite(x) ? x : null)); return r.every(x => x !== null) ? r : null; }
  const keys = Object.keys(o); if (!keys.length || keys.length > 20) return null;
  const out = {};
  for (const k of keys) { if (!k || k.length > 40) return null; const v = o[k];
    if (typeof v === 'string') { if (v.length > 600) return null; out[k] = v; }
    else if (typeof v === 'number' && isFinite(v)) out[k] = v;
    else if (Array.isArray(v) || (v && typeof v === 'object')) { const c = cleanObj(v, depth + 1); if (c === null) return null; out[k] = c; }
    else return null; }
  return out;
}

function validateInput(inp) {
  if (!inp || typeof inp !== 'object' || Array.isArray(inp)) return 'بدنه نامعتبر';
  if (!['roadmap', 'profile', 'assess', 'chat'].includes(inp.task)) return 'task نامعتبر';
  const p = inp.payload;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'payload نامعتبر';
  const t = inp.task, out = {};

  if (t === 'chat') {
    if (!isStr(p.question, 1, 2000)) return 'سؤال نامعتبر';
    out.question = p.question;
    if (p.history !== undefined) {
      if (!Array.isArray(p.history) || p.history.length > 12) return 'تاریخچه نامعتبر';
      for (const h of p.history) if (!h || typeof h !== 'object' || !['user', 'assistant'].includes(h.role) || !isStr(h.content, 1, 4000)) return 'پیام تاریخچه نامعتبر';
      out.history = p.history.map(h => ({ role: h.role, content: h.content }));
    }
    if (p.skillName !== undefined) { if (!isStr(p.skillName, 1, 80)) return 'skillName نامعتبر'; out.skillName = p.skillName; }
    if (p.level !== undefined) { if (!isInt(p.level, 0, 2)) return 'سطح نامعتبر'; out.level = p.level; }
    if (p.phaseName !== undefined) { if (!isStr(p.phaseName, 1, 120)) return 'phaseName نامعتبر'; out.phaseName = p.phaseName; }
    if (p.resources !== undefined) { if (!strArr(p.resources, 20, 120)) return 'resources نامعتبر'; out.resources = p.resources; }
  } else if (t === 'roadmap') {
    if (!isStr(p.skillName, 1, 80)) return 'skillName نامعتبر'; out.skillName = p.skillName;
    if (!isInt(p.level, 0, 2)) return 'سطح نامعتبر'; out.level = p.level;
    if (!Array.isArray(p.phases) || p.phases.length < 1 || p.phases.length > 6) return 'phases نامعتبر';
    for (const ph of p.phases) if (!ph || typeof ph !== 'object' || !isInt(ph.id, 1, 4) || !isStr(ph.name, 1, 80)) return 'phases نامعتبر';
    out.phases = p.phases.map(ph => ({ id: ph.id, name: ph.name }));
    if (p.profile !== undefined) { const c = cleanObj(p.profile, 0); if (c === null) return 'profile نامعتبر'; out.profile = c; }
    if (p.skeleton !== undefined) {
      if (!Array.isArray(p.skeleton) || p.skeleton.length !== p.phases.length) return 'skeleton نامعتبر';
      for (const s of p.skeleton) if (!s || typeof s !== 'object' || !isStr(s.name, 1, 80) || !strArr(s.topics, 8, 200) || !isStr(s.exercise, 1, 400) || !isStr(s.project, 1, 400) || !strArr(s.criteria, 5, 200)) return 'skeleton نامعتبر';
      out.skeleton = p.skeleton.map(s => ({ name: s.name, topics: s.topics, exercise: s.exercise, project: s.project, criteria: s.criteria }));
    }
  } else if (t === 'profile') {
    const c = cleanObj(p.profile, 0); if (c === null) return 'profile نامعتبر'; out.profile = c;
  } else {
    if (p.skillName !== undefined) { if (!isStr(p.skillName, 1, 80)) return 'skillName نامعتبر'; out.skillName = p.skillName; }
    if (p.level !== undefined) { if (!isInt(p.level, 0, 2)) return 'سطح نامعتبر'; out.level = p.level; }
    if (p.phase !== undefined) { if (!isStr(p.phase, 1, 120)) return 'phase نامعتبر'; out.phase = p.phase; }
    if (!strArr(p.criteria, 8, 200)) return 'criteria نامعتبر'; out.criteria = p.criteria;
    if (typeof p.output !== 'string' || p.output.length > 4000) return 'خروجی نامعتبر'; out.output = p.output;
    if (!Array.isArray(p.checked) || p.checked.length !== p.criteria.length || !p.checked.every(x => typeof x === 'boolean')) return 'checked نامعتبر'; out.checked = p.checked;
  }
  return { task: t, payload: out };
}

/* نقشه کد HTTP برای انواع خطای AI — بدون افشای جزئیات داخلی */
const ERR_MAP = {
  timeout: [504, 'زمان پاسخ مدل به پایان رسید؛ کمی بعد دوباره تلاش کن.'],
  auth: [502, 'کلید API نامعتبر است؛ AI_API_KEY در server/.env را بررسی کن.'],
  provider_rate: [502, 'سرویس ارائه‌دهنده مدل شلوغ است؛ کمی بعد تلاش کن.'],
  provider: [502, 'سرویس مدل موقتاً در دسترس نیست؛ بعداً تلاش کن.'],
  invalid_output: [502, 'پاسخ مدل معتبر نبود؛ دوباره تلاش کن.'],
  network: [502, 'ارتباط با سرویس مدل برقرار نشد؛ اتصال شبکه و AI_BASE_URL را بررسی کن.'],
  config: [503, 'تنظیمات هوش مصنوعی ناقص است.'],
  internal: [500, 'خطای داخلی سرور.']
};

const server = http.createServer((req, res) => {
  try {
    const start = Date.now();
    const ip = req.socket.remoteAddress || '?';

    if (req.url.startsWith('/api/')) {
      if (req.url === '/api/health') return json(res, 200, { ok: true, ai: AI.available(), provider: AI.info().provider, model: AI.info().model, mode: AI.available() ? 'live' : 'demo' });

      if (req.url === '/api/ai/task') {
        if (req.method !== 'POST') return json(res, 405, { error: 'فقط POST' });
        if (!AI.available()) return json(res, 503, { error: 'کلید API تنظیم نشده است. فایل server/.env را از روی .env.example بساز و AI_API_KEY را پر کن.' });

        let body = '', size = 0, dead = false;
        req.on('data', c => {
          if (dead) return;
          size += c.length;
          if (size > MAX_BODY) {
            dead = true;
            json(res, 413, { error: 'درخواست بیش از حد بزرگ است (حداکثر ' + Math.round(MAX_BODY / 1024) + ' کیلوبایت).' });
            log('warn', '413 body too large ip=' + ip);
            req.removeAllListeners('data'); req.on('data', () => {});
            setTimeout(() => { try { req.destroy(); } catch (e) {} }, 500);
            return;
          }
          body += c;
        });
        req.on('end', async () => {
          if (dead || res.headersSent) return;
          let inp;
          try { inp = JSON.parse(body || '{}'); } catch (e) { return json(res, 400, { error: 'بدنه JSON معتبر نیست.' }); }
          const v = validateInput(inp);
          if (typeof v === 'string') { log('warn', '400 validation: ' + v); return json(res, 400, { error: v }); }

          const max = +(process.env.RATE_LIMIT || 20);
          const w = WEIGHT[v.task] || 1;
          const b = rateState(ip);
          if (b.length + w > max) {
            const retry = b.length ? Math.max(1, Math.ceil((b[0] + RL_WIN - Date.now()) / 1000)) : 60;
            log('warn', '429 rate limit ip=' + ip + ' weight=' + w);
            return json(res, 429, { error: 'تعداد درخواست‌ها زیاد است؛ ' + retry + ' ثانیه دیگر دوباره تلاش کن.' }, { 'Retry-After': String(retry) });
          }
          for (let i = 0; i < w; i++) b.push(Date.now());

          try {
            const out = await AI.task({ task: v.task, payload: v.payload });
            log('info', 'AI ' + v.task + ' ok ' + (Date.now() - start) + 'ms');
            json(res, 200, out);
          } catch (e) {
            const kind = (e && e.kind) || 'internal';
            const m = ERR_MAP[kind] || ERR_MAP.internal;
            log('error', 'AI ' + v.task + ' failed kind=' + kind + ' ' + (Date.now() - start) + 'ms :: ' + (e && e.message || ''));
            json(res, m[0], { error: m[1] });
          }
        });
        return;
      }
      return json(res, 404, { error: 'مسیر API نامعلوم.' });
    }

    let p;
    try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { return json(res, 400, { error: 'مسیر نامعتبر.' }); }
    if (p === '/') p = '/index.html';
    const f = safePath(p);
    if (!f) return json(res, 400, { error: 'مسیر نامعتبر.' });
    fs.readFile(f, (e, d) => {
      if (e) return json(res, 404, { error: 'یافت نشد.' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer' });
      res.end(d);
    });
  } catch (e) {
    log('error', 'handler crash: ' + (e && e.message || e));
    try { json(res, 500, { error: 'خطای داخلی سرور.' }); } catch (e2) {}
  }
});

process.on('uncaughtException', e => log('error', 'uncaughtException: ' + (e && e.message || e)));
process.on('unhandledRejection', e => log('error', 'unhandledRejection: ' + (e && (e.message || e) || e)));

server.listen(PORT, '0.0.0.0', () => log('info', 'HowTo server → http://localhost:' + PORT + ' | AI: ' + (AI.available() ? 'فعال (' + AI.info().model + ')' : 'حالت آزمایشی (کلید تنظیم نشده)')));
