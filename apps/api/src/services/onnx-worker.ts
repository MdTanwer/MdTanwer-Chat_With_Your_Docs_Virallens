import { parentPort, workerData } from 'node:worker_threads';
import {
  AutoModelForSequenceClassification,
  AutoTokenizer,
  env as hfEnv,
  pipeline,
  type FeatureExtractionPipeline,
} from '@huggingface/transformers';

interface WorkerConfig {
  embeddingModel: string;
  rerankerModel: string;
  nliModel: string;
  intraOpThreads: number;
  cacheDir?: string;
}

type WorkerRequest =
  | { id: number; task: 'embed'; texts: string[] }
  | { id: number; task: 'rerank'; query: string; passages: string[] }
  | {
      id: number;
      task: 'nli';
      pairs: Array<{ premise: string; hypothesis: string }>;
    };

const config = workerData as WorkerConfig;

if (config.cacheDir) {
  hfEnv.cacheDir = config.cacheDir;
}

// Prevent ONNX Runtime from spinning CPU threads when idle so Express SSE stays responsive
if (hfEnv.backends?.onnx) {
  const onnxBackend = hfEnv.backends.onnx as Record<string, unknown>;
  onnxBackend.numThreads = config.intraOpThreads;
}

let embedderPromise: Promise<FeatureExtractionPipeline> | undefined;
let rerankerPromise:
  | Promise<{
      tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
      model: Awaited<
        ReturnType<typeof AutoModelForSequenceClassification.from_pretrained>
      >;
    }>
  | undefined;
let nliPromise:
  | Promise<{
      tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
      model: Awaited<
        ReturnType<typeof AutoModelForSequenceClassification.from_pretrained>
      >;
    }>
  | undefined;

function getEmbedder(): Promise<FeatureExtractionPipeline> {
  if (!embedderPromise) {
    embedderPromise = pipeline('feature-extraction', config.embeddingModel, {
      dtype: 'fp32',
    }) as Promise<FeatureExtractionPipeline>;
  }
  return embedderPromise;
}

function getReranker() {
  if (!rerankerPromise) {
    rerankerPromise = Promise.all([
      AutoTokenizer.from_pretrained(config.rerankerModel),
      AutoModelForSequenceClassification.from_pretrained(config.rerankerModel),
    ]).then(([tokenizer, model]) => ({ tokenizer, model }));
  }
  return rerankerPromise;
}

function getNli() {
  if (!nliPromise) {
    nliPromise = Promise.all([
      AutoTokenizer.from_pretrained(config.nliModel),
      AutoModelForSequenceClassification.from_pretrained(config.nliModel),
    ]).then(([tokenizer, model]) => ({ tokenizer, model }));
  }
  return nliPromise;
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function softmax(logits: number[]): number[] {
  const maxLogit = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - maxLogit));
  const sum = exps.reduce((acc, v) => acc + v, 0);
  return exps.map((v) => v / sum);
}

async function handleEmbed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const embedder = await getEmbedder();
  const output = await embedder(texts, { pooling: 'mean', normalize: true });
  return output.tolist() as number[][];
}

async function handleRerank(
  query: string,
  passages: string[]
): Promise<number[]> {
  if (passages.length === 0) return [];
  const { tokenizer, model } = await getReranker();
  const queries = passages.map(() => query);
  const inputs = tokenizer(queries, {
    text_pair: passages,
    padding: true,
    truncation: true,
  });
  const { logits } = (await model(inputs)) as {
    logits: { tolist(): number[][] };
  };
  return logits.tolist().map((row) => sigmoid(row[0] ?? 0));
}

async function handleNli(
  pairs: Array<{ premise: string; hypothesis: string }>
): Promise<Array<{ entailment: number; contradiction: number; neutral: number }>> {
  if (pairs.length === 0) return [];
  const { tokenizer, model } = await getNli();
  const premises = pairs.map((p) => p.premise);
  const hypotheses = pairs.map((p) => p.hypothesis);
  const inputs = tokenizer(premises, {
    text_pair: hypotheses,
    padding: true,
    truncation: true,
  });
  const { logits } = (await model(inputs)) as {
    logits: { tolist(): number[][] };
  };

  // nli-deberta-v3-small label order: 0 = contradiction, 1 = entailment, 2 = neutral
  return logits.tolist().map((row) => {
    const probs = softmax(row);
    return {
      contradiction: probs[0] ?? 0,
      entailment: probs[1] ?? 0,
      neutral: probs[2] ?? 0,
    };
  });
}

parentPort?.on('message', async (msg: WorkerRequest) => {
  try {
    let result: unknown;
    if (msg.task === 'embed') {
      result = await handleEmbed(msg.texts);
    } else if (msg.task === 'rerank') {
      result = await handleRerank(msg.query, msg.passages);
    } else {
      result = await handleNli(msg.pairs);
    }
    parentPort?.postMessage({ id: msg.id, ok: true, result });
  } catch (err) {
    parentPort?.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
