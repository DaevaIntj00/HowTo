'use strict';
/* سرویس مستقل ارتباط با مدل زبانی — ارائه‌دهنده‌محور (OpenAI-compatible).
   تغییر مدل/ارائه‌دهنده فقط با متغیرهای محیطی: AI_PROVIDER / AI_BASE_URL / AI_MODEL / AI_API_KEY / AI_TIMEOUT_MS
   پشتیبانی: OpenRouter، OpenAI، Ollama محلی، هر endpoint سازگار با /chat/completions

   قابلیت اطمینان:
   - طبقه‌بندی خطا: timeout / auth / provider_rate / provider / invalid_output / network / config
   - تلاش مجدد فقط برای: خطای موقت شبکه (۱ بار) و 5xx ارائه‌دهنده (۱ بار) — هرگز برای auth/429/timeout
   - خروجی ساختاریافته: parse → validate → حداکثر یک «تلاش اصلاح» → بازمحاسبه نتیجه ارزیابی سمت سرور
   - redact: کلید هرگز در پیام خطا/لاگ ظاهر نمی‌شود */
require('./env');

function redact(s) {
  let t = String(s == null ? '' : s);
  const k = process.env.AI_API_KEY;
  if (k) t = t.split(k).join('[REDACTED]');
  return t.replace(/sk-[A-Za-z0-9_-]{10,}/g, '[REDACTED]');
}

function mkErr(kind, message) { const e = new Error(redact(message)); e.kind = kind; return e; }

function parseJSON(s) {
  let t = String(s).trim();
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a > -1 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

/* نتیجه ارزیابی فقط از معیارهای اعتبارسنجی‌شده محاسبه می‌شود — verdict مدل هرگز معیار نیست */
function recomputeAssess(d, payload) {
  const norm = s => String(s == null ? '' : s).trim();
  const byName = new Map((Array.isArray(d.criteria) ? d.criteria : []).map(c => [norm(c.name), c]));
  const crit = (payload.criteria || []).map(cn => {
    const r = byName.get(norm(cn));
    const status = r && ['ok', 'partial', 'missing'].includes(r.status) ? r.status : 'missing';
    const reason = (r && typeof r.reason === 'string' && r.reason.trim()) ? r.reason.slice(0, 300) : (status === 'ok' ? 'برآورده شد.' : 'ارزیابی نشده.');
    return { name: cn, status: status, reason: reason };
  });
  const pass = crit.length > 0 && crit.every(c => c.status === 'ok');
  const advice = (typeof d.advice === 'string' && d.advice.trim()) ? d.advice.slice(0, 500) : (pass ? 'همه معیارها برآورده شده‌اند.' : 'برای قبولی، معیارهای ناتکمیل را انجام بده و دوباره ارزیابی بگیر.');
  return { criteria: crit, verdict: pass ? 'pass' : 'needs_work', advice: advice };
}

function createAI() {
  const key = process.env.AI_API_KEY || '';
  const base = (process.env.AI_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
  const model = process.env.AI_MODEL || 'google/gemini-2.0-flash-001';
  const provider = process.env.AI_PROVIDER || 'openrouter';
  const timeoutMs = Math.max(1000, +(process.env.AI_TIMEOUT_MS || 60000));

  async function complete(messages, opts) {
    const o = opts || {};
    if (!key) throw mkErr('config', 'کلید API تنظیم نشده است');
    let lastNet = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const body = { model: model, messages: messages, temperature: o.temperature == null ? 0.4 : o.temperature, max_tokens: o.maxTokens || 1200 };
        if (o.json) body.response_format = { type: 'json_object' };
        const r = await fetch(base + '/chat/completions', { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key }, body: JSON.stringify(body) });
        if (!r.ok) {
          const tx = await r.text().catch(() => '');
          if (o.json && r.status === 400 && /response_format/i.test(tx)) { o.json = false; continue; }
          if (r.status === 401 || r.status === 403) throw mkErr('auth', 'HTTP ' + r.status + ' — ' + tx.slice(0, 200));
          if (r.status === 429) throw mkErr('provider_rate', 'HTTP 429 — ' + tx.slice(0, 200));
          const e = mkErr('provider', 'HTTP ' + r.status + ' — ' + tx.slice(0, 200));
          if (r.status >= 500 && attempt === 0) { lastNet = e; await new Promise(s => setTimeout(s, 1000)); continue; }
          throw e;
        }
        const d = await r.json();
        const c = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
        if (typeof c !== 'string' || !c.trim()) throw mkErr('invalid_output', 'پاسخ مدل خالی بود');
        return c;
      } catch (e) {
        if (e && e.kind) throw e;
        if (e && e.name === 'AbortError') throw mkErr('timeout', 'timeout after ' + timeoutMs + 'ms');
        if (attempt === 0) { lastNet = e; await new Promise(s => setTimeout(s, 1000)); continue; }
        throw mkErr('network', 'fetch failed: ' + (e && e.message || e));
      } finally { clearTimeout(t); }
    }
    throw lastNet ? mkErr('network', String(lastNet.message || 'network')) : mkErr('internal', 'unknown');
  }

  async function task(inp) {
    const P = require('./prompts');
    const name = inp.task, payload = inp.payload || {};

    if (name === 'chat') {
      const msgs = [{ role: 'system', content: P.chat(payload) }];
      (payload.history || []).forEach(h => msgs.push({ role: h.role, content: h.content }));
      msgs.push({ role: 'user', content: payload.question });
      const reply = await complete(msgs, { maxTokens: 800 });
      const text = String(reply).trim().slice(0, 4000);
      if (!text) throw mkErr('invalid_output', 'پاسخ مدل خالی بود');
      return { reply: text };
    }

    const msgs = [{ role: 'system', content: P[name](payload) }];
    msgs.push({ role: 'user', content: JSON.stringify(payload) });
    let lastVErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await complete(msgs, { json: true, maxTokens: name === 'roadmap' ? 2000 : 1200 });
      let d = null, ve = null;
      try { d = parseJSON(raw); } catch (e) { ve = 'JSON قابل تجزیه نبود'; }
      if (d !== null && typeof d === 'object') {
        ve = P.validate(name, d, payload);
        if (!ve && name === 'assess') d = recomputeAssess(d, payload);
      } else if (d === null) { ve = ve || 'JSON قابل تجزیه نبود'; }
      else { ve = 'ساختار JSON نامعتبر بود'; }
      if (!ve) return d;
      lastVErr = ve;
      msgs.push({ role: 'assistant', content: String(raw).slice(0, 4000) });
      msgs.push({ role: 'user', content: 'خروجی قبلی معتبر نبود (' + ve + '). فقط همان شیء JSON اصلاح‌شده را برگردان؛ بدون هیچ توضیح اضافه.' });
    }
    throw mkErr('invalid_output', 'خروجی مدل معتبر نبود: ' + lastVErr);
  }

  return { available: () => !!key, complete: complete, task: task, info: () => ({ provider: provider, model: model, base: base }) };
}

module.exports = { createAI: createAI, redact: redact };
