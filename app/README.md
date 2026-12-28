# HowTo — اپ

**نسخه اصلی و تنها نسخه فعال: `index.html`** — تک‌فایل (HTML/CSS/JS خالص)، بدون build، بدون وابستگی. مستقیماً در مرورگر باز می‌شود (حالت آزمایشی AI) یا از طریق `node server/server.js` (حالت هوشمند — README ریشه را ببین).

## بخش‌های کد (داخل index.html، به ترتیب)

1. **زیرساخت:** هندلر خطای سراسری، `esc` (فرار متن مدل)، `toast`، هندلر لینک بیرونی
2. **داده:** `S` (۱۵ مهارت + منابع)، `Q` (۱۰ سؤال)، `SKY` (سرفصل ۱۵×۴)، `RX` (غنیم‌ت منابع)، `CATS/KT/PH/GOAL`
3. **ذخیره‌سازی:** `ST` — localStorage با try/catch (کلید `howto_v1`: پاسخ‌ها، منابع ➕، تکمیل فازها، ارزیابی‌ها، نقشه AI)
4. **کلاینت AI:** `AI` — health check، حالت live/demo، `task()` با timeout
5. **مصاحبه چتی** (۱۰ سؤال، ۵ مورد چندانتخابی) + اصلاح پاسخ
6. **منابع:** `pool()` + قانون سخت `OK(r)` + `resA` (با ارائه‌دهنده/سطح/تاریخ بررسی)
7. **پروفایل:** `buildProfile` + `profileRules` + `aiProfile`
8. **سرفصل/ارزیابی:** `phaseBody/assess/fbHtml/markDone/refreshPhase/progHtml`
9. **نقشه راه:** `result()` — فازها + fallback سه‌لایه + منابع تکمیلی + جوامع
10. **دستیار:** پنل ۹ درخواست + گفتگوی آزاد (`sendChat`) + ➕
11. **شخصی‌سازی هوشمند:** `aiEnhance` (فازها قفل: تعداد/ترتیب/نام ثابت)
12. **درباره پروژه / بازیابی / حذف اطلاعات**

## هارنس‌های QA (تولیدشده با sed از index.html — بعد از هر تغییر دوباره بساز)

```bash
cd app
sed "s|^home();$|start('py');pick(0);|" index.html > qa-interview.html
sed "s|^home();$|sk='py';a={0:0,1:[2],2:0,3:[0],4:[0,3],5:1,6:1,7:1,8:[2],9:[2,5]};result();openChat();|" index.html > qa-chat.html
sed "s|^home();$|sk='py';a={0:0,1:[2],2:0,3:[0],4:[0,3],5:1,6:1,7:1,8:[2],9:[2,5]};result();scrollTo(0,700);|" index.html > qa-roadmap.html
awk '/<script>/{f=1;next}/<\/script>/{f=0}f' index.html > /tmp/app.js && node --check /tmp/app.js
```

توجه: پوشه‌های `css/`، `js/` و `assets/` (نسخه چندفایلی قدیمی و بلااستفاده) حذف شدند — `index.html` به هیچ‌کدام ارجاع ندارد.
