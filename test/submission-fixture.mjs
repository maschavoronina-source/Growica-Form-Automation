import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

// Adapter contract: submit({job, batch}, {signal}) returns an outcome for one job.
// A future owner-authorized adapter can implement the same contract.
export class TestSubmissionAdapter {
  async submit({job}, {signal}) {
    const scenario = /^(fail|timeout|verify|unknown)(?:[.-]|$)/i.exec(
      job.target.replace(/^https?:\/\//i, '')
    )?.[1].toLowerCase();
    await delay(scenario === 'timeout' ? 60_000 : 35, undefined, {signal});
    switch (scenario) {
      case 'fail':
        if (job.attempts === 1) return {status: 'Failed', error: 'Test confirmed failure. Retry is available.'};
        break;
      case 'verify':
        return {status: 'Verification required', error: 'Test verification requirement.'};
      case 'unknown':
        return {status: 'Unknown', error: 'Test unknown outcome.'};
    }
    const code = createHash('sha256').update(String(job.id)).digest('hex').slice(0, 8).toUpperCase();
    return {status: 'Sent', code: 'CF-' + code};
  }
}
