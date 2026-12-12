const { chromium } = require('@playwright/test');
const fs=require('fs');
function env(k){const raw=fs.readFileSync('.env','utf8');for(const l of raw.split('\n')){if(l.startsWith(k+'=')){let v=l.slice(k.length+1).trim();if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1);return v;}}return '';}
(async()=>{
const b=await chromium.launch({channel:'chrome'});const p=await b.newPage({viewport:{width:1440,height:900}});
p.setDefaultNavigationTimeout(180000);p.setDefaultTimeout(60000);
await p.addInitScript(()=>{const o=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(typeof k==='string'&&k.startsWith('hafta:product-tour:'))return JSON.stringify({status:'skipped',updatedAt:new Date().toISOString()});return o.call(this,k);};});
await p.goto('http://localhost:3000/login',{waitUntil:'domcontentloaded'});
await p.getByRole('button',{name:/masuk/i}).waitFor();
await p.waitForTimeout(2000);
await p.locator('input[name="email"]').fill(env('SUPER_ADMIN_EMAIL'));
await p.locator('input[name="password"]').fill(env('SUPER_ADMIN_PASSWORD'));
const signIn = p.waitForResponse((r) => r.url().includes('/api/auth/sign-in/email') && r.status() === 200, { timeout: 180000 });
await p.waitForFunction(() => { const b=[...document.querySelectorAll('button[type=submit]')].at(-1); return b && !b.disabled; }, { timeout: 120000 });
await p.getByRole('button',{name:/masuk/i}).click();
await signIn;
await p.goto('http://localhost:3000/dashboard', { waitUntil: 'domcontentloaded', timeout: 180000 });
await p.getByRole('heading',{name:/Halo,/}).waitFor({timeout:120000});
const aside=p.locator('aside').first();
console.log('aside links', await aside.locator('a').evaluateAll(els=>els.map(e=>({text:e.textContent.trim(),href:e.getAttribute('href'),role:e.getAttribute('role'),aria:e.getAttribute('aria-label'),outer:e.outerHTML.slice(0,180)}))));
console.log('aside buttons', await aside.locator('button').evaluateAll(els=>els.map(e=>({text:e.textContent.trim(),aria:e.getAttribute('aria-label')}))));
await p.getByRole('button',{name:'Ciutkan sidebar'}).click();
await p.waitForTimeout(500);
console.log('collapsed links', await aside.locator('a').evaluateAll(els=>els.map(e=>({text:e.textContent.trim(),aria:e.getAttribute('aria-label')}))));
await b.close();
})();
