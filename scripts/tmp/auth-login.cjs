const { chromium } = require('@playwright/test');
const fs = require('fs');
function env(k){const raw=fs.readFileSync('.env','utf8');for(const l of raw.split('\n')){if(l.startsWith(k+'=')){let v=l.slice(k.length+1).trim();if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1);return v;}}return '';}
(async()=>{
const b=await chromium.launch({channel:'chrome'});
const ctx=await b.newContext({viewport:{width:1440,height:900}});
const p=await ctx.newPage(); p.setDefaultNavigationTimeout(240000);
await p.goto('http://localhost:3000/login',{waitUntil:'domcontentloaded'});
await p.waitForTimeout(2500);
const token = await p.evaluate(()=>new Promise((resolve)=>{
  const s=document.createElement('script'); s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  s.onload=()=>{ const d=document.createElement('div'); document.body.appendChild(d);
    try{ window.turnstile.render(d,{sitekey:'1x00000000000000000000AA',action:'login',appearance:'always',callback:t=>resolve(t),'error-callback':e=>resolve('ERR:'+e)}); }catch(e){resolve('THROW:'+e.message);} };
  s.onerror=()=>resolve('SCRIPT_ERROR'); document.head.appendChild(s); setTimeout(()=>resolve('TIMEOUT'),25000);
}));
const res = await p.evaluate(async ({email,password,token})=>{
  const r=await fetch('/api/auth/sign-in/email',{method:'POST',headers:{'content-type':'application/json','x-turnstile-token':token},body:JSON.stringify({email,password,rememberMe:true})});
  return {status:r.status, body:(await r.text()).slice(0,120)};
},{email:env('SUPER_ADMIN_EMAIL'),password:env('SUPER_ADMIN_PASSWORD'),token});
console.log('signin',JSON.stringify(res));
await p.goto('http://localhost:3000/dashboard',{waitUntil:'domcontentloaded'});
await p.getByRole('heading',{name:/Halo,/}).waitFor({timeout:180000});
await ctx.storageState({path:'scripts/tmp/auth.json'});
console.log('AUTH_SAVED');
await b.close();
})();
