const outcomes = new Set(['Sent', 'Failed', 'Verification required', 'Unknown']);

export function createQueue(store, adapter, timeout = 400) {
  let active;
  let stopped = false;
  async function drain() {
    while (!stopped) {
      const work = store.claim();
      if (!work) break;
      const controller = new AbortController();
      let timer;
      const deadline = new Promise(resolve => {
        timer = setTimeout(() => {
          resolve({status: 'Unknown', error: 'Adapter timed out. Outcome is unknown.'});
          controller.abort();
        }, timeout);
      });
      let result;
      try {
        result = await Promise.race([deadline, adapter.submit(work, {signal: controller.signal})]);
        if (!outcomes.has(result?.status)) throw new Error('Invalid adapter outcome');
      } catch {
        result = {status: 'Unknown', error: 'Adapter ended without a confirmed outcome.'};
      } finally {
        clearTimeout(timer);
      }
      store.finish(work.job, result);
    }
  }
  return {
    kick() {
      if (!stopped && !active) {
        active = Promise.resolve().then(drain).catch(() => {
          console.error('The job queue stopped after a storage error.');
        }).finally(() => { active = undefined; });
      }
    },
    async stop() {
      stopped = true;
      await active;
    }
  };
}
