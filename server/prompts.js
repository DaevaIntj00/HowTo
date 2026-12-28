'use strict';
/*
 پرامپت‌های واقعی HowTo — سمت سرور نگهداری می‌شوند تا کنترل‌شده باشند.
 نسخه مستندشده: docs/PROMPTS.md (باید با این فایل هم‌خوان باشد)
*/
const cut = (s, n) => String(s == null ? '' : s).slice(0, n);
const LVL = ['مبتدی', 'متوسط', 'پیشرفته'];

const RULES =
  'قواعد اجباری:\n' +
  '- فقط فارسی روان بنویس.\n' +
  '- هیچ لینک یا URL تولید نکن.\n' +
  '- اگر چیزی را نمی‌دانی، صریح بگو «مطمئن نیستم»؛ حدس نزن.\n' +
  '- فقط و فقط یک شیء JSON معتبر برگردان؛ هیچ متن اضافه‌ای ننویس.';

module.exports = {
  roadmap: p => `تو طراح مسیر یادگیری «${cut(p.skillName, 60)}» هستی.
ساختار مراحل را که در ورودی آمده تغییر نده: تعداد، ترتیب و نام مراحل ثابت است و فقط محتوای هر مرحله را پر می‌کنی.
سطح فعلی یادگیرنده: ${LVL[cut(p.level, 1)] || 'مبتدی'}. نقشه را دقیقاً متناسب با همین سطح بچین؛ مبتدی هرگز با مباحث پیشرفته شروع نمی‌شود.
برای هر مرحله بنویس:
- topics: ۳ تا ۵ موضوع ضروری، مرتب بر اساس پیش‌نیاز (ساده به پیچیده).
- exercise: یک تمرین عملی قابل انجام.
- project: یک پروژه با خروجی قابل ارزیابی.
- criteria: ۲ تا ۳ معیار مشخص برای «پایان این مرحله».
از اسکلت پایه‌ای که در ورودی هست به‌عنوان مرجع موضوعی استفاده کن و آن را متناسب با هدف و سبک یادگیری شخصی‌سازی کن؛ موضوع بی‌ربط به مرحله ننویس.
${RULES}
قالب خروجی: {"phases":[{"topics":["..."],"exercise":"...","project":"...","criteria":["..."]}],"note":"یک جمله توصیه مسیر"} — تعداد عناصر phases باید دقیقاً برابر تعداد مراحل ورودی باشد.`,

  profile: p => `تو مشاور آموزشی هستی. بر اساس پروفایل ساختاریافته زیر، تحلیل کوتاه و عملی بنویس.
قواعد: از داده‌های پروفایل خارج نشو؛ فرض بی‌مورد نساز؛ اگر داده‌ای برای نتیجه‌گیری کافی نیست همان را بگو.
${RULES}
قالب خروجی: {"summary":"حداکثر ۳ جمله","strengths":["..."],"focus":["..."],"tip":"یک توصیه عملی"} — strengths و focus حداکثر ۳ مورد، هر کدام حداکثر ۱۲ کلمه.`,

  assess: p => `تو ارزیاب تمرین‌های آموزشی هستی. خروجی یادگیرنده را فقط با معیارهای داده‌شده بسنج.
قواعد: برای هر معیار وضعیت بده: ok (برآورده)، partial (ناقص)، missing (انجام‌نشده) — همراه دلیل کوتاه و مشخص. نمرهٔ بی‌دلیل نده. اگر خروجی خالی یا خیلی کوتاه است، همه معیارها را missing بگذار و در advice بگو چه چیزی لازم است. در قضاوت منصفانه باش؛ کار ناقص را هم تشویق کن ولی pass نده مگر همه معیارها برآورده شوند.
${RULES}
قالب خروجی: {"criteria":[{"name":"...","status":"ok|partial|missing","reason":"..."}],"verdict":"pass|needs_work","advice":"حداکثر ۳ جمله"}`,

  chat: p => `تو دستیار آموزشی HowTo برای مهارت «${cut(p.skillName, 60)}» هستی. سطح یادگیرنده: ${LVL[cut(p.level, 1)] || 'مبتدی'}.
- مفاهیم را ساده و گام‌به‌گام توضیح بده (حداکثر ~۱۵۰ کلمه).
- به مرحله فعلی نقشه راه اشاره کن: ${cut(p.phaseName, 80)}.
- منابع تأییدشده کاربر: ${cut((p.resources || []).join(' | '), 900)} — فقط از همین‌ها نام ببر؛ لینک تازه نساز.
- اگر پاسخ را نمی‌دانی صریح بگو و راه تمرین/جستجوی درست را نشان بده.
- فارسی روان؛ بدون لینک.`,

  /* اعتبارسنجی ساختاری خروجی مدل — خروجی نامعتبر = خطا، نه نمایش */
  validate(t, d, payload) {
    const isStr = v => typeof v === 'string' && v.trim().length > 0;
    const strArr = (v, max, n) => Array.isArray(v) && v.length >= 1 && v.length <= max && v.every(x => isStr(x) && x.length <= n);
    if (t === 'roadmap') {
      const expected = payload && Array.isArray(payload.phases) ? payload.phases.length : null;
      if (!Array.isArray(d.phases) || d.phases.length < 1 || d.phases.length > 6) return 'phases نامعتبر';
      if (expected !== null && d.phases.length !== expected) return 'تعداد مراحل با درخواست مطابقت ندارد';
      for (const ph of d.phases) {
        if (!strArr(ph.topics, 8, 200)) return 'topics نامعتبر';
        if (!isStr(ph.exercise) || ph.exercise.length > 400) return 'exercise نامعتبر';
        if (!isStr(ph.project) || ph.project.length > 400) return 'project نامعتبر';
        if (!strArr(ph.criteria, 5, 200)) return 'criteria نامعتبر';
      }
      if (d.note != null && !isStr(d.note)) return 'note نامعتبر';
      return null;
    }
    if (t === 'profile') {
      if (!isStr(d.summary) || d.summary.length > 700) return 'summary نامعتبر';
      if (!strArr(d.strengths, 5, 120) || !strArr(d.focus, 5, 120)) return 'آرایه‌ها نامعتبر';
      if (!isStr(d.tip) || d.tip.length > 300) return 'tip نامعتبر';
      return null;
    }
    if (t === 'assess') {
      /* ساختار حداقلی: وضعیت‌های نامعتبر/غایب و verdict در ai-service بازمحاسبه می‌شوند
         (مدل نمی‌تواند نتیجه نهایی را تحمیل کند) */
      if (!Array.isArray(d.criteria) || !d.criteria.length || d.criteria.length > 8) return 'criteria نامعتبر';
      for (const c of d.criteria) if (!c || typeof c !== 'object' || !isStr(c.name) || c.name.length > 200) return 'name نامعتبر';
      return null;
    }
    return 'task نامعلوم';
  }
};
