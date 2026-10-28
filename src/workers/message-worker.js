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
  const stages = [
    ['applyInbox', applyInbox],
    ['processIncoming', processIncoming],
    ['deliverOutbox', deliverOutbox],
  ];
  async function run() {
    if (busy) return;
    busy = true;
    try {
      for (const [stage, execute] of stages) {
        try {
          await execute();
        } catch (error) {
          try {
            await onError(error, stage);
          } catch (_) {
            // An error observer must not stop independent durable queues.
          }
        }
      }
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
