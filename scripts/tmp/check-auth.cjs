const { chromium } = require('@playwright/test');
(async()=>{
const b=await chromium.launch({channel:'chrome'});
const ctx=await b.newContext({storageState:'scripts/tmp/auth.json',viewport:{width:1440,height:900}});
const p=await ctx.newPage();p.setDefaultNavigationTimeout(240000);
await p.goto('http://localhost:3000/dashboard',{waitUntil:'domcontentloaded'});
await p.waitForTimeout(8000);
console.log('url',p.url());
console.log('body',(await p.locator('body').innerText()).replace(/\s+/g,' ').slice(0,200));
await b.close();
})();
