import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {startServer} from './src/http.mjs';
import {createSubmissionAdapter} from './src/adapter.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const raw = process.env.PORT ?? '4176';
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 65535) {
      throw new Error('PORT must be an integer from 1 to 65535.');
    }
    const app = await startServer({port: Number(raw), adapter: await createSubmissionAdapter()});
    console.log('Growica is running at ' + app.url);
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => app.close().catch(() => { process.exitCode = 1; }));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
