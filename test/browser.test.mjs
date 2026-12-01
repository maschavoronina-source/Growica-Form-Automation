import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {startServer as startApplication} from '../src/http.mjs';
import {TestSubmissionAdapter} from './submission-fixture.mjs';

const startServer = options => startApplication({...options, adapter: new TestSubmissionAdapter()});

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const executablePath = process.env.CHROME_PATH;
const screenshots = process.env.SCREENSHOT_DIR;

test('desktop and mobile workflows in Chrome', async t => {
  const browser = await chromium.launch({headless:true,executablePath});
  t.after(() => browser.close());
  if (screenshots) mkdirSync(screenshots,{recursive:true});

  for (const [name,viewport] of [['desktop',{width:1280,height:960}],['mobile',{width:390,height:844}]]) {
    await t.test(name, async () => {
      const app = await startServer({port:0,database:':memory:'});
      const page = await browser.newPage({viewport,isMobile:name === 'mobile',hasTouch:name === 'mobile'});
      const errors = [];
      const external = [];
      page.on('pageerror',error => errors.push(error.message));
      page.on('console',message => { if (message.type() === 'error') errors.push(message.text()); });
      page.on('request',request => { if (!request.url().startsWith(app.url + '/')) external.push(request.url()); });
      try {
        const response = await page.goto(app.url);
        assert.equal(response.status(),200);
        assert.equal(await page.getByRole('note').count(),0);
        const type = page.getByLabel('Submission Type');
        const threat = page.getByLabel('Threat Type');
        const left = await type.boundingBox();
        const right = await threat.boundingBox();
        if (name === 'desktop') {
          assert.equal(left.y,right.y);
          assert.ok(right.x > left.x);
        } else {
          assert.equal(left.x,right.x);
          assert.ok(right.y > left.y);
        }
        const start = page.getByRole('button',{name:'Start batch'});
        await page.waitForFunction(() => !document.querySelector('#batch-form [type=submit]').disabled);
        await start.click();
        assert.equal(await page.locator('#results').isVisible(),false);
        await page.getByLabel('Targets').fill('ok.example\n\nfail.example\nunknown.example');
        assert.equal(await page.locator('#target-count').innerText(),'3 targets');
        await threat.selectOption('Phishing');
        await page.getByLabel('Reason').fill('Local browser test');
        await page.getByRole('checkbox').check();
        const input = page.getByLabel('Attachment');
        await input.setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from('fake file')});
        await start.click();
        await page.getByText('Attachment file signature is invalid.').waitFor();
        await input.setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n')});
        await start.click();
        const rows = page.locator('tbody tr');
        await page.getByRole('button',{name:'Retry fail.example'}).waitFor();
        assert.equal(await rows.count(),3);
        assert.match(await rows.filter({hasText:'ok.example'}).innerText(),/CF-[A-F0-9]{8}/);
        assert.match(await rows.filter({hasText:'unknown.example'}).innerText(),/Unknown/);
        assert.equal(await page.getByRole('button',{name:/Retry/}).count(),1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        if (screenshots) await page.screenshot({path:join(screenshots,name+'.png'),fullPage:true});
        await page.getByRole('button',{name:'Retry fail.example'}).click();
        await rows.filter({hasText:'fail.example'}).getByText('Sent',{exact:true}).waitFor();
        await page.reload();
        await rows.filter({hasText:'fail.example'}).getByText('Sent',{exact:true}).waitFor();
        assert.ok(await page.getByLabel('Batch history').isVisible());
        const original = await (await page.request.get(app.url + '/api/batches/1')).json();
        assert.equal(original.attachment_name,'sample.pdf');
        const remove = page.getByRole('button',{name:'Remove attachment'});
        assert.equal(await remove.isVisible(),false);
        await input.setInputFiles({name:'remove-me.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n')});
        await remove.click();
        assert.equal(await input.evaluate(el => el.files.length),0);
        assert.equal(await input.inputValue(),'');
        assert.equal(await remove.isVisible(),false);
        assert.equal(await page.locator('#filename').innerText(),'No file chosen');
        await type.selectOption('IP');
        await page.getByLabel('Targets').fill('2001:db8::1\n<script>alert(1)</script>');
        await page.locator('#target-check').waitFor();
        await threat.selectOption('Other');
        await page.getByLabel('Reason').fill('Validate per-target output');
        await page.getByRole('checkbox').check();
        await start.evaluate(button => {
          button.form.requestSubmit();
          button.form.requestSubmit();
        });
        await rows.filter({hasText:'<script>alert(1)</script>'}).getByText('Invalid',{exact:true}).waitFor();
        const history = await (await page.request.get(app.url + '/api/batches')).json();
        assert.equal(history.length,2);
        const next = await (await page.request.get(app.url + '/api/batches/2')).json();
        assert.equal(next.attachment_name,null);
        assert.deepEqual(await (await page.request.get(app.url + '/api/batches/1')).json(),original);
        assert.equal(await rows.locator('script').count(),0);
        assert.deepEqual(errors,[]);
        assert.deepEqual(external,[]);
      } finally {
        await page.close();
        await app.close();
      }
    });
  }
});
