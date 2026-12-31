import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { startEntryPreview } from '../server/test/fixtures/entry-preview.mjs';
const output=resolve(process.env.MCR_ENTRY_EVIDENCE_DIR??'.cache/mcr-entry-browser');mkdirSync(output,{recursive:true,mode:0o700});
const require=createRequire(process.env.MCR_PLAYWRIGHT_PACKAGE??resolve('frontend/node_modules/@playwright/test/package.json'));
const {chromium}=require('@playwright/test');
let fixture,browser,lastPage;const checks=[],captures=[],errors=[],matrix=[];
const check=(name,value)=>{checks.push({name,ok:Boolean(value)});assert.ok(value,name);};
try{
 fixture=await startEntryPreview(Number(process.env.MCR_ENTRY_TEST_PORT??0));
 browser=await chromium.launch({headless:true});
 for(const width of[390,900,1024,1440,3840])for(const theme of['light','dark']){
  const context=await browser.newContext({viewport:{width,height:1000},locale:"de-DE",colorScheme:theme});
  const page=await context.newPage();lastPage=page;const requests=[],pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  page.on('request',request=>requests.push(new URL(request.url()).pathname));
  await page.route('**/*',route=>new URL(route.request().url()).origin===fixture.base?route.continue():route.abort());
  await page.goto(fixture.base+'/#focus');
  await page.locator('#entry-signals .query-record').first().waitFor();
  check(`default-overview-${width}-${theme}`,await page.locator('#view-focus').isVisible());
  check(`compact-source-health-${width}-${theme}`,!(await page.locator('#source-details').evaluate(n=>n.open))&&(await page.locator('#source-summary').innerText()).includes('6 current'));
  check(`sprint-release-${width}-${theme}`,(await page.locator('#entry-sprint').innerText()).includes('v1.1.0')&&(await page.locator('#entry-release').innerText()).includes('v1.1.0'));
  check(`no-full-snapshot-or-qa-on-entry-${width}-${theme}`,!requests.some(path=>path==='/api/snapshot'||path.startsWith('/api/qa-accounts')));
  const layout=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth+1,rows:document.querySelectorAll('#entry-signals .query-record').length,nav:[...document.querySelectorAll('button[data-view]')].map(n=>({label:n.textContent.trim(),icon:!!n.querySelector('[aria-hidden]')?.textContent.trim()})),mark:((node)=>{const s=getComputedStyle(node);return{font:s.fontSize,weight:s.fontWeight,spacing:s.letterSpacing,text:node.textContent.replace(/\s/g,'')}})(document.querySelector('.brand-mark'))}));
  check(`bounded-layout-${width}-${theme}`,!layout.overflow&&layout.rows<=20&&layout.nav.length===13&&layout.nav.every(n=>n.icon));
  check(`brand-${width}-${theme}`,layout.mark.text==='mcr.'&&layout.mark.font===`${width<=650?30:width<=900?38:43}px`&&layout.mark.weight==='750'&&layout.mark.spacing==='-4px');
  if(width===390||width===1440){const file=`overview-${width}-${theme}.png`;await page.locator('#page-title').click();await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:resolve(output,file),fullPage:true});captures.push(file);}
  const region=page.locator('#entry-signals');
  const items = region.getByRole('combobox', {name:'Items per page'});
  assert.deepEqual(await items.locator('option').allTextContents(), ['10','20','40','60','80','100']);
  assert.equal(await items.inputValue(), '20');
  await items.selectOption('100');
  await region.locator('.query-record').nth(99).waitFor();
  const records = region.locator('.query-records');
  check(`full-document-list-${width}-${theme}`,await records.evaluate(node=>node.scrollHeight<=node.clientHeight+1 && getComputedStyle(node).overflowY==='visible'));
  const last = region.locator('.query-record').nth(99);
  await last.scrollIntoViewIfNeeded();
  check(`last-row-in-document-${width}-${theme}`,await last.evaluate(node=>node.getBoundingClientRect().top<innerHeight && window.scrollY>0));
  const jump=region.getByRole('spinbutton',{name:'Go to page'});
  await jump.fill('9999');await jump.press('Enter');
  check(`english-page-range-${width}-${theme}`,await region.getByText(/^Enter a page from 1 to /).isVisible());
  if(width===390||width===1440) {
    await jump.fill('1');await jump.press('Enter');
    await region.locator('nav').scrollIntoViewIfNeeded();
    const file=`paginator-${width}-${theme}.png`;
    await page.screenshot({path:resolve(output,file)});captures.push(file);
  }
  await items.selectOption('20');
  await region.locator('.query-status').filter({hasText:'20 shown'}).waitFor();
  await region.getByLabel('Category',{exact:true}).selectOption('issue');
  await region.getByLabel('Search signals',{exact:true}).fill('opened');
  await region.getByRole('button',{name:'Next page',exact:true}).click();
  await region.locator('[aria-valuetext="Page 2 of 4"]').waitFor();
  const before=await region.locator('.query-record-title').evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
  check(`nonempty-actual-page-${width}-${theme}`,before.length===20);
  await page.locator('#source-summary').focus();await page.keyboard.press('Enter');
  check(`keyboard-source-disclosure-${width}-${theme}`,await page.locator('#source-details').evaluate(n=>n.open));
  await fixture.publish();await page.getByRole('button',{name:'Refresh',exact:true}).click();
  check(`source-disclosure-survives-refresh-${width}-${theme}`,await page.locator('#source-details').evaluate(n=>n.open));
  await page.locator('#source-summary').focus();await page.keyboard.press('Enter');
  await region.getByRole('button',{name:'Update list',exact:true}).waitFor();
  const after=await region.locator('.query-record-title').evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
  check(`pending-keeps-page-query-rows-${width}-${theme}`,JSON.stringify(before)===JSON.stringify(after)&&(await region.getByLabel('Search signals').inputValue())==='opened');
  await region.getByRole('button',{name:'Update list',exact:true}).click();
  check(`explicit-insertion-${width}-${theme}`,await region.locator('[aria-valuetext="Page 2 of 4"]').isVisible());
  await page.locator('#entry-work-details').evaluate(node=>node.open=true);
  const work=page.locator('#entry-pulls');await work.locator('.query-record-title').first().waitFor();
  await work.locator('.query-record-title').first().click();await page.locator('#detail-dialog[open]').waitFor();
  await page.locator('#detail-body').getByText(/Current collected revision/).waitFor();
  check(`selected-pr-detail-${width}-${theme}`,requests.some(path=>path.startsWith('/api/details/pulls/'))&&(await page.locator('#detail-body').innerText()).includes('Current collected revision'));
  await page.locator('#close-cockpit-dialog').click();
  check(`dialog-return-query-${width}-${theme}`,(await region.getByLabel('Search signals').inputValue())==='opened');
  for(const name of['dashboard','releases','activity','evidence','backlog','machine','services','tokens','workbench','tasks','learning','guardrails','focus']){
   await page.locator(`button[data-view="${name}"]`).click();
   const target=['workbench','tasks','learning','guardrails'].includes(name)?`#page-${name}`:`#view-${name}`;
   await page.locator(target).waitFor({state:'visible'});
   if(name==='guardrails'){await page.locator('#guardrails-decisions .query-record').first().waitFor();const decision=page.locator('#guardrails-decisions .query-record').filter({has:page.getByText('Preview decision 1',{exact:true})});await decision.locator('summary').click();await decision.locator('.query-detail-fields').waitFor();check(`decision-provenance-${width}-${theme}`,(await decision.innerText()).includes('product-owner')&&(await decision.innerText()).includes('comment 901'));if(width===1440){const file=`guardrails-${width}-${theme}.png`;await page.locator('#page-title').click();await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:resolve(output,file),fullPage:true});captures.push(file);}}
  }
  check(`query-page-survives-routes-${width}-${theme}`,(await region.getByLabel('Search signals').inputValue())==='opened'&&(await region.locator('[aria-valuetext="Page 2 of 4"]').isVisible()));
  await fixture.setIssuePaginationIncomplete(true);await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.locator('#source-summary').filter({hasText:'partial'}).waitFor();
  check(`partial-keeps-verified-sprint-${width}-${theme}`,(await page.locator('#entry-sprint').innerText()).includes('v1.1.0')&&(await page.locator('#entry-release').innerText()).includes('v1.1.0'));
  check(`partial-health-visible-when-closed-${width}-${theme}`,(await page.locator('#source-summary').innerText()).includes('partial'));
  await fixture.setIssuePaginationIncomplete(false);
  check(`all-routes-no-runtime-error-${width}-${theme}`,pageErrors.length===0);
  check(`no-reveal-${width}-${theme}`,!requests.some(path=>path.endsWith('/reveal')));
  matrix.push({width,theme,layout,requests:requests.length,page_errors:pageErrors});
  errors.push(...pageErrors);await context.close();
 }
}catch(error){errors.push(String(error.message));if(lastPage&&!lastPage.isClosed()){try{writeFileSync(resolve(output,'failure-state.json'),JSON.stringify(await lastPage.evaluate(()=>({loadError:document.querySelector('#load-error')?.textContent,detail:document.querySelector('#detail-body')?.textContent,route:location.hash})),null,2));await lastPage.locator('#page-title').click();await lastPage.evaluate(()=>window.scrollTo(0,0));await lastPage.screenshot({path:resolve(output,'failure.png'),fullPage:true});}catch{}}process.exitCode=1;}
finally{await browser?.close();await fixture?.close();const report={at:new Date().toISOString(),synthetic:true,passed:checks.filter(c=>c.ok).length,failed:checks.filter(c=>!c.ok).length,success:!process.exitCode,checks,captures,errors,matrix};writeFileSync(resolve(output,'evidence.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({success:report.success,passed:report.passed,failed:report.failed,errors:report.errors,captures:report.captures}));}
