/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Query Parser Unit Tests
 */

import { describe, expect, it } from "bun:test"
import { isProgrammingIdentifier, parseQuery, splitIdentifier } from "../../src/context/retrieval/query-parser.js"

describe("Phase 7.4 — Query Parser Unit Tests", () => {
  // =========================================================================
  // 1. IDENTIFIER SPLITTING
  // =========================================================================
  describe("Identifier Splitting", () => {
    it("splits camelCase identifiers correctly", () => {
      expect(splitIdentifier("userService")).toEqual(["user", "service"])
      expect(splitIdentifier("retryRequest")).toEqual(["retry", "request"])
      expect(splitIdentifier("validateSessionToken")).toEqual(["validate", "session", "token"])
    })

    it("splits PascalCase identifiers correctly", () => {
      expect(splitIdentifier("UserService")).toEqual(["user", "service"])
      expect(splitIdentifier("IncrementalIndexer")).toEqual(["incremental", "indexer"])
      expect(splitIdentifier("ContextDatabaseService")).toEqual(["context", "database", "service"])
    })

    it("handles consecutive uppercase letters (acronyms)", () => {
      expect(splitIdentifier("XMLParser")).toEqual(["xml", "parser"])
      expect(splitIdentifier("HTMLParser")).toEqual(["html", "parser"])
      expect(splitIdentifier("getJSONData")).toEqual(["get", "json", "data"])
    })

    it("splits snake_case and SCREAMING_SNAKE_CASE", () => {
      expect(splitIdentifier("user_by_id")).toEqual(["user", "by", "id"])
      expect(splitIdentifier("MAX_RETRY_COUNT")).toEqual(["max", "retry", "count"])
      expect(splitIdentifier("auth_token_validator")).toEqual(["auth", "token", "validator"])
    })

    it("splits kebab-case and dot-separated names", () => {
      expect(splitIdentifier("auth-service")).toEqual(["user", "service"].length > 0 ? ["auth", "service"] : [])
      expect(splitIdentifier("user.service.ts")).toEqual(["user", "service", "ts"])
    })

    it("handles numbers embedded in identifiers", () => {
      expect(splitIdentifier("modelV2")).toEqual(["model", "v2"])
      expect(splitIdentifier("migration001")).toEqual(["migration001"])
    })

    it("handles empty or degenerate strings gracefully", () => {
      expect(splitIdentifier("")).toEqual([])
      expect(splitIdentifier("   ")).toEqual([])
      expect(splitIdentifier(null as any)).toEqual([])
    })
  })

  // =========================================================================
  // 2. IDENTIFIER DETECTION
  // =========================================================================
  describe("Programming Identifier Validation", () => {
    it("recognizes valid identifiers", () => {
      expect(isProgrammingIdentifier("foo")).toBe(true)
      expect(isProgrammingIdentifier("UserService")).toBe(true)
      expect(isProgrammingIdentifier("_privateVar")).toBe(true)
      expect(isProgrammingIdentifier("$special")).toBe(true)
      expect(isProgrammingIdentifier("MAX_COUNT")).toBe(true)
    })

    it("rejects non-identifiers", () => {
      expect(isProgrammingIdentifier("123abc")).toBe(false)
      expect(isProgrammingIdentifier("user service")).toBe(false)
      expect(isProgrammingIdentifier("path/to/file")).toBe(false)
      expect(isProgrammingIdentifier("foo-bar")).toBe(false)
      expect(isProgrammingIdentifier("")).toBe(false)
    })
  })

  // =========================================================================
  // 3. FULL QUERY PARSING & INTENT CLASSIFICATION
  // =========================================================================
  describe("Query Parsing & Intent Classification", () => {
    it("classifies single identifier as exact_symbol intent", () => {
      const q = parseQuery("UserService")
      expect(q.intent).toBe("exact_symbol")
      expect(q.isExactIdentifier).toBe(true)
      expect(q.identifiers).toEqual(["UserService"])
      expect(q.subwords).toContain("user")
      expect(q.subwords).toContain("service")
    })

    it("extracts paths and extensions with path intent", () => {
      const q = parseQuery("src/auth/service.ts")
      expect(q.intent).toBe("path")
      expect(q.paths).toContain("src/auth/service.ts")
      expect(q.extensions).toContain(".ts")
      expect(q.identifiers).toContain("service")
    })

    it("extracts quoted phrases", () => {
      const q = parseQuery('find "session token" in auth')
      expect(q.phrases).toContain("session token")
      expect(q.subwords).toContain("session")
      expect(q.subwords).toContain("token")
    })

    it("identifies error message queries", () => {
      const q = parseQuery("Error: ENOENT cannot find file")
      expect(q.intent).toBe("error_message")
      expect(q.subwords).toContain("enoent")
    })

    it("identifies structural test queries", () => {
      const q = parseQuery("find tests for auth service")
      expect(q.intent).toBe("structural")
      expect(q.keywords).toContain("tests")
      expect(q.subwords).toContain("auth")
      expect(q.subwords).toContain("service")
    })

    it("identifies conceptual natural language queries", () => {
      const q = parseQuery("Where is authentication handled?")
      expect(q.intent).toBe("conceptual")
      expect(q.subwords).toContain("authentication")
      expect(q.subwords).toContain("handled")
    })

    it("maps keywords to target SymbolKinds", () => {
      const q = parseQuery("function calculateHash in crypto")
      expect(q.keywords).toContain("function")
      expect(q.targetKinds).toContain("function")
      expect(q.identifiers).toContain("calculateHash")
      expect(q.subwords).toContain("calculate")
      expect(q.subwords).toContain("hash")
    })

    it("handles empty and whitespace queries gracefully", () => {
      const q = parseQuery("   ")
      expect(q.rawQuery).toBe("")
      expect(q.identifiers).toHaveLength(0)
      expect(q.subwords).toHaveLength(0)
      expect(q.isExactIdentifier).toBe(false)
    })

    it("handles malformed queries with special symbols safely", () => {
      const q = parseQuery("!!@#$%^&*()_+{}|:<>?~")
      expect(q.rawQuery).toBe("!!@#$%^&*()_+{}|:<>?~")
      expect(q.identifiers).toHaveLength(0)
      expect(q.intent).toBe("general")
    })
  })
})
