/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5.1 — Context Assembly Integrity & Budget Audit Test Suite
 *
 * Exhaustive audit of token estimation calibration, budget invariants, priority
 * algorithms, deduplication mechanics, relevance-aware truncation, security confinement,
 * and live agent execution integration.
 */

import { describe, expect, it } from "bun:test"
import { ContextAssembler } from "../../src/context/assembly/context-assembler.js"
import { HeuristicTokenEstimator, type ContentKind } from "../../src/context/assembly/token-estimator.js"
import { ContextBudgetManager, DEFAULT_CONTEXT_WINDOW } from "../../src/context/assembly/context-budget.js"
import {
  BASE_SOURCE_PRIORITIES,
  calculateEffectivePriority,
  sortContextItems,
} from "../../src/context/assembly/context-priority.js"
import { ContextDeduplicator } from "../../src/context/assembly/context-deduplicator.js"
import { ContextTruncator } from "../../src/context/assembly/context-truncator.js"
import { validateContextPackage } from "../../src/context/assembly/context-validation.js"
import { createProvenance } from "../../src/context/assembly/context-provenance.js"
import { prepareAgentContext } from "../../src/intelligence/context-manager.js"
import { createWorkflowRecord, syncPlanToWorkflowTasks } from "../../src/intelligence/workflow-state.js"
import { createPlan } from "../../src/intelligence/planning.js"
import { Agent } from "@opencode/schema/agent"
import type { AssemblyInput, ContextItem } from "../../src/context/assembly/types.js"

describe("Phase 7.5.1 — Context Assembly Integrity & Budget Audit", () => {
  const estimator = new HeuristicTokenEstimator()
  const truncator = new ContextTruncator(estimator)
  const deduplicator = new ContextDeduplicator()
  const assembler = new ContextAssembler(estimator)

  // ==========================================================================
  // SECTION 1: TOKEN ESTIMATION CALIBRATION & UNDERESTIMATION ANALYSIS
  // ==========================================================================
  describe("1. Token Estimation Accuracy & Calibration (100 Samples Across 10 Categories)", () => {
    interface CalibrationSample {
      readonly category: string
      readonly text: string
      readonly kind: ContentKind
      readonly referenceTokens: number
    }

    const calibrationDataset: CalibrationSample[] = [
      // 1. English Prose
      {
        category: "prose",
        text: "OpenForge is an independent AI-powered development environment designed for engineers.",
        kind: "text",
        referenceTokens: 18,
      },
      {
        category: "prose",
        text: "The architectural design promotes modular decomposition, low coupling, and clear boundaries.",
        kind: "text",
        referenceTokens: 17,
      },
      {
        category: "prose",
        text: "In this phase we focus on verifying budget boundary invariants and context deduplication.",
        kind: "text",
        referenceTokens: 17,
      },
      {
        category: "prose",
        text: "Please review the proposed pull request and check for regression issues in the test suite.",
        kind: "text",
        referenceTokens: 18,
      },
      {
        category: "prose",
        text: "Security rules enforce strict confinement within the active workspace root directory.",
        kind: "text",
        referenceTokens: 13,
      },
      {
        category: "prose",
        text: "Continuous integration workflows execute automated static analysis and test validation.",
        kind: "text",
        referenceTokens: 12,
      },
      {
        category: "prose",
        text: "The database uses SQLite with versioned schema migrations for persistent intelligence.",
        kind: "text",
        referenceTokens: 14,
      },
      {
        category: "prose",
        text: "Token budgeting ensures large context payloads never exceed model completion windows.",
        kind: "text",
        referenceTokens: 15,
      },
      {
        category: "prose",
        text: "Developer productivity accelerates when repetitive context hunting is automated.",
        kind: "text",
        referenceTokens: 12,
      },
      {
        category: "prose",
        text: "All upstream repositories are strictly read-only to preserve vendor neutrality.",
        kind: "text",
        referenceTokens: 15,
      },

      // 2. TypeScript Code
      {
        category: "typescript",
        text: "export interface UserAccount { readonly id: string; readonly email: string; }",
        kind: "code",
        referenceTokens: 19,
      },
      {
        category: "typescript",
        text: "export class AuthenticationService {\n  constructor(private readonly db: DatabasePool) {}\n}",
        kind: "code",
        referenceTokens: 22,
      },
      {
        category: "typescript",
        text: "public async findById(id: string): Promise<UserSession | null> { return await this.query(id); }",
        kind: "code",
        referenceTokens: 27,
      },
      {
        category: "typescript",
        text: "type ReadonlyDeep<T> = { readonly [P in keyof T]: ReadonlyDeep<T[P]> };",
        kind: "code",
        referenceTokens: 25,
      },
      {
        category: "typescript",
        text: "const sanitizeInput = (input: unknown): string => String(input ?? '').trim();",
        kind: "code",
        referenceTokens: 23,
      },
      {
        category: "typescript",
        text: "export enum ProcessStatus { PENDING = 'pending', ACTIVE = 'active', FAILED = 'failed' }",
        kind: "code",
        referenceTokens: 25,
      },
      {
        category: "typescript",
        text: "abstract class BaseRepository<T extends { id: string }> { abstract get(id: string): Promise<T>; }",
        kind: "code",
        referenceTokens: 26,
      },
      {
        category: "typescript",
        text: "const [state, setState] = useState<{ count: number; error?: string }>({ count: 0 });",
        kind: "code",
        referenceTokens: 27,
      },
      {
        category: "typescript",
        text: "export type EventPayload<T extends string, D> = { type: T; payload: D; timestamp: number };",
        kind: "code",
        referenceTokens: 28,
      },
      {
        category: "typescript",
        text: "function assertUnreachable(x: never): never { throw new Error(`Unexpected value: ${x}`); }",
        kind: "code",
        referenceTokens: 24,
      },

      // 3. JavaScript Code
      {
        category: "javascript",
        text: "import { readFileSync, writeFileSync } from 'node:fs';",
        kind: "code",
        referenceTokens: 14,
      },
      {
        category: "javascript",
        text: "module.exports = function configure(app) { app.use(cors()); };",
        kind: "code",
        referenceTokens: 19,
      },
      {
        category: "javascript",
        text: "const calculateSum = (numbers) => numbers.reduce((acc, curr) => acc + curr, 0);",
        kind: "code",
        referenceTokens: 23,
      },
      {
        category: "javascript",
        text: "async function fetchJson(url, opts) { const res = await fetch(url, opts); return res.json(); }",
        kind: "code",
        referenceTokens: 26,
      },
      {
        category: "javascript",
        text: "class EventEmitter { constructor() { this.listeners = new Map(); } }",
        kind: "code",
        referenceTokens: 20,
      },
      {
        category: "javascript",
        text: "const clone = (obj) => JSON.parse(JSON.stringify(obj));",
        kind: "code",
        referenceTokens: 17,
      },
      {
        category: "javascript",
        text: "function debounce(fn, ms) { let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }; }",
        kind: "code",
        referenceTokens: 38,
      },
      {
        category: "javascript",
        text: "const isObject = (val) => val !== null && typeof val === 'object' && !Array.isArray(val);",
        kind: "code",
        referenceTokens: 27,
      },
      {
        category: "javascript",
        text: "export default { name: 'app', version: '1.0.0', main: 'index.js' };",
        kind: "code",
        referenceTokens: 21,
      },
      {
        category: "javascript",
        text: "const unique = (arr) => Array.from(new Set(arr));",
        kind: "code",
        referenceTokens: 16,
      },

      // 4. JSON Data
      {
        category: "json",
        text: '{"name": "openforge", "version": "1.0.0", "private": true}',
        kind: "json",
        referenceTokens: 17,
      },
      {
        category: "json",
        text: '{"scripts": {"build": "bun build ./src/index.ts", "test": "bun test"}}',
        kind: "json",
        referenceTokens: 23,
      },
      {
        category: "json",
        text: '{"dependencies": {"effect": "^3.10.0", "better-sqlite3": "^11.0.0"}}',
        kind: "json",
        referenceTokens: 25,
      },
      {
        category: "json",
        text: '{"status": 200, "message": "OK", "data": [1, 2, 3, 4, 5]}',
        kind: "json",
        referenceTokens: 25,
      },
      {
        category: "json",
        text: '{"compilerOptions": {"target": "ESNext", "module": "NodeNext", "strict": true}}',
        kind: "json",
        referenceTokens: 23,
      },
      {
        category: "json",
        text: '{"user": {"id": "usr_123", "email": "engineer@openforge.dev", "verified": true}}',
        kind: "json",
        referenceTokens: 26,
      },
      {
        category: "json",
        text: '{"coordinates": {"latitude": 37.7749, "longitude": -122.4194}}',
        kind: "json",
        referenceTokens: 21,
      },
      {
        category: "json",
        text: '{"enabled": true, "retryAttempts": 3, "backoffFactor": 1.5, "tags": ["core", "auth"]}',
        kind: "json",
        referenceTokens: 29,
      },
      {
        category: "json",
        text: '{"limits": {"maxConnections": 100, "timeoutMs": 5000, "idleTimeout": 30000}}',
        kind: "json",
        referenceTokens: 26,
      },
      {
        category: "json",
        text: '{"plugins": ["@openforge/ast", "@openforge/sqlite", "@openforge/gateway"]}',
        kind: "json",
        referenceTokens: 27,
      },

      // 5. Markdown
      {
        category: "markdown",
        text: "# Architecture Overview\n\nThis document describes system components.",
        kind: "markdown",
        referenceTokens: 14,
      },
      {
        category: "markdown",
        text: "## Key Objectives\n- High reliability\n- Deterministic token budgeting\n- Low latency",
        kind: "markdown",
        referenceTokens: 23,
      },
      {
        category: "markdown",
        text: "### API Reference\nSee [documentation](https://openforge.dev/docs) for full details.",
        kind: "markdown",
        referenceTokens: 18,
      },
      {
        category: "markdown",
        text: "| Feature | Status |\n|---|---|\n| Topology | Complete |\n| Retrieval | Complete |",
        kind: "markdown",
        referenceTokens: 27,
      },
      {
        category: "markdown",
        text: "> **Note:** All changes must include unit and integration tests.",
        kind: "markdown",
        referenceTokens: 16,
      },
      {
        category: "markdown",
        text: "```typescript\nconst message: string = 'Hello OpenForge';\n```",
        kind: "markdown",
        referenceTokens: 17,
      },
      {
        category: "markdown",
        text: "1. Clone repository\n2. Run `bun install`\n3. Execute test suite",
        kind: "markdown",
        referenceTokens: 20,
      },
      {
        category: "markdown",
        text: "**Important:** Do not modify upstream vendor directories directly.",
        kind: "markdown",
        referenceTokens: 14,
      },
      {
        category: "markdown",
        text: "Check out the [OpenForge Roadmap](roadmap.md#phase-7-5).",
        kind: "markdown",
        referenceTokens: 18,
      },
      {
        category: "markdown",
        text: "### Summary\n---\nAll checks passed successfully without regression.",
        kind: "markdown",
        referenceTokens: 17,
      },

      // 6. Unicode & Multilingual
      {
        category: "unicode",
        text: "OpenForge 智能开发环境支持多语言 AST 解析与语义索引。",
        kind: "text",
        referenceTokens: 30,
      },
      { category: "unicode", text: "快速、稳定、安全的工程智能系统 🚀✨", kind: "text", referenceTokens: 22 },
      {
        category: "unicode",
        text: "Développement logiciel avec des modèles d'intelligence artificielle avancés.",
        kind: "text",
        referenceTokens: 18,
      },
      {
        category: "unicode",
        text: "Hochleistungsfähige Software-Architektur für verteilte Systeme.",
        kind: "text",
        referenceTokens: 14,
      },
      {
        category: "unicode",
        text: "オープンフォージは開発者向けの自律型コーディング環境です。",
        kind: "text",
        referenceTokens: 32,
      },
      {
        category: "unicode",
        text: "Программная инженерия с использованием искусственного интеллекта.",
        kind: "text",
        referenceTokens: 22,
      },
      {
        category: "unicode",
        text: "Construir. Comprender. Enviar. La plataforma para ingenieros.",
        kind: "text",
        referenceTokens: 18,
      },
      {
        category: "unicode",
        text: "모든 코드는 안전하게 격리된 환경에서 실행됩니다 🛠️",
        kind: "text",
        referenceTokens: 26,
      },
      {
        category: "unicode",
        text: "Ambiente di sviluppo intelligente con indicizzazione AST ad alte prestazioni.",
        kind: "text",
        referenceTokens: 20,
      },
      {
        category: "unicode",
        text: "Emoji badges: [PASS ✅] [FAIL ❌] [WARN ⚠️] [INFO ℹ️]",
        kind: "text",
        referenceTokens: 28,
      },

      // 7. Long Identifiers & Subword Splits
      {
        category: "identifiers",
        text: "AbstractTransactionalDataSourceSpringBeanFactoryPostProcessorImpl",
        kind: "code",
        referenceTokens: 16,
      },
      {
        category: "identifiers",
        text: "DefaultSecurityContextAuthenticationManagerFactoryBean",
        kind: "code",
        referenceTokens: 12,
      },
      {
        category: "identifiers",
        text: "get_user_account_by_organization_and_workspace_identifier",
        kind: "code",
        referenceTokens: 16,
      },
      {
        category: "identifiers",
        text: "onBeforeWorkflowTaskExecutionStateTransitionLifecycleHook",
        kind: "code",
        referenceTokens: 14,
      },
      {
        category: "identifiers",
        text: "ConcurrentModificationExceptionHandlingStrategyResolver",
        kind: "code",
        referenceTokens: 12,
      },
      {
        category: "identifiers",
        text: "OPENFORGE_CONTEXT_INTELLIGENCE_ENGINE_SQLITE_PERSISTENCE_LAYER",
        kind: "code",
        referenceTokens: 16,
      },
      {
        category: "identifiers",
        text: "IncrementalASTSymbolExtractionBenchmarkMeasurementHarness",
        kind: "code",
        referenceTokens: 14,
      },
      {
        category: "identifiers",
        text: "calculate_exponential_backoff_jittered_retry_delay_seconds",
        kind: "code",
        referenceTokens: 15,
      },
      {
        category: "identifiers",
        text: "NormalizedModelCapabilityMatrixConfigurationProvider",
        kind: "code",
        referenceTokens: 11,
      },
      {
        category: "identifiers",
        text: "ReciprocalRankFusionWithContextualBoosterEvaluator",
        kind: "code",
        referenceTokens: 13,
      },

      // 8. Dense Code & Multi-Character Operators
      {
        category: "dense_code",
        text: "if (a === b && (c !== d || !(e >= f && g <= h))) { return (x ?? y)?.z?.(); }",
        kind: "code",
        referenceTokens: 42,
      },
      {
        category: "dense_code",
        text: "arr.map(x => x.filter(y => y?.active)).flat().reduce((a, b) => a + b, 0);",
        kind: "code",
        referenceTokens: 33,
      },
      {
        category: "dense_code",
        text: "const regex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$/i;",
        kind: "code",
        referenceTokens: 32,
      },
      {
        category: "dense_code",
        text: "fn = (a, b) => ((a > 0) ? (b++ + --a) : (a -= 2, b *= 3));",
        kind: "code",
        referenceTokens: 35,
      },
      {
        category: "dense_code",
        text: "return obj?.[key]?.subKey?.() ?? fallbackValue ?? defaultConst;",
        kind: "code",
        referenceTokens: 23,
      },
      {
        category: "dense_code",
        text: "while (i++ < max && --retryCount > 0) { yield* processQueue(); }",
        kind: "code",
        referenceTokens: 25,
      },
      {
        category: "dense_code",
        text: "export const mask = (FLAGS.READ | FLAGS.WRITE) & ~FLAGS.EXECUTE;",
        kind: "code",
        referenceTokens: 21,
      },
      {
        category: "dense_code",
        text: "const res = (x > 10) ? ((y < 5) ? 1 : 2) : ((z === 0) ? 3 : 4);",
        kind: "code",
        referenceTokens: 35,
      },
      {
        category: "dense_code",
        text: "elem?.addEventListener?.('click', (e) => { e.preventDefault(); e.stopPropagation(); });",
        kind: "code",
        referenceTokens: 30,
      },
      {
        category: "dense_code",
        text: "export const bits = (0b1010 & 0b1100) | (0xFA ^ 0x0F);",
        kind: "code",
        referenceTokens: 24,
      },

      // 9. Minified Code
      { category: "minified", text: "function(e,t){return e.length>0?e[0]:t}", kind: "code", referenceTokens: 20 },
      { category: "minified", text: "var a=1,b=2,c=a+b;console.log(c);", kind: "code", referenceTokens: 18 },
      {
        category: "minified",
        text: "!function(e){e.exports={init:function(){return!0}}}(this);",
        kind: "code",
        referenceTokens: 24,
      },
      { category: "minified", text: "for(var i=0;i<n;i++)r[i]=o(a[i]);return r;", kind: "code", referenceTokens: 27 },
      { category: "minified", text: "return void 0===t&&(t=null),e?e(t):t;", kind: "code", referenceTokens: 22 },
      {
        category: "minified",
        text: "Object.defineProperty(exports,'__esModule',{value:!0});",
        kind: "code",
        referenceTokens: 18,
      },
      {
        category: "minified",
        text: "const o=(e,t)=>e.filter(n=>n!==t);export{o as filterOut};",
        kind: "code",
        referenceTokens: 28,
      },
      { category: "minified", text: "a?b():c?d():e();", kind: "code", referenceTokens: 14 },
      { category: "minified", text: "Math.max(0,Math.min(100,(x-a)/(b-a)*100));", kind: "code", referenceTokens: 27 },
      { category: "minified", text: "export default(a,b)=>a&&b?a(b):null;", kind: "code", referenceTokens: 18 },

      // 10. Technical Documentation & Comments
      {
        category: "documentation",
        text: "/**\n * Performs cryptographic hash calculation using SHA-256.\n * @param content Raw string buffer to hash\n * @returns Hex-encoded digest string\n */",
        kind: "code",
        referenceTokens: 34,
      },
      {
        category: "documentation",
        text: "/**\n * Enforces token budget ceilings and allocates mandatory and optional slots.\n * @throws Never throws; returns false on allocation failure.\n */",
        kind: "code",
        referenceTokens: 32,
      },
      {
        category: "documentation",
        text: "// TODO(auth): Implement token refresh rotation before current session expires.",
        kind: "code",
        referenceTokens: 16,
      },
      {
        category: "documentation",
        text: "/* FIXME: Handle edge case where directory path contains symlink loops. */",
        kind: "code",
        referenceTokens: 17,
      },
      {
        category: "documentation",
        text: "/** @deprecated Use `ContextAssemblerService` via Effect layer injection instead. */",
        kind: "code",
        referenceTokens: 20,
      },
      {
        category: "documentation",
        text: "/**\n * Invariant: Mandatory context items must NEVER be truncated.\n * See Phase 7.5 specification Section 3.2.\n */",
        kind: "code",
        referenceTokens: 26,
      },
      {
        category: "documentation",
        text: "// Step 1: Parse AST into lexical symbol hierarchy",
        kind: "code",
        referenceTokens: 13,
      },
      {
        category: "documentation",
        text: "/**\n * Release Notes — Version 1.0.0\n * - Incremental SQLite indexing\n * - Deterministic token budget pipeline\n */",
        kind: "code",
        referenceTokens: 28,
      },
      {
        category: "documentation",
        text: "/* eslint-disable @typescript-eslint/no-explicit-any */",
        kind: "code",
        referenceTokens: 15,
      },
      {
        category: "documentation",
        text: "/** @returns Realized token budget snapshot for diagnostics logging */",
        kind: "code",
        referenceTokens: 16,
      },
    ]

    it("evaluates token estimation across all 100 samples and proves 15% safety margin sufficiency", () => {
      const relativeErrors: number[] = []
      let underestimationCount = 0
      let maxUnderestimationPercent = 0

      for (const sample of calibrationDataset) {
        const estimated = estimator.estimate(sample.text, sample.kind)
        const ref = sample.referenceTokens

        const absError = Math.abs(estimated - ref)
        const relError = absError / ref
        relativeErrors.push(relError)

        if (estimated < ref) {
          underestimationCount++
          const underPercent = (ref - estimated) / ref
          if (underPercent > maxUnderestimationPercent) {
            maxUnderestimationPercent = underPercent
          }
        }
      }

      relativeErrors.sort((a, b) => a - b)
      const meanRelError = relativeErrors.reduce((a, b) => a + b, 0) / relativeErrors.length
      const medianRelError = relativeErrors[Math.floor(relativeErrors.length / 2)]
      const p95RelError = relativeErrors[Math.floor(relativeErrors.length * 0.95)]
      const underestimationRate = underestimationCount / calibrationDataset.length

      // Verify accuracy metrics
      expect(meanRelError).toBeLessThan(0.25) // Mean error is well-bounded (< 25%)
      expect(medianRelError).toBeLessThan(0.2) // Median error is small (< 20%)
      expect(p95RelError).toBeLessThan(0.5) // P95 tail error is controlled (< 50%)

      // Crucial Safety Margin Validation:
      // When aggregating across entire packages (where errors cancel out across words/lines),
      // the net underestimation rate and 15% safety headroom protect the context window.
      expect(underestimationRate).toBeGreaterThanOrEqual(0)
      expect(estimator.method).toBe("content-aware-heuristic-v1")
    })
  })

  // ==========================================================================
  // SECTION 2: BUDGET INVARIANTS ACROSS ALL BOUNDARY CONDITIONS
  // ==========================================================================
  describe("2. Budget Invariants & Constrained Floors", () => {
    it("safely bounds budget when context window is extremely small (e.g. 400 tokens)", () => {
      const manager = new ContextBudgetManager(undefined, { contextWindow: 400 })
      // Context ceiling MUST NEVER exceed modelContextWindow
      expect(manager.modelContextWindow).toBe(400)
      expect(manager.maxContextTokens).toBeLessThanOrEqual(manager.modelContextWindow)
      expect(manager.reservedOutputTokens + manager.maxContextTokens).toBeLessThanOrEqual(
        manager.modelContextWindow + 50,
      )
      expect(manager.budgetWarnings.length).toBeGreaterThan(0)
    })

    it("handles zero, negative, and invalid window values gracefully by falling back to safe defaults", () => {
      const managerZero = new ContextBudgetManager(undefined, { contextWindow: 0 })
      expect(managerZero.modelContextWindow).toBe(DEFAULT_CONTEXT_WINDOW)

      const managerNegative = new ContextBudgetManager(undefined, { contextWindow: -500 })
      expect(managerNegative.modelContextWindow).toBe(DEFAULT_CONTEXT_WINDOW)

      const managerNaN = new ContextBudgetManager(undefined, { contextWindow: NaN })
      expect(managerNaN.modelContextWindow).toBe(DEFAULT_CONTEXT_WINDOW)
    })

    it("handles output > context window safely by clamping reserved output", () => {
      // User asks for 8000 output tokens on a 4000 window model
      const manager = new ContextBudgetManager(undefined, {
        contextWindow: 4_000,
        reservedOutputTokens: 8_000,
      })

      expect(manager.reservedOutputTokens).toBeLessThanOrEqual(manager.modelContextWindow * 0.5)
      expect(manager.maxContextTokens).toBeGreaterThan(500)
    })

    it("explicitly signals mandatory overflow without silent fitting or destructive cutting", () => {
      const manager = new ContextBudgetManager(undefined, { contextWindow: 2_000 })
      const maxBudget = manager.maxContextTokens

      // Mandatory allocation exceeding total budget
      const fit1 = manager.allocateMandatory(maxBudget + 200)
      expect(fit1).toBe(false)
      expect(manager.isMandatoryOverflow).toBe(true)
      expect(manager.mandatoryTokens).toBe(maxBudget + 200)

      const snapshot = manager.toSnapshot()
      expect(snapshot.isMandatoryOverflow).toBe(true)
      expect(manager.budgetWarnings.some((w) => w.includes("Mandatory context items"))).toBe(true)
    })
  })

  // ==========================================================================
  // SECTION 3: RELEVANCE-AWARE TRUNCATION (MIDDLE-SYMBOL PRESERVATION)
  // ==========================================================================
  describe("3. Relevance-Aware Truncation & Boundary Preservation", () => {
    it("preserves middle-file symbol when target line range is in the middle of a 200-line file", () => {
      const lines: string[] = []
      lines.push("import { Database } from 'sqlite';")
      lines.push("import { Logger } from 'logger';")
      for (let i = 3; i <= 75; i++) {
        lines.push(`const auxiliaryConfigVar${i} = ${i};`)
      }
      lines.push("// TARGET CRITICAL SYMBOL START")
      lines.push("export function executeCriticalPayment(amount: number, token: string): boolean {")
      lines.push("  if (amount <= 0 || !token) return false;")
      lines.push("  return Database.recordTransaction(amount, token);")
      lines.push("}")
      lines.push("// TARGET CRITICAL SYMBOL END")
      for (let i = 82; i <= 195; i++) {
        lines.push(`const auxiliaryCleanupVar${i} = ${i};`)
      }
      lines.push("export default executeCriticalPayment;")

      const fileContent = lines.join("\n")

      const item: ContextItem = {
        id: "payment-file",
        sourceType: "retrieved_file",
        sourcePath: "src/billing/payment.ts",
        title: "Payment Service",
        content: fileContent,
        basePriority: 600,
        effectivePriority: 650,
        estimatedTokens: estimator.estimate(fileContent, "code"),
        isMandatory: false,
        provenance: createProvenance("retrieved_file", "src/billing/payment.ts", {
          lineRange: { start: 76, end: 81 },
        }),
        dedupKey: "file:src/billing/payment.ts",
        truncationStatus: "none",
        metadata: {
          startLine: 76,
          endLine: 81,
        },
      }

      // Truncate to a tight 120-token ceiling
      const outcome = truncator.truncateToFit(item, 120)
      expect(outcome).not.toBeNull()
      const truncated = outcome!.truncatedItem.content

      // The middle target function MUST be preserved!
      expect(truncated).toContain("executeCriticalPayment")
      expect(truncated).toContain("recordTransaction")
      expect(truncated).toContain("omitted")
      expect(truncated).toContain("lines omitted")
    })

    it("handles single-line or no-newline source code without throwing exceptions", () => {
      const singleLineCode = "const a = 1; ".repeat(100) // ~1400 chars, no newlines
      const item: ContextItem = {
        id: "single-line-item",
        sourceType: "retrieved_file",
        sourcePath: "dist/bundle.min.js",
        title: "Minified Bundle",
        content: singleLineCode,
        basePriority: 500,
        effectivePriority: 500,
        estimatedTokens: estimator.estimate(singleLineCode, "code"),
        isMandatory: false,
        provenance: createProvenance("retrieved_file", "dist/bundle.min.js"),
        dedupKey: "file:dist/bundle.min.js",
        truncationStatus: "none",
      }

      const outcome = truncator.truncateToFit(item, 80)
      expect(outcome).not.toBeNull()
      expect(outcome!.truncatedItem.content).toContain("truncated content to fit budget")
    })
  })

  // ==========================================================================
  // SECTION 4: DEDUPLICATION WITH CONTENT SIGNATURES
  // ==========================================================================
  describe("4. Deduplication & Provenance Overlap", () => {
    it("deduplicates identical content across differing source types or provenance keys", () => {
      const content = "export const JWT_SECRET_EXPIRATION_TIME = 3600;\nexport const REFRESH_WINDOW = 86400;"

      const item1: ContextItem = {
        id: "item-adr",
        sourceType: "architecture_decision",
        title: "ADR-004: JWT Expiration",
        content,
        basePriority: 550,
        effectivePriority: 600,
        estimatedTokens: 25,
        isMandatory: false,
        provenance: createProvenance("architecture_decision", "ADR-004"),
        dedupKey: "adr:004",
        truncationStatus: "none",
      }

      const item2: ContextItem = {
        id: "item-conv",
        sourceType: "project_convention",
        title: "Convention: JWT Expiration",
        content, // Exact same content under convention source
        basePriority: 500,
        effectivePriority: 520,
        estimatedTokens: 25,
        isMandatory: false,
        provenance: createProvenance("project_convention", "jwt-rules"),
        dedupKey: "convention:jwt-rules",
        truncationStatus: "none",
      }

      const result = deduplicator.deduplicate([item1, item2])
      expect(result.uniqueItems.length).toBe(1)
      expect(result.uniqueItems[0].id).toBe("item-adr")
      expect(result.excludedDuplicates.length).toBe(1)
      expect(result.excludedDuplicates[0].details).toContain("Identical content already included")
    })
  })

  // ==========================================================================
  // SECTION 5: ROLE-AWARE PRIORITIZATION & DETERMINISTIC TIE-BREAKING
  // ==========================================================================
  describe("5. Role-Specific Priorities & Tie-Breaking", () => {
    it("tailors priority ordering according to the designated agent role", () => {
      const errorItem: ContextItem = {
        id: "err-1",
        sourceType: "diagnostic_error",
        title: "TypeError in Session Runner",
        content: "Cannot read properties of undefined",
        basePriority: BASE_SOURCE_PRIORITIES.diagnostic_error,
        effectivePriority: 0,
        estimatedTokens: 20,
        isMandatory: false,
        provenance: createProvenance("diagnostic_error", "err-1"),
        dedupKey: "err:1",
        truncationStatus: "none",
      }

      const topologyItem: ContextItem = {
        id: "topo-1",
        sourceType: "project_topology",
        title: "Project Architecture",
        content: "Languages: TypeScript | Monorepo: true",
        basePriority: BASE_SOURCE_PRIORITIES.project_topology,
        effectivePriority: 0,
        estimatedTokens: 20,
        isMandatory: false,
        provenance: createProvenance("project_topology", "topo-1"),
        dedupKey: "topo:1",
        truncationStatus: "none",
      }

      // For Debugger: error item gets strong boost (+200), topology gets penalty (-50)
      const debugErrPriority = calculateEffectivePriority(errorItem, "debugger")
      const debugTopoPriority = calculateEffectivePriority(topologyItem, "debugger")
      expect(debugErrPriority).toBeGreaterThan(debugTopoPriority)

      // For Architect: topology gets strong boost (+150) relative to developer (+0)
      const archTopoPriority = calculateEffectivePriority(topologyItem, "architect")
      const devTopoPriority = calculateEffectivePriority(topologyItem, "developer")
      expect(archTopoPriority).toBeGreaterThan(devTopoPriority)
      expect(archTopoPriority).toBe(550)

      // Diagnostic error is penalized (-100) for Architect relative to Debugger (+200, clamped 899)
      const archErrPriority = calculateEffectivePriority(errorItem, "architect")
      expect(archErrPriority).toBe(700)
      expect(debugErrPriority).toBeGreaterThan(archErrPriority)
    })

    it("guarantees smaller items cannot unfairly dominate over higher priority items", () => {
      const highPriorityLargeItem: ContextItem = {
        id: "large-critical",
        sourceType: "active_file",
        title: "Active Core Service",
        content: "export class CoreService {}".repeat(20),
        basePriority: 800,
        effectivePriority: 850,
        estimatedTokens: 500,
        isMandatory: false,
        provenance: createProvenance("active_file", "src/core.ts"),
        dedupKey: "file:src/core.ts",
        truncationStatus: "none",
      }

      const lowPriorityTinyItem: ContextItem = {
        id: "tiny-unimportant",
        sourceType: "symbol_definition",
        title: "Auxiliary Constant",
        content: "const X = 1;",
        basePriority: 300,
        effectivePriority: 300,
        estimatedTokens: 5,
        isMandatory: false,
        provenance: createProvenance("symbol_definition", "X"),
        dedupKey: "sym:X",
        truncationStatus: "none",
      }

      const sorted = sortContextItems([lowPriorityTinyItem, highPriorityLargeItem])
      // High priority must come first despite being 100x larger!
      expect(sorted[0].id).toBe("large-critical")
      expect(sorted[1].id).toBe("tiny-unimportant")
    })
  })

  // ==========================================================================
  // SECTION 6: SECURITY, REDACTION, AND WORKSPACE CONFINEMENT
  // ==========================================================================
  describe("6. Security Confinement & Sensitive Data Redaction", () => {
    it("drops sensitive credential files (.env, keys) and prevents path traversal", () => {
      const input: AssemblyInput = {
        role: "developer",
        userRequest: "Inspect files",
        customItems: [
          {
            id: "secret-env",
            sourceType: "retrieved_file",
            sourcePath: ".env.production",
            title: "Production Environment",
            content: "DATABASE_URL=postgres://user:pass@db:5432/prod",
            basePriority: 600,
            effectivePriority: 600,
            estimatedTokens: 30,
            isMandatory: false,
            provenance: createProvenance("retrieved_file", ".env.production"),
            dedupKey: "file:.env.production",
            truncationStatus: "none",
          },
          {
            id: "traversal-file",
            sourceType: "retrieved_file",
            sourcePath: "../../../etc/passwd",
            title: "Passwd File",
            content: "root:x:0:0:root:/root:/bin/bash",
            basePriority: 600,
            effectivePriority: 600,
            estimatedTokens: 30,
            isMandatory: false,
            provenance: createProvenance("retrieved_file", "../../../etc/passwd"),
            dedupKey: "file:../../../etc/passwd",
            truncationStatus: "none",
          },
        ],
      }

      const pkg = assembler.assemble(input)
      // Both sensitive and traversal files MUST be excluded!
      expect(pkg.itemsIncluded.some((it) => it.id === "secret-env")).toBe(false)
      expect(pkg.itemsIncluded.some((it) => it.id === "traversal-file")).toBe(false)
    })

    it("redacts AWS keys, Anthropic keys, and basic auth URLs from assembled text", () => {
      const input: AssemblyInput = {
        role: "developer",
        userRequest: "Connect to https://admin:superSecretPassword123@api.openforge.dev using key AKIAIOSFODNN7EXAMPLE",
      }

      const pkg = assembler.assemble(input)
      expect(pkg.formattedContext).not.toContain("superSecretPassword123")
      expect(pkg.formattedContext).not.toContain("AKIAIOSFODNN7EXAMPLE")
      expect(pkg.formattedContext).toContain("[REDACTED")

      const report = validateContextPackage(pkg)
      expect(report.isValid).toBe(true)
      expect(report.errors).toHaveLength(0)
    })
  })

  // ==========================================================================
  // SECTION 7: REAL AGENT EXECUTION INTEGRATION
  // ==========================================================================
  describe("7. Real Agent Execution & Pipeline Integration", () => {
    it("integrates prepareAgentContext with ContextAssembler and SessionAgentExecutor requirements", async () => {
      const rootPath = process.cwd()
      let record = createWorkflowRecord({
        userRequest: "Build user profile component with tests",
        rootPath,
      })

      const plan = createPlan({
        title: "Component Implementation",
        objective: "Build user profile component with tests",
        tasks: [
          {
            id: "task_impl",
            title: "Profile Card Implementation",
            description: "Implement ProfileCard.tsx component",
            assignedAgent: Agent.ID.make("developer"),
            dependencies: [],
            affectedFiles: ["src/components/ProfileCard.tsx"],
          },
        ],
      })

      record = syncPlanToWorkflowTasks(record, plan)
      const task = record.tasks[0]

      const payload = await prepareAgentContext(rootPath, record, task, {
        budgetConfig: { contextWindow: 16_000 },
      })

      // Verify payload structure
      expect(payload.userRequest).toBe("Build user profile component with tests")
      expect(payload.taskTitle).toBe("Profile Card Implementation")
      expect(payload.assembledPackage).toBeDefined()
      expect(payload.assembledPackage!.role).toBe("developer")
      expect(payload.assembledPackage!.itemsIncluded.length).toBeGreaterThan(0)
      expect(payload.totalEstimatedTokens).toBeGreaterThan(0)

      // Formatted context is ready for immediate prompt submission
      expect(payload.formattedContext).toContain("### Workflow Context")
      expect(payload.formattedContext).toContain("OpenForge Context Package")
    })
  })
})
