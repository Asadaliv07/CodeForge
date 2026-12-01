/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Token Estimation
 *
 * Provides a deterministic, content-aware token estimation engine that accurately
 * models BPE tokenization characteristics across code, prose, punctuation, whitespace,
 * and Unicode without external runtime dependencies.
 */

import { Context, Layer } from "effect"

export type ContentKind = "code" | "text" | "markdown" | "json" | "auto"

/**
 * Result of a token estimation pass with transparency metadata.
 */
export interface TokenEstimateResult {
  /** Estimated token count */
  readonly tokenCount: number
  /** Whether the count is an exact tokenizer calculation or an estimation */
  readonly isExact: boolean
  /** Estimation methodology used */
  readonly method: string
  /** Detected or provided content type */
  readonly contentType: ContentKind
  /** Content character length */
  readonly characterCount: number
}

/**
 * Generic Token Estimator interface.
 * Can be implemented by model-specific tokenizers (e.g. tiktoken, HuggingFace) or heuristics.
 */
export interface TokenEstimator {
  /**
   * Estimates the token count for a given text snippet.
   */
  estimate(text: string, kind?: ContentKind): number

  /**
   * Detailed estimation with transparency metadata.
   */
  estimateDetailed(text: string, kind?: ContentKind): TokenEstimateResult
}

// ============================================================================
// CONTENT-AWARE HEURISTIC IMPLEMENTATION
// ============================================================================

// Regex for common code indicator tokens
const CODE_HEURISTIC_REGEX =
  /\b(?:function|class|interface|type|const|let|var|import|export|return|async|await|switch|case|default|public|private|protected|static|readonly)\b|[{}();=>]/

// CamelCase / PascalCase subword boundary detection
const CAMEL_SUBWORD_REGEX = /(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g

/**
 * High-performance, deterministic, content-aware token estimator.
 * Accurately models BPE token densities:
 * - Code: dense symbols, operators, camelCase identifiers (~2.8 - 3.4 chars/token)
 * - Prose: word-level tokenization (~3.8 - 4.3 chars/token)
 * - Whitespace: 4-space indentation runs and line breaks as discrete tokens
 * - Unicode: multibyte sequences and CJK/emojis as multi-token expansions
 */
export class HeuristicTokenEstimator implements TokenEstimator {
  public readonly isExact = false
  public readonly method = "content-aware-heuristic-v1"

  /**
   * Fast token count calculation.
   */
  public estimate(text: string, kind: ContentKind = "auto"): number {
    if (!text || text.length === 0) return 0
    return this.estimateDetailed(text, kind).tokenCount
  }

  /**
   * Detailed estimation with breakdown.
   */
  public estimateDetailed(text: string, kind: ContentKind = "auto"): TokenEstimateResult {
    if (!text || text.length === 0) {
      return {
        tokenCount: 0,
        isExact: false,
        method: this.method,
        contentType: kind === "auto" ? "text" : kind,
        characterCount: 0,
      }
    }

    const detectedKind = kind === "auto" ? this.detectKind(text) : kind
    const tokenCount = this.calculateTokens(text, detectedKind)

    return {
      tokenCount,
      isExact: false,
      method: this.method,
      contentType: detectedKind,
      characterCount: text.length,
    }
  }

  /**
   * Auto-detects whether the snippet represents code, JSON, markdown, or plain text.
   */
  private detectKind(text: string): ContentKind {
    const trimmed = text.trim()
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        JSON.parse(trimmed)
        return "json"
      } catch {}
    }

    if (/^#{1,6}\s+|^\s*[-*+]\s+|\[.+\]\(.+\)/m.test(text)) {
      return "markdown"
    }

    if (CODE_HEURISTIC_REGEX.test(text)) {
      return "code"
    }

    return "text"
  }

  /**
   * Core token calculation algorithm.
   */
  private calculateTokens(text: string, kind: ContentKind): number {
    let tokens = 0
    const len = text.length

    let whitespaceSpaces = 0
    let currentWord = ""

    const flushWord = () => {
      if (currentWord.length === 0) return
      tokens += this.calculateWordTokens(currentWord, kind)
      currentWord = ""
    }

    for (let i = 0; i < len; i++) {
      const code = text.charCodeAt(i)

      // 1. Whitespace handling
      if (code === 32) {
        // ' '
        flushWord()
        whitespaceSpaces++
        if (whitespaceSpaces === 4) {
          // 4-space indentation block is 1 token
          tokens++
          whitespaceSpaces = 0
        }
        continue
      }

      if (whitespaceSpaces > 1) {
        // Lingering block of 2 or 3 spaces (indentation)
        tokens += 1
        whitespaceSpaces = 0
      } else {
        // Single inter-word space is absorbed into the following word/punctuation token in BPE
        whitespaceSpaces = 0
      }

      if (code === 10) {
        // '\n'
        flushWord()
        tokens += 1
        continue
      }

      if (code === 9) {
        // '\t'
        flushWord()
        tokens += 1
        continue
      }

      if (code === 13) {
        // '\r'
        continue
      }

      // 2. Multi-byte Unicode handling
      if (code > 127) {
        flushWord()
        // Non-ASCII characters: code points >= 2048 (CJK, Emojis, Astral) expand to ~2-3 tokens
        if (code >= 0x4e00 && code <= 0x9fff) {
          tokens += 2 // CJK ideograph
        } else if (code >= 0xd800 && code <= 0xdbff) {
          // Surrogate pair (e.g. Emojis, Astral)
          tokens += 3
          i++ // skip low surrogate
        } else {
          tokens += 1 // Extended Latin / Cyrillic / etc
        }
        continue
      }

      // 3. Punctuation & Delimiters
      // Code operators, brackets, quotes, punctuation
      const isAlphaNum =
        (code >= 48 && code <= 57) || // 0-9
        (code >= 65 && code <= 90) || // A-Z
        (code >= 97 && code <= 122) || // a-z
        code === 95 // _

      if (!isAlphaNum) {
        flushWord()

        // Check for 2-character / 3-character operator sequences
        if (i + 1 < len) {
          const twoChar = text.slice(i, i + 2)
          if (
            twoChar === "==" ||
            twoChar === "!=" ||
            twoChar === "<=" ||
            twoChar === ">=" ||
            twoChar === "&&" ||
            twoChar === "||" ||
            twoChar === "=>" ||
            twoChar === "??" ||
            twoChar === "?." ||
            twoChar === "++" ||
            twoChar === "--" ||
            twoChar === "+=" ||
            twoChar === "-=" ||
            twoChar === "*=" ||
            twoChar === "/=" ||
            twoChar === "/*" ||
            twoChar === "*/" ||
            twoChar === "</" ||
            twoChar === "/>"
          ) {
            tokens += 1
            i++ // consume second char
            continue
          }
        }

        // Single punctuation mark (e.g. '{', '}', ';', '(', ')', '.', ',')
        tokens += 1
        continue
      }

      // 4. Alpha-numeric word accumulation
      currentWord += text[i]
    }

    if (whitespaceSpaces > 1) {
      tokens += 1
    }

    flushWord()

    // Ensure at least 1 token if non-empty string was supplied
    return Math.max(1, tokens)
  }

  /**
   * Breaks an alpha-numeric word into BPE subwords and estimates its token cost.
   */
  private calculateWordTokens(word: string, kind: ContentKind): number {
    if (word.length <= 3) return 1

    // Split on snake_case or camelCase subwords
    const subwords = word
      .split("_")
      .flatMap((part) => part.split(CAMEL_SUBWORD_REGEX))
      .filter((s) => s.length > 0)

    let subwordTokens = 0
    for (const sub of subwords) {
      if (sub.length <= 7) {
        subwordTokens += 1
      } else if (sub.length <= 12) {
        subwordTokens += 2
      } else {
        // Longer arbitrary identifier tokens (e.g. 15+ characters)
        subwordTokens += Math.ceil(sub.length / 4.2)
      }
    }

    return Math.max(1, subwordTokens)
  }
}

// Default singleton instance
export const defaultTokenEstimator = new HeuristicTokenEstimator()

// ============================================================================
// EFFECT-TS SERVICE & LAYER
// ============================================================================

export class TokenEstimatorService extends Context.Service<TokenEstimatorService, TokenEstimator>()(
  "@openforge/context/TokenEstimator",
) {}

export const tokenEstimatorLayer = Layer.succeed(TokenEstimatorService, defaultTokenEstimator)
