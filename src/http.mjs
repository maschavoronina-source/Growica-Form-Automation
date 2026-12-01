import {createServer} from 'node:http';
import {readFileSync, mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateBatch, InputError} from './validation.mjs';
import {openStore} from './store.mjs';
import {createQueue} from './queue.mjs';

const host = '127.0.0.1';
const maxBody = 4_000_000;
const defaultDatabase = fileURLToPath(new URL('../data/growica.sqlite', import.meta.url));
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/ui.mjs', ['ui.mjs', 'text/javascript']],
  ['/rules.mjs', ['rules.mjs', 'text/javascript']]
]);
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer'
};

function json(res, status, data) {
  res.writeHead(status, {...headers, 'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > maxBody) {
      req.resume();
      reject(Object.assign(new Error('Request is too large.'), {status: 413}));
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      if (size > maxBody) return;
      size += chunk.length;
      if (size <= maxBody) chunks.push(chunk);
      else {
        chunks.length = 0;
        reject(Object.assign(new Error('Request is too large.'), {status: 413}));
      }
    });
    req.on('error', reject);
    req.on('end', () => {
      if (size > maxBody) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new InputError('Invalid JSON request.'));
      }
    });
  });
}

export async function startServer({port = 4176, database = defaultDatabase, adapter = null} = {}) {
  if (port === 4175) throw new Error('Choose another PORT.');
  let handle;
  const server = createServer((req, res) => handle(req, res));
  server.requestTimeout = 15_000;
  // Binding is the availability check and reserves the port without a race.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({host, port, exclusive: true}, () => {
      server.off('error', reject);
      resolve();
    });
  }).catch(error => {
    if (error.code === 'EADDRINUSE') throw new Error('Port ' + port + ' is already in use on ' + host + '. Set PORT to a free port.');
    throw error;
  });
  const authority = host + ':' + server.address().port;
  const url = 'http://' + authority;
  let store;
  try {
    if (database !== ':memory:') mkdirSync(dirname(database), {recursive: true});
    store = openStore(database);
    if (adapter) store.recover();
  } catch (error) {
    server.close();
    store?.close();
    throw error;
  }
  const queue = adapter ? createQueue(store, adapter) : null;

  handle = async (req, res) => {
    try {
      if (req.headers.host !== authority) return json(res, 403, {error: 'Unexpected host.'});
      if (req.method !== 'GET' && req.method !== 'POST') {
        return json(res, 405, {error: 'Method not allowed.'});
      }
      let target;
      try {
        target = new URL(req.url, url);
      } catch {
        return json(res, 400, {error: 'Invalid request URL.'});
      }
      if (target.origin !== url) return json(res, 403, {error: 'Unexpected request URL origin.'});
      const path = target.pathname;
      if (req.method === 'POST') {
        if (req.headers.origin !== url) return json(res, 403, {error: 'Expected the local application origin.'});
        if (path === '/api/batches') {
          if (!queue) return json(res, 503, {error: 'Batch submission is unavailable.'});
          if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
            return json(res, 415, {error: 'Expected application/json.'});
          }
          const id = store.create(validateBatch(await readJson(req)));
          queue.kick();
          return json(res, 201, store.batch(id));
        }
        const retry = /^\/api\/jobs\/(\d+)\/retry$/.exec(path);
        if (retry) {
          if (!queue) return json(res, 503, {error: 'Batch submission is unavailable.'});
          const job = store.retry(Number(retry[1]));
          if (!job) return json(res, 409, {error: 'Only jobs with a confirmed failure can be retried.'});
          queue.kick();
          return json(res, 202, store.batch(job.batch_id));
        }
      } else {
        if (path === '/api/status') return json(res, 200, {submissionAvailable: Boolean(queue)});
        if (path === '/api/batches') return json(res, 200, store.history());
        const batch = /^\/api\/batches\/(\d+)$/.exec(path);
        if (batch) {
          const result = store.batch(Number(batch[1]));
          return result ? json(res, 200, result) : json(res, 404, {error: 'Batch not found.'});
        }
        if (path === '/favicon.ico') {
          res.writeHead(204, headers);
          return res.end();
        }
        const asset = assets.get(path);
        if (asset) {
          const [name, mime] = asset;
          const body = readFileSync(new URL('../public/' + name, import.meta.url));
          res.writeHead(200, {...headers, 'Content-Type': mime + '; charset=utf-8'});
          return res.end(body);
        }
      }
      return json(res, 404, {error: 'Not found.'});
    } catch (error) {
      if (!res.destroyed && !res.headersSent) {
        const status = error instanceof InputError ? 400 : error.status ?? 500;
        json(res, status, {error: status === 500 ? 'The local server could not complete the request.' : error.message});
      }
    }
  };
  queue?.kick();
  let closing;
  return {
    url,
    close() {
      closing ??= (async () => {
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        await queue?.stop();
        store.close();
      })();
      return closing;
    }
  };
}
