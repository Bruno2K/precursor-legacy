'use strict';
/** A process-local mutex complements database locks used by the message services. */
function createMessageWorker({
  applyInbox,
  processIncoming,
  deliverOutbox,
  onError,
  intervalMs = 1000,
}) {
  let busy = false,
    timer;
  async function run() {
    if (busy) return;
    busy = true;
    try {
      await applyInbox();
      await processIncoming();
      await deliverOutbox();
    } catch (error) {
      onError(error);
    } finally {
      busy = false;
    }
  }
  return {
    run,
    start() {
      if (!timer) timer = setInterval(run, intervalMs);
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      while (busy) await new Promise((resolve) => setTimeout(resolve, 10));
    },
  };
}
module.exports = { createMessageWorker };
