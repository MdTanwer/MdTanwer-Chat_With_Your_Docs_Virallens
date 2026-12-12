import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockEnv,
  mockQuery,
  mockRunEmbed,
  mockRunRerank,
  mockCreateCompletion,
  mockOpenAIConstructor,
  mockGetIdTokenClient,
} = vi.hoisted(() => ({
  mockEnv: {
    EMBEDDING_MODEL: 'Xenova/bge-base-en-v1.5',
    EMBEDDING_DIMENSIONS: 768,
    RERANK_MAX_CANDIDATES: 25,
    RERANKER_MAX_TOKENS: 512,
    RERANK_ABSTENTION_THRESHOLD: 0.35,
    COSINE_ABSTENTION_THRESHOLD: 0.45,
    LLM_BASE_URL: 'http://127.0.0.1:11434/v1',
    LLM_AUTH_MODE: 'api-key' as 'api-key' | 'gcp-iam',
    LLM_API_KEY: 'ollama',
    LLM_MODEL: 'qwen2.5:1.5b',
    LLM_TIMEOUT_MS: 120_000,
    LLM_MAX_TOKENS: 1024,
  },
  mockQuery: vi.fn(),
  mockRunEmbed: vi.fn(),
  mockRunRerank: vi.fn(),
  mockCreateCompletion: vi.fn(),
  mockOpenAIConstructor: vi.fn(),
  mockGetIdTokenClient: vi.fn(),
}));

vi.mock('../../config/env.ts', () => ({ env: mockEnv }));
vi.mock('../../db/pool.ts', () => ({
  appPool: { query: mockQuery },
}));
vi.mock('../../services/onnx-pool.ts', () => ({
  runEmbed: mockRunEmbed,
  runRerank: mockRunRerank,
  runNli: vi.fn(),
}));
vi.mock('../../services/tokenizer.ts', () => ({
  fitPassageToRerankerLimit: vi.fn(async (_q: string, p: string) => p),
  countBgeTokens: vi.fn(async (t: string) => t.split(/\s+/).length),
}));
vi.mock('openai', () => ({
  default: class MockOpenAI {
    chat = { completions: { create: mockCreateCompletion } };
    constructor(opts: unknown) {
      mockOpenAIConstructor(opts);
    }
  },
}));
vi.mock('google-auth-library', () => ({
  GoogleAuth: class MockGoogleAuth {
    getIdTokenClient = mockGetIdTokenClient;
  },
}));

import {
  assertEmbeddingModelConsistency,
  BGE_QUERY_PREFIX,
  embedDocumentChunks,
  embedSearchQuery,
} from '../../services/embeddings.ts';
import { generateCompletion, streamCompletion } from '../../services/llm.ts';
import { rerankChunks, shouldAbstain } from '../../services/reranker.ts';

describe('AI services unit tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnv.LLM_AUTH_MODE = 'api-key';
    mockEnv.LLM_BASE_URL = 'http://127.0.0.1:11434/v1';
    mockEnv.LLM_API_KEY = 'ollama';
    mockEnv.LLM_MODEL = 'qwen2.5:1.5b';
  });

  describe('embeddings.ts', () => {
    it('embedDocumentChunks embeds without BGE prefix and validates 768 dimensions', async () => {
      const vec = new Array(768).fill(0.01);
      mockRunEmbed.mockResolvedValue([vec]);

      const result = await embedDocumentChunks(['chunk text']);

      expect(mockRunEmbed).toHaveBeenCalledWith(['chunk text']);
      expect(result).toEqual([vec]);
    });

    it('embedSearchQuery prepends BGE_QUERY_PREFIX and rejects dimension mismatch', async () => {
      const vec = new Array(768).fill(0.02);
      mockRunEmbed.mockResolvedValueOnce([vec]);

      const queryVec = await embedSearchQuery('revenue growth');
      expect(mockRunEmbed).toHaveBeenCalledWith([
        `${BGE_QUERY_PREFIX}revenue growth`,
      ]);
      expect(queryVec).toHaveLength(768);

      mockRunEmbed.mockResolvedValueOnce([[0.1, 0.2]]);
      await expect(embedSearchQuery('bad dims')).rejects.toThrow(
        'Embedding dimension mismatch: expected 768, got 2'
      );
    });

    it('assertEmbeddingModelConsistency passes on match and throws on DB mismatch', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ embedding_model: 'Xenova/bge-base-en-v1.5' }],
      });
      await expect(assertEmbeddingModelConsistency()).resolves.toBeUndefined();

      mockQuery.mockResolvedValueOnce({
        rows: [{ embedding_model: 'some-other-model' }],
      });
      await expect(assertEmbeddingModelConsistency()).rejects.toThrow(
        'Embedding model mismatch in DB'
      );
    });
  });

  describe('reranker.ts', () => {
    it('rerankChunks scores passages and sorts descending by rerankScore', async () => {
      mockRunRerank.mockResolvedValue([0.2, 0.9, 0.5]);

      const ranked = await rerankChunks('query', [
        { id: 'a', content: 'low' },
        { id: 'b', content: 'high' },
        { id: 'c', content: 'mid' },
      ]);

      expect(ranked.map((r) => r.id)).toEqual(['b', 'c', 'a']);
      expect(ranked[0]?.rerankScore).toBe(0.9);
    });

    it('enforces candidate limit and rejects mismatched or non-finite reranker scores', async () => {
      mockRunRerank.mockResolvedValueOnce([0.8, 0.4]);
      const limited = await rerankChunks(
        'query',
        [
          { id: '1', content: 'one' },
          { id: '2', content: 'two' },
          { id: '3', content: 'three' },
        ],
        { maxCandidates: 2 }
      );
      expect(limited).toHaveLength(2);
      expect(mockRunRerank).toHaveBeenCalledWith('query', ['one', 'two']);

      mockRunRerank.mockResolvedValueOnce([0.8]);
      await expect(
        rerankChunks('query', [
          { id: '1', content: 'one' },
          { id: '2', content: 'two' },
        ])
      ).rejects.toThrow('Reranker score count mismatch: expected 2, got 1');

      mockRunRerank.mockResolvedValueOnce([0.8, Number.NaN]);
      await expect(
        rerankChunks('query', [
          { id: '1', content: 'one' },
          { id: '2', content: 'two' },
        ])
      ).rejects.toThrow('Invalid reranker score at index 1');
    });

    it('shouldAbstain is order-independent and applies reranker + cosine fallback thresholds', () => {
      expect(shouldAbstain([])).toBe(true);
      expect(
        shouldAbstain([{ rerankScore: 0.2, cosineSimilarity: 0.3 }])
      ).toBe(true);
      // Even if lowest score is first (unsorted), max rerankScore 0.8 prevents abstention
      expect(
        shouldAbstain([
          { rerankScore: 0.1, cosineSimilarity: 0.1 },
          { rerankScore: 0.8, cosineSimilarity: 0.2 },
        ])
      ).toBe(false);
      expect(
        shouldAbstain([{ rerankScore: 0.2, cosineSimilarity: 0.6 }])
      ).toBe(false);
    });
  });

  describe('llm.ts', () => {
    it('generateCompletion uses api-key in local mode and returns text', async () => {
      mockCreateCompletion.mockResolvedValue({
        choices: [{ message: { content: 'Answer [1]' } }],
      });

      const out = await generateCompletion([
        { role: 'user', content: 'Hello' },
      ]);

      expect(out).toBe('Answer [1]');
      expect(mockOpenAIConstructor).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: 'http://127.0.0.1:11434/v1',
          apiKey: 'ollama',
        })
      );
    });

    it('streamCompletion uses GCP IAM OIDC token and disables Qwen3 thinking mode', async () => {
      mockEnv.LLM_AUTH_MODE = 'gcp-iam';
      mockEnv.LLM_BASE_URL = 'https://chatdocs-vllm-abc.a.run.app/v1';
      mockEnv.LLM_MODEL = 'Qwen/Qwen3-8B';

      mockGetIdTokenClient.mockResolvedValue({
        getRequestHeaders: async () =>
          new Headers({ Authorization: 'Bearer oidc-jwt-token' }),
      });

      mockCreateCompletion.mockResolvedValue(
        (async function* () {
          yield { choices: [{ delta: { content: 'Hello ' } }] };
          yield { choices: [{ delta: { content: 'world' } }] };
        })()
      );

      const parts: string[] = [];
      for await (const delta of streamCompletion([
        { role: 'user', content: 'Hi' },
      ])) {
        parts.push(delta);
      }

      expect(parts).toEqual(['Hello ', 'world']);
      expect(mockGetIdTokenClient).toHaveBeenCalledWith(
        'https://chatdocs-vllm-abc.a.run.app'
      );
      expect(mockOpenAIConstructor).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: 'https://chatdocs-vllm-abc.a.run.app/v1',
          apiKey: 'oidc-jwt-token',
        })
      );
      expect(mockCreateCompletion).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'Qwen/Qwen3-8B',
          stream: true,
          extra_body: { chat_template_kwargs: { enable_thinking: false } },
        }),
        expect.any(Object)
      );
    });
  });
});
