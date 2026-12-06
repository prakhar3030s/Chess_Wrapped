import type { WorkerRequestMessage, WorkerResponseMessage } from '../types/index.js';
import { runForensicsTask, toWorkerError } from './workerHandlers.js';

interface WorkerScope {
  postMessage: (msg: WorkerResponseMessage) => void;
  onmessage: ((ev: MessageEvent<WorkerRequestMessage>) => void) | null;
}

const workerScope = self as unknown as WorkerScope;
const activeControllers = new Map<string, AbortController>();

workerScope.onmessage = (ev: MessageEvent<WorkerRequestMessage>): void => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'CANCEL') {
    const controller = activeControllers.get(msg.requestId);
    if (controller) {
      controller.abort();
      activeControllers.delete(msg.requestId);
    }
    return;
  }

  const existing = activeControllers.get(msg.requestId);
  if (existing) {
    existing.abort();
  }

  const controller = new AbortController();
  activeControllers.set(msg.requestId, controller);

  void runForensicsTask(
    msg,
    (progress) => {
      if (!controller.signal.aborted) {
        workerScope.postMessage({
          type: 'PROGRESS',
          requestId: msg.requestId,
          progress,
        });
      }
    },
    controller.signal,
  )
    .then((result) => {
      workerScope.postMessage({
        type: 'RESULT',
        requestId: msg.requestId,
        result,
      });
    })
    .catch((err: unknown) => {
      workerScope.postMessage({
        type: 'ERROR',
        requestId: msg.requestId,
        error: toWorkerError(err),
      });
    })
    .finally(() => {
      activeControllers.delete(msg.requestId);
    });
};
