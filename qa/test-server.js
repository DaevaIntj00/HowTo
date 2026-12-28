/* تست HTTP سرور — اجرا: node qa/test-server.js (سرور واقعی با کلید قلابی spawn می‌شود) */
const {spawn}=require('child_process');
const http=require('http');
// Local mock OpenAI-compatible provider: deterministic and does not require internet.
const mockProvider=http.createServer((req,res)=>{
  res.writeHead(401,{'Content-Type':'application/json'});
  res.end(JSON.stringify({error:{message:'Invalid API key (test fixture)'}}));
});
const ROOT=process.cwd();
let pass=0,fail=0;
function t(n,c,x){if(c){pass++;console.log('PASS',n)}else{fail++;console.log('FAIL',n,x!==undefined?String(x).slice(0,300):'')}}
async function req(port,method,path,body,headers){
  const r=await fetch('http://127.0.0.1:'+port+path,{method:method,body:body||undefined,headers:headers||(body?{'Content-Type':'application/json'}:{})});
  const tx=await r.text();
  let j=null;try{j=JSON.parse(tx)}catch(e){}
  return {status:r.status,text:tx,json:j,headers:r.headers};
}
async function run(port,base){
  /* 1) health */
  let r=await req(port,'GET','/api/health');
  t('health 200',r.status===200&&r.json&&r.json.ok===true,r.text);
  t('health: ai='+base.ai,r.json&&r.json.ai===base.ai,r.text);
  /* 2) استاتیک + traversal */
  r=await req(port,'GET','/');
  t('static / 200 html',r.status===200&&/HowTo/.test(r.text)&&/text\/html/.test(r.headers.get('content-type')),r.status);
  t('هدر nosniff',r.headers.get('x-content-type-options')==='nosniff',r.headers.get('x-content-type-options'));
  r=await req(port,'GET','/../server/.env');
  t('traversal بسته',r.status>=400,r.status);
  r=await req(port,'GET','/%2e%2e%2fserver%2f.env');
  t('encoded traversal بسته',r.status>=400,r.status);
  /* 3) 413 + پایداری */
  r=await req(port,'POST','/api/ai/task','a'.repeat(100000));
  t('413 بدنه حجیم',r.status===413&&/بزرگ/.test(r.text),r.status+' '+r.text.slice(0,120));
  r=await req(port,'GET','/api/health');
  t('سرور بعد از 413 زنده',r.status===200,r.status);
  /* 4) JSON نامعتبر */
  r=await req(port,'POST','/api/ai/task','{"bad');
  t('JSON نامعتبر→400',r.status===400&&/JSON/.test(r.text),r.text.slice(0,120));
  /* 5) اعتبارسنجی per-task */
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'hack'}));
  t('task ناشناس→400',r.status===400,r.status);
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'roadmap',payload:{}}));
  t('roadmap بدون skillName→400',r.status===400&&/skillName/.test(r.text),r.text.slice(0,120));
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'roadmap',payload:{skillName:'پایتون',level:0}}));
  t('roadmap بدون phases→400',r.status===400&&/phases/.test(r.text),r.text.slice(0,120));
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'roadmap',payload:{skillName:'پایتون',level:0,phases:[{id:9,name:'x'}]}}));
  t('phases id=9→400',r.status===400,r.status);
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'assess',payload:{criteria:Array(9).fill('م'),output:'',checked:Array(9).fill(false)}}));
  t('criteria>8→400',r.status===400,r.status);
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'chat',payload:{question:'س'.repeat(3000)}}));
  t('سؤال>2000→400',r.status===400,r.status);
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'assess',payload:{criteria:['م'],output:'x',checked:[true,true]}}));
  t('checked ناهم‌طول→400',r.status===400&&/checked/.test(r.text),r.text.slice(0,120));
  /* 6) پالایش فیلد ناشناس + نقشه خطای auth + redact (کلید قلابی واقعا به OpenRouter می‌رود → 401) */
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'chat',payload:{question:'سلام',evil:'<script>'},admin:true}));
  t('کلید قلابی→502 نقشه auth',r.status===502&&/کلید API نامعتبر/.test(r.text),r.status+' '+r.text.slice(0,160));
  t('کلید در پاسخ افشا نشده',!r.text.includes('sk-HTTP-FAKE'),r.text.slice(0,160));
  t('فیلد ناشناس پاسخ داده نشده',!r.text.includes('evil'),r.text.slice(0,160));
  /* 7) محدودیت نرخ وزن‌دار (بودجه=4؛ تا اینجا 1 واحد مصرف شده) */
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'chat',payload:{question:'سلام'}}));
  t('chat دوم→502 (2 واحد)',r.status===502,r.status);
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'chat',payload:{question:'سلام'}}));
  t('chat سوم→502 (3 واحد)',r.status===502,r.status);
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'roadmap',payload:{skillName:'پایتون',level:0,phases:[{id:1,name:'الف'}]}}));
  t('roadmap وزن 3→429',r.status===429&&/زیاد/.test(r.text),r.status+' '+r.text.slice(0,120));
  t('Retry-After موجود',!!r.headers.get('retry-after'),r.headers.get('retry-after'));
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'chat',payload:{question:'سلام'}}));
  t('chat چهارم→502 (4 واحد)',r.status===502,r.status);
  r=await req(port,'POST','/api/ai/task',JSON.stringify({task:'chat',payload:{question:'سلام'}}));
  t('chat پنجم→429',r.status===429,r.status);
  /* 8) GET روی task */
  r=await req(port,'GET','/api/ai/task');
  t('GET→405',r.status===405,r.status);
  /* 9) پایداری نهایی */
  r=await req(port,'GET','/api/health');
  t('سرور بعد از همه خطاها زنده',r.status===200,r.status);
}
async function main(){
  console.log('--- بخش ۱: سرور با کلید قلابی (RATE_LIMIT=4) ---');
  await new Promise(resolve=>mockProvider.listen(3180,'127.0.0.1',resolve));
  const p1=spawn('node',['server/server.js'],{cwd:ROOT,env:Object.assign({},process.env,{PORT:'3181',AI_API_KEY:'sk-HTTP-FAKE-123456789',AI_BASE_URL:'http://127.0.0.1:3180/v1',RATE_LIMIT:'4'}),stdio:['ignore','pipe','pipe']});
  let logs1='';
  p1.stdout.on('data',d=>logs1+=d);p1.stderr.on('data',d=>logs1+=d);
  await new Promise(s=>setTimeout(s,600));
  try{await run(3181,{ai:true})}catch(e){fail++;console.log('FAIL crash بخش1',e.message)}
  p1.kill();
  console.log('--- بخش ۲: سرور بدون کلید ---');
  const p2=spawn('node',['server/server.js'],{cwd:ROOT,env:Object.assign({},process.env,{PORT:'3182',AI_API_KEY:''}),stdio:['ignore','pipe','pipe']});
  await new Promise(s=>setTimeout(s,600));
  let r=await req(3182,'GET','/api/health');
  t('health بدون کلید: mode=demo',r.json&&r.json.mode==='demo'&&r.json.ai===false,r.text);
  r=await req(3182,'POST','/api/ai/task',JSON.stringify({task:'chat',payload:{question:'سلام'}}));
  t('task بدون کلید→503',r.status===503&&/تنظیم نشده/.test(r.text),r.status+' '+r.text.slice(0,120));
  p2.kill();
  console.log('--- لاگ سرور (باید بدون کلید و بدون محتوای کاربر باشد) ---');
  console.log(logs1.split('\n').filter(l=>l.trim()).slice(0,14).join('\n'));
  t('لاگ بدون کلید',!logs1.includes('sk-HTTP-FAKE'),'');
  t('لاگ بدون محتوای کاربر',!logs1.includes('سلام'),'');
  await new Promise(resolve=>mockProvider.close(resolve));
  console.log('=== نتیجه: '+pass+' PASS / '+fail+' FAIL ===');
  process.exit(fail?1:0);
}
main().catch(e=>{console.error('CRASH',e);process.exit(2)});
