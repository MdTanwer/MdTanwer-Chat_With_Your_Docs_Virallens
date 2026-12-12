import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockEnv, mockEncode, mockFromPretrained } = vi.hoisted(() => {
  const encode = vi.fn((text: string) =>
    text
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((_, idx) => idx + 1)
  );
  return {
    mockEnv: {
      EMBEDDING_MODEL: 'Xenova/bge-base-en-v1.5',
      HF_CACHE_DIR: undefined as string | undefined,
    },
    mockEncode: encode,
    mockFromPretrained: vi.fn().mockResolvedValue({ encode }),
  };
});

vi.mock('../../config/env.ts', () => ({ env: mockEnv }));
vi.mock('@huggingface/transformers', () => ({
  env: { cacheDir: '' },
  AutoTokenizer: {
    from_pretrained: mockFromPretrained,
  },
}));

import { chunkDocumentPages } from '../../services/chunker.ts';
import { countBgeTokens } from '../../services/tokenizer.ts';

describe('chunker & BGE tokenizer unit tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('countBgeTokens loads Xenova/bge-base-en-v1.5 once and encodes without special tokens', async () => {
    const count1 = await countBgeTokens('Revenue grew by 15%');
    const count2 = await countBgeTokens('   ');

    expect(mockFromPretrained).toHaveBeenCalledTimes(1);
    expect(mockFromPretrained).toHaveBeenCalledWith('Xenova/bge-base-en-v1.5');
    expect(mockEncode).toHaveBeenCalledWith('Revenue grew by 15%', {
      add_special_tokens: false,
    });
    expect(count1).toBe(4);
    expect(count2).toBe(0);
  });

  it('tracks heading breadcrumbs and excludes documentTitle from rawContent', async () => {
    const chunks = await chunkDocumentPages('SecretReport', [
      {
        pageNumber: 1,
        markdown: [
          '# Financial Overview',
          '## Q4 Results',
          'Revenue reached $10M in Q4.',
        ].join('\n'),
      },
    ]);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.sectionPath).toBe('Financial Overview > Q4 Results');
    expect(chunks[0]?.pageNumber).toBe(1);
    expect(chunks[0]?.rawContent).toBe('Revenue reached $10M in Q4.');
    expect(chunks[0]?.rawContent).not.toContain('SecretReport');
    expect(chunks[0]?.contextualContent).toContain(
      '[Document: SecretReport | Section: Financial Overview > Q4 Results | Page: 1]'
    );
  });

  it('keeps small tables intact and splits large tables with repeated headers', async () => {
    const smallTable = [
      '| Metric | Value |',
      '| --- | --- |',
      '| Revenue | $10M |',
      '| Margin | 22% |',
    ].join('\n');

    const smallChunks = await chunkDocumentPages('Report', [
      { pageNumber: 2, markdown: smallTable },
    ]);
    expect(smallChunks).toHaveLength(1);
    expect(smallChunks[0]?.blockType).toBe('table');
    expect(smallChunks[0]?.rawContent).toContain('| Revenue | $10M |');

    const manyRows = Array.from(
      { length: 40 },
      (_, idx) =>
        `| Item ${idx + 1} | Description for row ${idx + 1} with extra detail | $${(idx + 1) * 100} |`
    );
    const largeTable = [
      '| Item | Description | Amount |',
      '| --- | --- | --- |',
      ...manyRows,
    ].join('\n');

    const splitChunks = await chunkDocumentPages(
      'BigReport',
      [{ pageNumber: 3, markdown: largeTable }],
      { tableMaxTokens: 120 }
    );

    expect(splitChunks.length).toBeGreaterThan(1);
    for (const chunk of splitChunks) {
      expect(chunk.blockType).toBe('table');
      expect(
        chunk.rawContent.startsWith(
          '| Item | Description | Amount |\n| --- | --- | --- |'
        )
      ).toBe(true);
    }
  });

  it('splits long prose with overlap between consecutive chunks using default 425-token target', async () => {
    const sentences = Array.from(
      { length: 45 },
      (_, idx) =>
        `Sentence number ${idx + 1} explains an important detail about the quarterly financial filing.`
    ).join(' ');

    const chunks = await chunkDocumentPages('Filing', [
      { pageNumber: 1, markdown: `# Notes\n${sentences}` },
    ]);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(425);
    }
    const firstEndWords = (chunks[0]?.rawContent ?? '').slice(-40);
    expect(chunks[1]?.rawContent).toContain(firstEndWords.trim());
  });

  it('tracks H1–H6 headings, preserves fenced code blocks, and splits lists on item boundaries', async () => {
    const md = [
      '# H1',
      '## H2',
      '### H3',
      '#### H4',
      '##### H5',
      '###### H6',
      'Deep section body.',
      '',
      '```python',
      '# not a heading',
      'def hello():',
      '    return "world"',
      '```',
      '',
      '- First item with Dr. Smith reference',
      '  continued on next line',
      '- Second item with $100.50 value',
    ].join('\n');

    const chunks = await chunkDocumentPages('TechDoc', [
      { pageNumber: 4, markdown: md },
    ]);

    expect(chunks[0]?.sectionPath).toBe('H1 > H2 > H3 > H4 > H5 > H6');
    expect(chunks[0]?.rawContent).toBe('Deep section body.');

    const codeChunk = chunks.find((c) => c.rawContent.includes('def hello():'));
    expect(codeChunk).toBeDefined();
    expect(codeChunk?.rawContent).toContain('```python\n# not a heading\ndef hello():');
    expect(codeChunk?.sectionPath).toBe('H1 > H2 > H3 > H4 > H5 > H6');

    const listChunk = chunks.find((c) => c.blockType === 'list');
    expect(listChunk).toBeDefined();
    expect(listChunk?.rawContent).toContain(
      '- First item with Dr. Smith reference\n  continued on next line'
    );
  });
});
