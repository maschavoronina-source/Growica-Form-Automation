import {Buffer} from 'node:buffer';

const submissionUrl = 'https://linkreclamatiogrwc.uk/';

export function createSubmissionAdapter() {
  if (process.env.SUBMISSION_API_ENABLED !== '1') return null;

  const endpoint = URL.canParse(submissionUrl) ? new URL(submissionUrl) : null;
  const token = process.env.SUBMISSION_API_TOKEN?.trim();

  if (!endpoint || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('Set a valid HTTPS submission endpoint in src/adapter.mjs.');
  }
  if (!token) {
    throw new Error('Set SUBMISSION_API_TOKEN to the token issued by the submission API.');
  }

  return {
    async submit({job, batch}, {signal} = {}) {
      const body = JSON.stringify({
        type: batch.type,
        target: job.target,
        threat: batch.threat,
        reason: batch.reason,
        attachment: batch.attachment == null ? null : {
          filename: batch.attachment_name,
          bytes: Buffer.from(batch.attachment).toString('base64')
        }
      });

      let response;
      let result;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            accept: 'application/json'
          },
          body,
          redirect: 'error',
          signal
        });
        result = await response.json();
      } catch {
        // The server may have saved the report before the connection failed.
      }

      if (response?.ok && result?.accepted === true && result.confirmationId) {
        return {status: 'Sent', code: String(result.confirmationId)};
      }
      if (result?.accepted === false && result.retryable === true) {
        return {
          status: 'Failed',
          error: 'The service declined the report. Retry is available.'
        };
      }
      return {
        status: 'Unknown',
        error: 'The service did not confirm acceptance. Check its records before retrying.'
      };
    }
  };
}