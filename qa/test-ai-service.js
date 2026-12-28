/* تست واحد ai-service — fetch شبیه‌سازی‌شده؛ اجرا: node qa/test-ai-service.js (از ریشه پروژه) */
process.env.AI_API_KEY='sk-TEST-SECRET-1234567890abcd';
const {createAI,redact}=require(require('path').join(process.cwd(),'server','ai-service.js'));
let pass=0,fail=0;
function t(n,c,x){if(c){pass++;console.log('PASS',n)}else{fail++;console.log('FAIL',n,x!==undefined?JSON.stringify(x).slice(0,200):'')}}
let calls=0,script=[];
global.fetch=async(url,opts)=>{const c=calls++;const step=script[Math.min(c,script.length-1)];return typeof step==='function'?step(opts):step};
function ok(content){return {ok:true,status:200,text:async()=>'',json:async()=>({choices:[{message:{content}}]})}}
function resp(status,body){return {ok:status>=200&&status<300,status,text:async()=>body,json:async()=>({choices:[{message:{content:body}}]})}}

(async()=>{
const r=redact('x sk-TEST-SECRET-1234567890abcd y sk-zzzz1234567890abcd z');
t('redact کلید واقعی حذف شود',!r.includes('sk-TEST-SECRET'),r);
t('redact الگوی sk- عمومی',!/sk-[A-Za-z0-9_-]{10,}/.test(r),r);

const AI=createAI();

calls=0;script=[ok(JSON.stringify({criteria:[{name:'معیار ۱',status:'ok',reason:'انجام شد'},{name:'معیار ۲',status:'maybe',reason:'نامشخص'},{name:'معیار ۱',status:'ok',reason:'dup'}],verdict:'pass',advice:'قبول است'}))];
const a1=await AI.task({task:'assess',payload:{criteria:['معیار ۱','معیار ۲','معیار ۳'],output:'x',checked:[true,false,false]}});
t('assess: verdict بازمحاسبه=needs_work',a1.verdict==='needs_work',a1);
t('assess: وضعیت نامعتبر→missing',a1.criteria[1].status==='missing',a1.criteria[1]);
t('assess: معیار غایب→missing+دلیل',a1.criteria[2].status==='missing'&&a1.criteria[2].reason==='ارزیابی نشده.',a1.criteria[2]);
t('assess: نام معیارها از ورودی',a1.criteria[2].name==='معیار ۳',a1.criteria[2]);
t('assess: advice مدل حفظ شد',a1.advice==='قبول است',a1.advice);

calls=0;script=[ok(JSON.stringify({criteria:[{name:'الف',status:'ok',reason:'x'},{name:'ب',status:'ok',reason:'y'}],verdict:'needs_work',advice:''}))];
const a2=await AI.task({task:'assess',payload:{criteria:['الف','ب'],output:'x',checked:[true,true]}});
t('assess: همه ok → pass (از معیارها نه مدل)',a2.verdict==='pass',a2);

const validRd=JSON.stringify({phases:[{topics:['a','b'],exercise:'e',project:'p',criteria:['c1','c2']},{topics:['c'],exercise:'e2',project:'p2',criteria:['c3']}],note:'n'});
calls=0;script=[ok('متاسفانه این یک پاسخ متنی است، JSON نیست'),ok(validRd)];
const rd1=await AI.task({task:'roadmap',payload:{skillName:'پایتون',level:0,phases:[{id:1,name:'الف'},{id:2,name:'ب'}]}});
t('roadmap: repair موفق',Array.isArray(rd1.phases)&&rd1.phases.length===2,rd1);
t('roadmap: دقیقا ۲ فراخوانی مدل',calls===2,calls);

calls=0;script=[ok('بد'),ok('بد')];
let threw=null;try{await AI.task({task:'roadmap',payload:{skillName:'پایتون',level:0,phases:[{id:1,name:'الف'}]}})}catch(e){threw=e}
t('roadmap: شکست→invalid_output',threw&&threw.kind==='invalid_output',threw&&threw.message);
t('roadmap: تلاش‌ها محدود به ۲',calls===2,calls);

const bad3=JSON.stringify({phases:[{topics:['a'],exercise:'e',project:'p',criteria:['c']},{topics:['a'],exercise:'e',project:'p',criteria:['c']},{topics:['a'],exercise:'e',project:'p',criteria:['c']}],note:''});
calls=0;script=[ok(bad3),ok(bad3)];
threw=null;try{await AI.task({task:'roadmap',payload:{skillName:'پایتون',level:0,phases:[{id:1,name:'الف'},{id:2,name:'ب'}]}})}catch(e){threw=e}
t('roadmap: عدم تطابق تعداد→خطا',threw&&threw.kind==='invalid_output'&&/تعداد/.test(threw.message),threw&&threw.message);

process.env.AI_TIMEOUT_MS='150';
const AI2=createAI();
calls=0;script=[(opts)=>new Promise((res,rej)=>{opts.signal.addEventListener('abort',()=>{const e=new Error('aborted');e.name='AbortError';rej(e)})})];
const t0=Date.now();threw=null;
try{await AI2.task({task:'chat',payload:{question:'سلام'}})}catch(e){threw=e}
t('timeout: kind=timeout',threw&&threw.kind==='timeout',threw&&threw.message);
t('timeout: بدون تلاش مجدد',calls===1,calls);
t('timeout: سریع (<2s)',Date.now()-t0<2000,Date.now()-t0);

calls=0;script=[resp(401,'Unauthorized')];
threw=null;try{await AI2.task({task:'chat',payload:{question:'سلام'}})}catch(e){threw=e}
t('auth 401: kind=auth',threw&&threw.kind==='auth',threw&&threw.message);
t('auth: بدون تلاش مجدد',calls===1,calls);

calls=0;script=[resp(429,'rate limited')];
threw=null;try{await AI2.task({task:'chat',payload:{question:'سلام'}})}catch(e){threw=e}
t('provider 429: kind=provider_rate',threw&&threw.kind==='provider_rate',threw&&threw.message);
t('429: بدون تلاش مجدد',calls===1,calls);

calls=0;script=[resp(500,'oops'),resp(200,'باشه')];
const c1=await AI2.task({task:'chat',payload:{question:'سلام'}});
t('provider 5xx: retry سپس موفق',c1.reply==='باشه',c1);
t('5xx: دو فراخوانی',calls===2,calls);

calls=0;script=[()=>Promise.reject(new Error('ECONNRESET')),resp(200,'دوباره')];
const c2=await AI2.task({task:'chat',payload:{question:'سلام'}});
t('network: retry سپس موفق',c2.reply==='دوباره',c2);
calls=0;script=[()=>Promise.reject(new Error('ECONNRESET')),()=>Promise.reject(new Error('ECONNRESET'))];
threw=null;try{await AI2.task({task:'chat',payload:{question:'سلام'}})}catch(e){threw=e}
t('network: شکست→kind=network',threw&&threw.kind==='network',threw&&threw.message);

calls=0;script=[(opts)=>{if(String(opts.body).includes('response_format'))return resp(400,'response_format not supported');return ok(JSON.stringify({summary:'س',strengths:['الف'],focus:['ب'],tip:'ت'}))}];
const c3=await AI2.task({task:'profile',payload:{profile:{skill:'پایتون'}}});
t('response_format: تطبیق خودکار',c3&&c3.summary==='س',c3);
t('response_format: دو فراخوانی',calls===2,calls);

calls=0;script=[{ok:true,status:200,text:async()=>'',json:async()=>({weird:true})}];
threw=null;try{await AI2.task({task:'chat',payload:{question:'سلام'}})}catch(e){threw=e}
t('پاسخ غیرمنتظره: invalid_output',threw&&threw.kind==='invalid_output',threw&&threw.message);

calls=0;script=[ok('   ')];
threw=null;try{await AI2.task({task:'chat',payload:{question:'سلام'}})}catch(e){threw=e}
t('پاسخ خالی: invalid_output',threw&&threw.kind==='invalid_output',threw&&threw.message);

calls=0;script=[ok('x'.repeat(5000))];
const c4=await AI2.task({task:'chat',payload:{question:'سلام'}});
t('سقف پاسخ 4000',c4.reply.length===4000,c4.reply.length);

calls=0;script=[ok(JSON.stringify({summary:'س',strengths:['الف'],focus:['ب'],tip:'ت'}))];
const p1=await AI.task({task:'profile',payload:{profile:{skill:'پایتون',level:'مبتدی',goals:['کار']}}});
t('profile: ساختار معتبر',p1.summary==='س'&&Array.isArray(p1.strengths),p1);

console.log('=== نتیجه: '+pass+' PASS / '+fail+' FAIL ===');
process.exit(fail?1:0);
})().catch(e=>{console.error('CRASH',e);process.exit(2)});
