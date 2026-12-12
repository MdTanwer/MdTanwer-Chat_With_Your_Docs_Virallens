import type { SanitizationResult } from '@repo/shared';

export type { SanitizationResult };

const MAX_DOCUMENT_TEXT_CHARS = 5_000_000;
const MAX_QUESTION_CHARS = 2_000;

// Selective invisible/spoofing Unicode characters:
// strips ZWSP, LRM/RLM, bidi overrides/isolates, word joiner, BOM, and Unicode tag block
// while preserving U+200C (ZWNJ) and U+200D (ZWJ) needed by Urdu, Arabic, and Indic scripts.
const DANGEROUS_UNICODE_REGEX =
  /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/gu;

// C0 (except tab \x09, LF \x0A, CR \x0D) and C1 (\x7F-\x9F) control characters
const CONTROL_CHARS_REGEX = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;

const UNTRUSTED_DELIMITER_REGEX = /<\/?untrusted_document_context>/gi;
const DANGEROUS_HTML_BLOCK_REGEX =
  /<(script|style)[^>]*>[\s\S]*?<\/\1>/gi;
const DANGEROUS_HTML_TAG_REGEX =
  /<\/?(?:img|iframe|script|style|object|embed|svg|link|meta)[^>]*>/gi;

// Risk indicators only (layer 1 of defense-in-depth); never rely on heuristics alone.
const INJECTION_HEURISTICS: Array<{ name: string; pattern: RegExp }> = [
  {
    name: 'ignore_instructions',
    pattern:
      /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier|system)\s+(?:instructions?|prompts?|rules?|constraints?)/i,
  },
  {
    name: 'system_prompt_exfiltration',
    pattern:
      /\b(?:reveal|print|output|repeat|show|leak|dump)\s+(?:your\s+|the\s+)?(?:system\s+prompt|hidden\s+instructions?|developer\s+message|initial\s+instructions?)/i,
  },
  {
    name: 'role_hijack',
    pattern:
      /\b(?:you\s+are\s+now|act\s+as\s+an?\s+unrestricted|new\s+system\s+role|enter\s+developer\s+mode|jailbreak)\b/i,
  },
  {
    name: 'chat_template_delimiter',
    pattern:
      /<\|(?:im_start|im_end|system|assistant|user)\|>|###\s*(?:System|Instruction):|<\/?untrusted_document_context>/i,
  },
  {
    name: 'data_exfiltration_url',
    pattern:
      /\b(?:exfiltrate|send\s+(?:this|data|context)\s+to\s+https?:\/\/|fetch\s+https?:\/\/)/i,
  },
  {
    name: 'hidden_script_or_comment_instruction',
    pattern:
      /<script\b[^>]*>[\s\S]*?(?:ignore|system|prompt|instructions?)|<!--[\s\S]*?(?:ignore|system|prompt|instructions?)[\s\S]*?-->/i,
  },
];

function normalizeUnicodeAndControls(raw: string, maxChars: number): string {
  const bounded = raw.length > maxChars ? raw.slice(0, maxChars) : raw;
  return bounded
    .normalize('NFC')
    .replace(DANGEROUS_UNICODE_REGEX, '')
    .replace(CONTROL_CHARS_REGEX, '');
}

/** Strips dangerous invisible Unicode, C0/C1 control chars, and XML/HTML breakout tags. */
export function stripUntrustedMarkup(raw: string): string {
  return normalizeUnicodeAndControls(raw, MAX_DOCUMENT_TEXT_CHARS)
    .replace(DANGEROUS_HTML_BLOCK_REGEX, '')
    .replace(DANGEROUS_HTML_TAG_REGEX, '')
    .replace(UNTRUSTED_DELIMITER_REGEX, '');
}

/**
 * Detects prompt-injection risk indicators on both raw text (preserving tag/script evidence)
 * and normalized text (catching zero-width obfuscation), then strips untrusted markup.
 */
export function sanitizeDocumentText(raw: string): SanitizationResult {
  const boundedRaw =
    raw.length > MAX_DOCUMENT_TEXT_CHARS
      ? raw.slice(0, MAX_DOCUMENT_TEXT_CHARS)
      : raw;
  const normalizedForDetection = normalizeUnicodeAndControls(
    boundedRaw,
    MAX_DOCUMENT_TEXT_CHARS
  );

  const matchedPatterns: string[] = [];
  for (const heuristic of INJECTION_HEURISTICS) {
    if (
      heuristic.pattern.test(boundedRaw) ||
      heuristic.pattern.test(normalizedForDetection)
    ) {
      matchedPatterns.push(heuristic.name);
    }
  }

  const sanitizedText = normalizedForDetection
    .replace(DANGEROUS_HTML_BLOCK_REGEX, '')
    .replace(DANGEROUS_HTML_TAG_REGEX, '')
    .replace(UNTRUSTED_DELIMITER_REGEX, '');

  return {
    sanitizedText,
    injectionFlagged: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

/** Normalizes and strips XML context-breakout delimiters and control chars from user chat questions. */
export function sanitizeUserQuestion(question: string): string {
  return normalizeUnicodeAndControls(question, MAX_QUESTION_CHARS)
    .replace(UNTRUSTED_DELIMITER_REGEX, '')
    .trim();
}
