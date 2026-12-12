const { chromium } = require('@playwright/test');
const fs = require('fs');
function env(key){const raw=fs.readFileSync('.env','utf8');for(const line of raw.split('\n')){if(line.startsWith(key+'=')){let v=line.slice(key.length+1).trim();if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1);return v;}}return '';}
(async()=>{
const browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage({viewport:{width:1440,height:900}});
page.on('response',r=>{if(!r.url().includes('_next/static'))console.log('RESP',r.status(),r.url().slice(0,180));});
page.on('requestfailed',r=>console.log('FAILED',r.url().slice(0,180),r.failure()?.errorText));
page.on('console',m=>console.log('CONSOLE',m.type(),m.text().slice(0,200)));
page.on('pageerror',e=>console.log('PAGEERROR',e.message));
await page.goto('http://localhost:3000/login',{waitUntil:'domcontentloaded'});
await page.getByRole('button',{name:/masuk/i}).waitFor({timeout:60000});
await page.waitForTimeout(2500);
console.log('inputs', await page.locator('input').evaluateAll(els=>els.map(e=>({name:e.name,type:e.type}))));
await page.locator('input[name="email"]').fill(env('SUPER_ADMIN_EMAIL'));
await page.locator('input[name="password"]').fill(env('SUPER_ADMIN_PASSWORD'));
await page.getByRole('button',{name:/masuk/i}).click();
await page.waitForTimeout(40000);
console.log('URL',page.url());
console.log('BODY', (await page.locator('body').innerText()).replace(/\s+/g,' ').slice(0,1200));
await browser.close();
})();
