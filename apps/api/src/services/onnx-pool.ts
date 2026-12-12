import { Worker } from 'node:worker_threads';
import { env } from '../config/env.ts';
import { logger } from '../config/logger.ts';

export interface NliScores {
  entailment: number;
  contradiction: number;
  neutral: number;
}

type TaskPayload =
  | { task: 'embed'; texts: string[] }
  | { task: 'rerank'; query: string; passages: string[] }
  | { task: 'nli'; pairs: Array<{ premise: string; hypothesis: string }> };

interface QueuedTask {
  id: number;
  payload: TaskPayload;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  currentTask: QueuedTask | null;
}

let nextTaskId = 1;
const slots: WorkerSlot[] = [];
const queue: QueuedTask[] = [];
let shuttingDown = false;

function resolveWorkerUrl(): { url: URL; execArgv?: string[] } {
  const currentUrl = import.meta.url;
  if (currentUrl.endsWith('.ts')) {
    return {
      url: new URL('./onnx-worker.ts', currentUrl),
      execArgv: ['--import', 'tsx/esm'],
    };
  }
  return {
    url: new URL('./onnx-worker.js', currentUrl),
  };
}

function createSlot(): WorkerSlot {
  const { url, execArgv } = resolveWorkerUrl();
  const worker = new Worker(url, {
    ...(execArgv ? { execArgv } : {}),
    env: {
      ...process.env,
      ORT_NUM_THREADS: String(env.ONNX_INTRA_OP_THREADS),
      OMP_NUM_THREADS: String(env.ONNX_INTRA_OP_THREADS),
      OMP_WAIT_POLICY: 'PASSIVE',
    },
    workerData: {
      embeddingModel: env.EMBEDDING_MODEL,
      rerankerModel: env.RERANKER_MODEL,
      nliModel: env.NLI_MODEL_ID,
      intraOpThreads: env.ONNX_INTRA_OP_THREADS,
      cacheDir: env.HF_CACHE_DIR,
    },
  });

  const slot: WorkerSlot = {
    worker,
    busy: false,
    currentTask: null,
  };

  worker.on(
    'message',
    (msg: { id: number; ok: boolean; result?: unknown; error?: string }) => {
      const task = slot.currentTask;
      slot.currentTask = null;
      slot.busy = false;

      if (task) {
        if (msg.ok) {
          task.resolve(msg.result);
        } else {
          task.reject(new Error(msg.error ?? 'ONNX worker inference failed'));
        }
      }

      dispatchNext();
    }
  );

  worker.on('error', (err) => {
    logger.error({ err }, 'ONNX worker thread error');
    const task = slot.currentTask;
    slot.currentTask = null;
    slot.busy = false;
    task?.reject(err instanceof Error ? err : new Error(String(err)));

    const idx = slots.indexOf(slot);
    if (idx !== -1) slots.splice(idx, 1);
    dispatchNext();
  });

  return slot;
}

function dispatchNext(): void {
  if (shuttingDown || queue.length === 0) return;

  let freeSlot = slots.find((s) => !s.busy);
  if (!freeSlot && slots.length < env.ONNX_POOL_SIZE) {
    freeSlot = createSlot();
    slots.push(freeSlot);
  }
  if (!freeSlot) return;

  const nextTask = queue.shift();
  if (!nextTask) return;

  freeSlot.busy = true;
  freeSlot.currentTask = nextTask;
  freeSlot.worker.postMessage({ id: nextTask.id, ...nextTask.payload });
}

function enqueueTask<T>(payload: TaskPayload): Promise<T> {
  if (shuttingDown) {
    return Promise.reject(new Error('ONNX worker pool is shutting down'));
  }
  return new Promise<T>((resolve, reject) => {
    queue.push({
      id: nextTaskId++,
      payload,
      resolve: resolve as (value: unknown) => void,
      reject,
    });
    dispatchNext();
  });
}

export function runEmbed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return Promise.resolve([]);
  return enqueueTask<number[][]>({ task: 'embed', texts });
}

export function runRerank(query: string, passages: string[]): Promise<number[]> {
  if (passages.length === 0) return Promise.resolve([]);
  return enqueueTask<number[]>({ task: 'rerank', query, passages });
}

export function runNli(
  pairs: Array<{ premise: string; hypothesis: string }>
): Promise<NliScores[]> {
  if (pairs.length === 0) return Promise.resolve([]);
  return enqueueTask<NliScores[]>({ task: 'nli', pairs });
}

export async function shutdownOnnxPool(): Promise<void> {
  shuttingDown = true;
  while (queue.length > 0) {
    const task = queue.shift();
    task?.reject(new Error('ONNX worker pool shut down'));
  }
  await Promise.all(slots.map((s) => s.worker.terminate()));
  slots.length = 0;
}
