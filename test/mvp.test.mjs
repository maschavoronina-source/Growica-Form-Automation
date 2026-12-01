import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';
import {startServer as startApplication} from '../src/http.mjs';
import {TestSubmissionAdapter} from './submission-fixture.mjs';

const startServer = options => startApplication({...options, adapter: new TestSubmissionAdapter()});
import {validateBatch, InputError} from '../src/validation.mjs';
import {openStore} from '../src/store.mjs';
import {DatabaseSync} from 'node:sqlite';

const sample = {type:'Domain', targets:'example.com', threat:'Spam', reason:'Test', terms:true};
const validated = (type, targets) => validateBatch({...sample, type, targets}).jobs.map(job => !job.error);
const file = (name, bytes) => ({name, data:Buffer.from(bytes).toString('base64')});

test('stock app blocks writes and old batches never enter the integration queue', async t => {
  const folder = await mkdtemp(join(tmpdir(),'growica-legacy-'));
  const database = join(folder,'test.sqlite');
  let app;
  t.after(async () => {
    await app?.close();
    await rm(folder,{recursive:true,force:true});
  });
  const fixture = openStore(database);
  const id = fixture.create(validateBatch(sample));
  fixture.close();
  const oldSchema = new DatabaseSync(database);
  oldSchema.exec('ALTER TABLE batches DROP COLUMN source');
  oldSchema.close();
  app = await startApplication({port:0,database});
  assert.deepEqual(await (await fetch(app.url + '/api/status')).json(),{submissionAvailable:false});
  assert.equal((await post(app,'/api/batches',sample)).status,503);
  assert.equal((await post(app,'/api/jobs/1/retry')).status,503);
  const before = await (await fetch(app.url + '/api/batches/' + id)).json();
  assert.equal(before.source,'archived');
  await app.close();
  app = await startServer({port:0,database});
  assert.deepEqual(await (await fetch(app.url + '/api/batches/' + id)).json(),before);
  assert.equal((await post(app,'/api/jobs/1/retry')).status,409);
});

test('Domain, IPv4, IPv6 and absolute HTTP(S) URL', () => {
  assert.deepEqual(validated('Domain','example.com\nbücher.de\n-bad.com\n1.2.3.4\nlocalhost'), [true,true,false,false,false]);
  assert.deepEqual(validated('IP','192.0.2.1\n2001:db8::1\n::ffff:192.0.2.1\n256.0.0.1\n01.2.3.4\n::g'), [true,true,true,false,false,false]);
  assert.deepEqual(validated('URL','https://example.com/a\nhttp://[::1]:80\nftp://example.com\n/path\nhttps:///bad'), [true,true,false,false,false]);
});

test('mandatory fields, blank lines and invalid targets', () => {
  for (const patch of [{type:'Raw source'},{threat:''},{reason:'  '},{reason:'a'.repeat(2001)},{terms:'true'},{targets:' \n '}]) {
    assert.throws(() => validateBatch({...sample,...patch}), InputError);
  }
  assert.deepEqual(validated('Domain','\n example.com \r\n \n invalid \r\n'), [true,false]);
});

test('target validation distinguishes format from length', () => {
  for (const [type, invalid, long] of [
    ['Domain','-example.com','a'.repeat(254)],
    ['IP','999.0.0.1','a'.repeat(65)],
    ['URL','ftp://example.com','https://example.com/' + 'a'.repeat(2000)]
  ]) {
    const jobs = validateBatch({...sample,type,targets:invalid + '\n' + long}).jobs;
    assert.match(jobs[0].error,/format/i);
    assert.match(jobs[1].error,/exceeds.*limit/i);
  }
  assert.throws(() => validateBatch({...sample,reason:'x'.repeat(2001)}), /Reason exceeds/);
});

test('attachment checks extension, bytes, encoding and signature', () => {
  for (const attachment of [
    file('x.jpg',[255,216,255]), file('x.jpeg',[255,216,255]), file('x.pdf','%PDF-'),
    file('x.png',[137,80,78,71,13,10,26,10])
  ]) assert.ok(validateBatch({...sample,attachment}).attachment);
  assert.equal(validateBatch(sample).attachment, null);
  const boundary = Buffer.alloc(2_000_001);
  boundary.write('%PDF-');
  assert.equal(validateBatch({...sample,attachment:file('x.pdf',boundary.subarray(0,-1))}).attachment.data.length, 2_000_000);
  for (const attachment of [
    file('x.pdf',boundary), file('x.exe','%PDF-'), file('x.png','%PDF-'),
    file('../x.pdf','%PDF-'), {name:'x.pdf',data:'JVBERi0=='}
  ]) assert.throws(() => validateBatch({...sample,attachment}), InputError);
});

async function post(app, path, body, origin = app.url) {
  return fetch(app.url + path, {method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)});
}

async function settled(app, id) {
  for (let attempt = 0; attempt < 70; attempt++) {
    const batch = await (await fetch(app.url + '/api/batches/' + id)).json();
    if (batch.jobs.every(job => !['Pending','Processing'].includes(job.status))) return batch;
    await wait(25);
  }
  assert.fail('Batch did not settle');
}

test('three independent jobs, confirmed failure retry, unknown and restart persistence', async t => {
  const folder = await mkdtemp(join(tmpdir(),'growica-test-'));
  const database = join(folder,'test.sqlite');
  let app;
  t.after(async () => {
    await app?.close();
    await rm(folder,{recursive:true,force:true});
  });
  app = await startServer({port:0,database});
  const response = await post(app,'/api/batches',{...sample, targets:'ok.example\nfail.example\nunknown.example'});
  assert.equal(response.status,201);
  const {id} = await response.json();
  let batch = await settled(app,id);
  const [ok, fail, unknown] = batch.jobs;
  assert.equal(new Set(batch.jobs.map(job => job.id)).size,3);
  assert.equal(ok.status,'Sent');
  assert.match(ok.code,/^CF-[A-F0-9]{8}$/);
  assert.equal(fail.status,'Failed');
  assert.match(fail.error,/confirmed failure/);
  assert.equal(unknown.status,'Unknown');
  const retry = job => post(app,'/api/jobs/' + job.id + '/retry');
  assert.equal((await retry(ok)).status,409);
  assert.equal((await retry(unknown)).status,409);
  const retries = await Promise.all([retry(fail), retry(fail)]);
  assert.deepEqual(retries.map(r => r.status).sort(),[202,409]);
  batch = await settled(app,id);
  assert.equal(batch.jobs[1].attempts,2);
  assert.equal(batch.jobs[1].status,'Sent');
  await app.close();
  app = await startServer({port:0,database});
  assert.deepEqual(await settled(app,id),batch);
  const history = await (await fetch(app.url + '/api/batches')).json();
  assert.equal(history[0].total,3);
});

test('timeout, verification and invalid rows each retain their own outcome', async t => {
  const app = await startServer({port:0,database:':memory:'});
  t.after(() => app.close());
  const res = await post(app,'/api/batches',{...sample,targets:'timeout.example\nverify.example\ninvalid'});
  const {id} = await res.json();
  const {jobs} = await settled(app,id);
  assert.deepEqual(jobs.map(job => [job.status,job.attempts]),[['Unknown',1],['Verification required',1],['Invalid',0]]);
  assert.match(jobs[0].error,/timed out/);
});

test('interrupted processing becomes Unknown while pending jobs can continue', async t => {
  const folder = await mkdtemp(join(tmpdir(),'growica-restart-'));
  const database = join(folder,'test.sqlite');
  const store = openStore(database);
  const id = store.create(validateBatch({...sample,targets:'first.example\nsecond.example'}));
  store.claim();
  store.close();
  const app = await startServer({port:0,database});
  t.after(async () => {
    await app.close();
    await rm(folder,{recursive:true,force:true});
  });
  const {jobs} = await settled(app,id);
  assert.deepEqual(jobs.map(job => [job.status,job.attempts]),[['Unknown',1],['Sent',1]]);
});

test('mutation origin and request size enforced', async t => {
  const app = await startServer({port:0,database:':memory:'});
  t.after(() => app.close());
  assert.equal((await post(app,'/api/batches',sample,'https://example.invalid')).status,403);
  assert.equal((await fetch(app.url + '/api/batches',{method:'POST'})).status,403);
  assert.equal((await post(app,'/api/batches',{...sample,targets:'a'.repeat(4_000_001)})).status,413);
});

test('occupied port gives actionable error and leaves owner running', async t => {
  const app = await startServer({port:0,database:':memory:'});
  t.after(() => app.close());
  const port = Number(new URL(app.url).port);
  await assert.rejects(startServer({port,database:':memory:'}), new RegExp('Port ' + port + ' is already in use'));
  assert.equal((await fetch(app.url)).status,200);
});

test('the reserved port is rejected before binding', async () => {
  await assert.rejects(startServer({port:4175,database:':memory:'}),);
});

test('routes local absolute request targets and cache-busting queries', async t => {
  const app = await startServer({port:0,database:':memory:'});
  t.after(() => app.close());
  function get(path) {
    return new Promise((resolve, reject) => {
      request(app.url, {path}, res => {
        res.resume();
        res.once('end', () => resolve([res.statusCode, res.headers['content-type']]));
        res.once('error', reject);
      }).once('error', reject).end();
    });
  }
  assert.deepEqual(await get('/?v=1'), [200,'text/html; charset=utf-8']);
  assert.deepEqual(await get(app.url + '/'), [200,'text/html; charset=utf-8']);
  assert.deepEqual(await get('/style.css?v=1'), [200,'text/css; charset=utf-8']);
  assert.deepEqual(await get(app.url + '/ui.mjs?v=1'), [200,'text/javascript; charset=utf-8']);
  assert.equal((await get('/missing?v=1'))[0],404);
  assert.equal((await get('http://example.invalid/'))[0],403);
});
