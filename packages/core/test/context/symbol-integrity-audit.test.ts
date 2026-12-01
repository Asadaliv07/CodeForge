/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2.1 — Symbol Extraction Integrity & Correctness Audit Test Suite
 *
 * Verifies:
 * 1. Symbol identifier stability, determinism, and format compliance.
 * 2. Complete export extraction across all 14 declaration forms.
 * 3. Import resolution correctness, boundary escape prevention, and path alias handling.
 * 4. Hierarchical parent-child linking and non-promotion of internal local variables/callbacks.
 * 5. Query API filter correctness, fast-path safety, and SymbolIndex removal/update lifecycle.
 * 6. Parser robustness on empty, oversized, malformed, and sensitive files.
 */

import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import {
  parseSourceFile,
  extractSymbolsFromTopology,
  scanProjectTopology,
  SymbolIndex,
  findSymbols,
  findReferencingFiles,
} from "../../src/context/index.js"

describe("Phase 7.2.1 — Symbol Extraction Integrity & Correctness Audit", () => {
  const tempDirs: string[] = []

  async function createFixture(files: Record<string, string>): Promise<string> {
    const fixtureDir = path.join(os.tmpdir(), `openforge-sym-audit-${randomUUID()}`)
    await fs.mkdir(fixtureDir, { recursive: true })
    tempDirs.push(fixtureDir)

    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(fixtureDir, relPath)
      await fs.mkdir(path.dirname(fullPath), { recursive: true })
      await fs.writeFile(fullPath, content, "utf8")
    }

    return fixtureDir
  }

  afterEach(async () => {
    for (const dir of tempDirs) {
      try {
        await fs.rm(dir, { recursive: true, force: true })
      } catch {}
    }
    tempDirs.length = 0
  })

  // =========================================================================
  // 1. SYMBOL IDENTIFIER STABILITY & DETERMINISM
  // =========================================================================

  describe("Symbol Identifier Stability & Determinism", () => {
    it("guarantees deterministic, identical symbol IDs across repeated AST scans of the same file", () => {
      const source = `
        export interface UserConfig {
          id: string;
          active: boolean;
        }

        export class UserService {
          constructor(private config: UserConfig) {}
          public authenticate(token: string): boolean {
            return true;
          }
        }

        export function createService(cfg: UserConfig): UserService {
          return new UserService(cfg);
        }
      `

      const run1 = parseSourceFile({ relFilePath: "src/user.ts", content: source })
      const run2 = parseSourceFile({ relFilePath: "src/user.ts", content: source })

      expect(run1.symbols.length).toBe(run2.symbols.length)
      for (let i = 0; i < run1.symbols.length; i++) {
        expect(run1.symbols[i].id).toBe(run2.symbols[i].id)
        expect(run1.symbols[i].qualifiedName).toBe(run2.symbols[i].qualifiedName)
        expect(run1.symbols[i].kind).toBe(run2.symbols[i].kind)
      }
    })

    it("ensures identical symbol names across different files receive distinct, disambiguated symbol IDs", () => {
      const sourceA = `export class Logger { public log(): void {} }`
      const sourceB = `export class Logger { public log(): void {} }`

      const parsedA = parseSourceFile({ relFilePath: "src/service-a/logger.ts", content: sourceA })
      const parsedB = parseSourceFile({ relFilePath: "src/service-b/logger.ts", content: sourceB })

      const classA = parsedA.symbols.find((s) => s.kind === "class")!
      const classB = parsedB.symbols.find((s) => s.kind === "class")!

      expect(classA.name).toBe("Logger")
      expect(classB.name).toBe("Logger")
      expect(classA.id).toBe("src/service-a/logger.ts#Logger:class")
      expect(classB.id).toBe("src/service-b/logger.ts#Logger:class")
      expect(classA.id).not.toBe(classB.id)

      const methodA = parsedA.symbols.find((s) => s.kind === "method")!
      const methodB = parsedB.symbols.find((s) => s.kind === "method")!

      expect(methodA.id).toBe("src/service-a/logger.ts#Logger.log:method")
      expect(methodB.id).toBe("src/service-b/logger.ts#Logger.log:method")
      expect(methodA.id).not.toBe(methodB.id)
    })

    it("assigns deterministic sequence IDs for function overloads in the same file", () => {
      const source = `
        export function parse(input: string): string;
        export function parse(input: number): number;
        export function parse(input: any): any {
          return input;
        }
      `

      const parsed = parseSourceFile({ relFilePath: "src/parser.ts", content: source })
      const functions = parsed.symbols.filter((s) => s.name === "parse")

      expect(functions.length).toBe(3)
      expect(functions[0].id).toBe("src/parser.ts#parse:function")
      expect(functions[1].id).toBe("src/parser.ts#parse:function#2")
      expect(functions[2].id).toBe("src/parser.ts#parse:function#3")

      // Ensure every symbol ID is strictly unique
      const ids = new Set(parsed.symbols.map((s) => s.id))
      expect(ids.size).toBe(parsed.symbols.length)
    })

    it("assigns deterministic sequence IDs for method overloads within a class", () => {
      const source = `
        export class Converter {
          public convert(val: string): string;
          public convert(val: number): number;
          public convert(val: any): any {
            return val;
          }
        }
      `

      const parsed = parseSourceFile({ relFilePath: "src/converter.ts", content: source })
      const methods = parsed.symbols.filter((s) => s.name === "convert")

      expect(methods.length).toBe(3)
      expect(methods[0].id).toBe("src/converter.ts#Converter.convert:method")
      expect(methods[1].id).toBe("src/converter.ts#Converter.convert:method#2")
      expect(methods[2].id).toBe("src/converter.ts#Converter.convert:method#3")
    })

    it("retains identifier stability across file scanning order permutations in multi-file projects", async () => {
      const fixtureDir = await createFixture({
        "package.json": JSON.stringify({ name: "order-test", version: "1.0.0" }),
        "src/alpha.ts": `export class Alpha { public doAlpha(): string { return "a"; } }`,
        "src/beta.ts": `export class Beta { public doBeta(): string { return "b"; } }`,
        "src/gamma.ts": `export class Gamma { public doGamma(): string { return "g"; } }`,
      })

      const topology = await scanProjectTopology(fixtureDir)
      const index1 = await extractSymbolsFromTopology(topology)

      const alpha1 = index1.getSymbolById("src/alpha.ts#Alpha:class")
      const beta1 = index1.getSymbolById("src/beta.ts#Beta:class")
      const gamma1 = index1.getSymbolById("src/gamma.ts#Gamma:class")

      expect(alpha1).toBeDefined()
      expect(beta1).toBeDefined()
      expect(gamma1).toBeDefined()

      // Re-scan from individual files in reverse order
      const index2 = new SymbolIndex()
      const filesReverse = ["src/gamma.ts", "src/beta.ts", "src/alpha.ts"]
      for (const f of filesReverse) {
        const fullPath = path.join(fixtureDir, f)
        const content = await fs.readFile(fullPath, "utf8")
        const parsed = parseSourceFile({ relFilePath: f, content })
        index2.addFile(parsed)
      }

      const alpha2 = index2.getSymbolById("src/alpha.ts#Alpha:class")
      const beta2 = index2.getSymbolById("src/beta.ts#Beta:class")
      const gamma2 = index2.getSymbolById("src/gamma.ts#Gamma:class")

      expect(alpha2?.id).toBe(alpha1?.id)
      expect(beta2?.id).toBe(beta1?.id)
      expect(gamma2?.id).toBe(gamma1?.id)
    })
  })

  // =========================================================================
  // 2. EXPORT EXTRACTION CORRECTNESS (14 DECLARATION FORMS)
  // =========================================================================

  describe("Export Extraction Correctness", () => {
    it("extracts inline exported functions, classes, interfaces, type aliases, enums, and constants", () => {
      const source = `
        export function calculateSum(a: number, b: number): number { return a + b; }
        export class Engine { public start(): void {} }
        export interface EngineConfig { power: number; }
        export type EngineType = "v6" | "v8" | "electric";
        export enum EngineStatus { Stopped, Running }
        export const MAX_RPM = 8000;
      `

      const parsed = parseSourceFile({ relFilePath: "src/engine.ts", content: source })

      expect(parsed.exports.length).toBe(6)
      const names = parsed.exports.flatMap((e) => e.exportedSymbols.map((s) => s.name))
      expect(names).toContain("calculateSum")
      expect(names).toContain("Engine")
      expect(names).toContain("EngineConfig")
      expect(names).toContain("EngineType")
      expect(names).toContain("EngineStatus")
      expect(names).toContain("MAX_RPM")

      // Ensure symbols are marked isExported
      const symNames = parsed.symbols.filter((s) => s.isExported).map((s) => s.name)
      expect(symNames).toContain("calculateSum")
      expect(symNames).toContain("Engine")
      expect(symNames).toContain("EngineConfig")
      expect(symNames).toContain("EngineType")
      expect(symNames).toContain("EngineStatus")
      expect(symNames).toContain("MAX_RPM")
    })

    it("extracts inline exported destructuring variables", () => {
      const source = `
        const settings = { port: 3000, host: "localhost", debug: true };
        export const { port, host: serverHost } = settings;
      `

      const parsed = parseSourceFile({ relFilePath: "src/config.ts", content: source })

      expect(parsed.exports.length).toBe(1)
      const exportItems = parsed.exports[0].exportedSymbols
      expect(exportItems.length).toBe(2)
      expect(exportItems[0].name).toBe("port")
      expect(exportItems[1].name).toBe("serverHost")

      // Ensure destructuring symbols are extracted in symbols array
      const portSym = parsed.symbols.find((s) => s.name === "port")
      const hostSym = parsed.symbols.find((s) => s.name === "serverHost")
      expect(portSym).toBeDefined()
      expect(portSym?.isExported).toBe(true)
      expect(hostSym).toBeDefined()
      expect(hostSym?.isExported).toBe(true)
    })

    it("extracts named export clauses with local renaming", () => {
      const source = `
        const internalKey = "secret";
        function internalHelper() {}
        export { internalKey as publicKey, internalHelper as helper };
      `

      const parsed = parseSourceFile({ relFilePath: "src/auth.ts", content: source })

      expect(parsed.exports.length).toBe(1)
      const exp = parsed.exports[0]
      expect(exp.kind).toBe("named")
      expect(exp.exportedSymbols.length).toBe(2)
      expect(exp.exportedSymbols[0].name).toBe("publicKey")
      expect(exp.exportedSymbols[0].localName).toBe("internalKey")
      expect(exp.exportedSymbols[1].name).toBe("helper")
      expect(exp.exportedSymbols[1].localName).toBe("internalHelper")

      // Internal symbols should now be marked as exported
      const keySym = parsed.symbols.find((s) => s.name === "internalKey")
      const helperSym = parsed.symbols.find((s) => s.name === "internalHelper")
      expect(keySym?.isExported).toBe(true)
      expect(helperSym?.isExported).toBe(true)
    })

    it("extracts named and anonymous default function exports", () => {
      const namedDefaultSource = `export default function mainController() { return true; }`
      const parsedNamed = parseSourceFile({ relFilePath: "src/named.ts", content: namedDefaultSource })

      expect(parsedNamed.exports.length).toBe(1)
      expect(parsedNamed.exports[0].kind).toBe("default")
      expect(parsedNamed.exports[0].exportedSymbols[0].name).toBe("default")
      expect(parsedNamed.exports[0].exportedSymbols[0].localName).toBe("mainController")
      const namedSym = parsedNamed.symbols.find((s) => s.name === "mainController")
      expect(namedSym?.isDefaultExport).toBe(true)
      expect(namedSym?.isExported).toBe(true)

      const anonDefaultSource = `export default function(x: number) { return x * 2; }`
      const parsedAnon = parseSourceFile({ relFilePath: "src/anon.ts", content: anonDefaultSource })

      expect(parsedAnon.exports.length).toBe(1)
      expect(parsedAnon.exports[0].kind).toBe("default")
      expect(parsedAnon.exports[0].exportedSymbols[0].name).toBe("default")
      const anonSym = parsedAnon.symbols.find((s) => s.name === "default")
      expect(anonSym?.kind).toBe("function")
      expect(anonSym?.isDefaultExport).toBe(true)
      expect(anonSym?.isExported).toBe(true)
    })

    it("extracts named and anonymous default class exports", () => {
      const namedClassSource = `export default class AppRouter { navigate() {} }`
      const parsedNamed = parseSourceFile({ relFilePath: "src/router.ts", content: namedClassSource })

      expect(parsedNamed.exports.length).toBe(1)
      expect(parsedNamed.exports[0].kind).toBe("default")
      const routerSym = parsedNamed.symbols.find((s) => s.name === "AppRouter")
      expect(routerSym?.kind).toBe("class")
      expect(routerSym?.isDefaultExport).toBe(true)

      const anonClassSource = `export default class { render() {} }`
      const parsedAnon = parseSourceFile({ relFilePath: "src/anon-class.ts", content: anonClassSource })

      expect(parsedAnon.exports.length).toBe(1)
      expect(parsedAnon.exports[0].kind).toBe("default")
      const anonClassSym = parsedAnon.symbols.find((s) => s.name === "default")
      expect(anonClassSym?.kind).toBe("class")
      expect(anonClassSym?.isDefaultExport).toBe(true)
    })

    it("extracts default expression exports (literals, objects)", () => {
      const literalSource = `export default 42;`
      const parsedLiteral = parseSourceFile({ relFilePath: "src/val.ts", content: literalSource })

      expect(parsedLiteral.exports.length).toBe(1)
      expect(parsedLiteral.exports[0].kind).toBe("default")
      expect(parsedLiteral.exports[0].exportedSymbols[0].name).toBe("default")
      const litSym = parsedLiteral.symbols.find((s) => s.name === "default")
      expect(litSym?.kind).toBe("other")
      expect(litSym?.isDefaultExport).toBe(true)

      const objSource = `export default { timeoutMs: 5000, retries: 3 };`
      const parsedObj = parseSourceFile({ relFilePath: "src/obj.ts", content: objSource })

      expect(parsedObj.exports.length).toBe(1)
      expect(parsedObj.exports[0].kind).toBe("default")
      const objSym = parsedObj.symbols.find((s) => s.name === "default")
      expect(objSym?.kind).toBe("other")
      expect(objSym?.isDefaultExport).toBe(true)
    })

    it("extracts named and wildcard re-exports", () => {
      const source = `
        export { User, Role } from "./models";
        export * from "./constants";
        export * as ApiClient from "./client";
      `

      const parsed = parseSourceFile({ relFilePath: "src/index.ts", content: source })

      expect(parsed.exports.length).toBe(3)
      expect(parsed.exports[0].kind).toBe("re_export")
      expect(parsed.exports[0].reExportModuleSpecifier).toBe("./models")
      expect(parsed.exports[0].exportedSymbols.map((s) => s.name)).toEqual(["User", "Role"])

      expect(parsed.exports[1].kind).toBe("re_export_all")
      expect(parsed.exports[1].reExportModuleSpecifier).toBe("./constants")
      expect(parsed.exports[1].exportedSymbols[0].name).toBe("*")

      expect(parsed.exports[2].kind).toBe("re_export")
      expect(parsed.exports[2].reExportModuleSpecifier).toBe("./client")
      expect(parsed.exports[2].exportedSymbols[0].name).toBe("ApiClient")
    })
  })

  // =========================================================================
  // 3. IMPORT RESOLUTION CORRECTNESS & CONFINEMENT
  // =========================================================================

  describe("Import Resolution Correctness & Confinement", () => {
    it("resolves relative sibling and parent imports, including .mts and .cts files", () => {
      const knownFiles = new Set([
        "src/utils/math.ts",
        "src/utils/crypto.mts",
        "src/utils/logger.cts",
        "src/services/auth.ts",
      ])

      const source = `
        import { add } from "../utils/math";
        import { hash } from "../utils/crypto";
        import { log } from "../utils/logger";
      `

      const parsed = parseSourceFile({
        relFilePath: "src/services/auth.ts",
        content: source,
        resolutionContext: {
          sourceFilePath: "src/services/auth.ts",
          workspaceFiles: knownFiles,
        },
      })

      expect(parsed.imports.length).toBe(3)
      expect(parsed.imports[0].isResolved).toBe(true)
      expect(parsed.imports[0].resolvedPath).toBe("src/utils/math.ts")
      expect(parsed.imports[0].resolutionStatus).toBe("resolved_workspace")

      expect(parsed.imports[1].isResolved).toBe(true)
      expect(parsed.imports[1].resolvedPath).toBe("src/utils/crypto.mts")

      expect(parsed.imports[2].isResolved).toBe(true)
      expect(parsed.imports[2].resolvedPath).toBe("src/utils/logger.cts")
    })

    it("resolves directory index files correctly", () => {
      const knownFiles = new Set(["src/components/index.tsx", "src/app.tsx"])

      const source = `import { Button } from "./components";`
      const parsed = parseSourceFile({
        relFilePath: "src/app.tsx",
        content: source,
        resolutionContext: {
          sourceFilePath: "src/app.tsx",
          workspaceFiles: knownFiles,
        },
      })

      expect(parsed.imports[0].isResolved).toBe(true)
      expect(parsed.imports[0].resolvedPath).toBe("src/components/index.tsx")
      expect(parsed.imports[0].resolutionStatus).toBe("resolved_workspace")
    })

    it("categorizes TypeScript path aliases (@/*, ~/*) as unresolved, not external npm packages", () => {
      const source = `
        import { Button } from "@/components/Button";
        import { api } from "~/lib/api";
        import React from "react";
      `

      const parsed = parseSourceFile({
        relFilePath: "src/features/dashboard.tsx",
        content: source,
      })

      expect(parsed.imports.length).toBe(3)

      // Path alias @/ should be unresolved
      expect(parsed.imports[0].moduleSpecifier).toBe("@/components/Button")
      expect(parsed.imports[0].isResolved).toBe(false)
      expect(parsed.imports[0].resolutionStatus).toBe("unresolved")

      // Path alias ~/ should be unresolved
      expect(parsed.imports[1].moduleSpecifier).toBe("~/lib/api")
      expect(parsed.imports[1].isResolved).toBe(false)
      expect(parsed.imports[1].resolutionStatus).toBe("unresolved")

      // External package react should be external_package
      expect(parsed.imports[2].moduleSpecifier).toBe("react")
      expect(parsed.imports[2].isResolved).toBe(false)
      expect(parsed.imports[2].resolutionStatus).toBe("external_package")
    })

    it("strictly blocks import specifiers attempting to escape workspace via parent traversal", () => {
      const knownFiles = new Set(["src/index.ts"])

      const source = `
        import { secret } from "../../../../../etc/passwd";
        import { hostUtil } from "/absolute/system/path";
      `

      const parsed = parseSourceFile({
        relFilePath: "src/index.ts",
        content: source,
        resolutionContext: {
          sourceFilePath: "src/index.ts",
          workspaceFiles: knownFiles,
        },
      })

      expect(parsed.imports[0].isResolved).toBe(false)
      expect(parsed.imports[0].resolutionStatus).toBe("unresolved")
      expect(parsed.imports[0].resolvedPath).toBeUndefined()

      expect(parsed.imports[1].isResolved).toBe(false)
      expect(parsed.imports[1].resolutionStatus).toBe("unresolved")
      expect(parsed.imports[1].resolvedPath).toBeUndefined()
    })
  })

  // =========================================================================
  // 4. SYMBOL HIERARCHY & LOCAL VARIABLE CONFINEMENT
  // =========================================================================

  describe("Symbol Hierarchy & Local Variable Confinement", () => {
    it("preserves strict parent-child linking for classes, interfaces, and enums", () => {
      const source = `
        export enum Color { Red = "red", Green = "green" }

        export interface Shape {
          area(): number;
          perimeter: number;
        }

        export class Circle implements Shape {
          public perimeter: number;
          constructor(private radius: number) {
            this.perimeter = 2 * Math.PI * radius;
          }
          public area(): number {
            return Math.PI * this.radius * this.radius;
          }
          public get diameter(): number {
            return this.radius * 2;
          }
        }
      `

      const parsed = parseSourceFile({ relFilePath: "src/geometry.ts", content: source })

      const colorSym = parsed.symbols.find((s) => s.kind === "enum")!
      const shapeSym = parsed.symbols.find((s) => s.kind === "interface")!
      const circleSym = parsed.symbols.find((s) => s.kind === "class")!

      // Enum members
      const enumMembers = parsed.symbols.filter((s) => s.kind === "enum_member")
      expect(enumMembers.length).toBe(2)
      for (const m of enumMembers) {
        expect(m.parentId).toBe(colorSym.id)
      }

      // Interface members
      const ifaceMembers = parsed.symbols.filter((s) => s.parentId === shapeSym.id)
      expect(ifaceMembers.length).toBe(2)
      expect(ifaceMembers.map((s) => s.name)).toContain("area")
      expect(ifaceMembers.map((s) => s.name)).toContain("perimeter")

      // Class members
      const classMembers = parsed.symbols.filter((s) => s.parentId === circleSym.id)
      expect(classMembers.length).toBe(4) // constructor, perimeter, area, diameter
      const kinds = classMembers.map((s) => s.kind)
      expect(kinds).toContain("constructor")
      expect(kinds).toContain("property")
      expect(kinds).toContain("method")
      expect(kinds).toContain("accessor")
    })

    it("does not promote internal callbacks, local closures, or nested variables to top-level symbols", () => {
      const source = `
        export function processItems(items: number[]): number[] {
          const multiplier = 2;
          const square = (n: number) => n * n;
          function innerHelper(val: number) {
            return val + 1;
          }
          return items.map((x) => {
            const mapped = square(x) * multiplier;
            return innerHelper(mapped);
          });
        }
      `

      const parsed = parseSourceFile({ relFilePath: "src/process.ts", content: source })

      // Only processItems should be extracted as a top-level symbol
      expect(parsed.symbols.length).toBe(1)
      expect(parsed.symbols[0].name).toBe("processItems")
      expect(parsed.symbols[0].kind).toBe("function")

      // Ensure local identifiers are not in symbols
      const names = parsed.symbols.map((s) => s.name)
      expect(names).not.toContain("multiplier")
      expect(names).not.toContain("square")
      expect(names).not.toContain("innerHelper")
      expect(names).not.toContain("mapped")
    })
  })

  // =========================================================================
  // 5. QUERY APIS & SYMBOLINDEX REMOVAL / UPDATE LIFECYCLE
  // =========================================================================

  describe("Query APIs & SymbolIndex Lifecycle", () => {
    it("respects secondary filter criteria when id fast-path query is issued", () => {
      const index = new SymbolIndex()
      const source = `export class Router {}`
      const parsed = parseSourceFile({ relFilePath: "src/router.ts", content: source })
      index.addFile(parsed)

      // Query with matching id and matching kind
      const match = findSymbols(index, { id: "src/router.ts#Router:class", kind: "class" })
      expect(match.length).toBe(1)
      expect(match[0].name).toBe("Router")

      // Query with matching id but mismatching kind
      const mismatch = findSymbols(index, { id: "src/router.ts#Router:class", kind: "function" })
      expect(mismatch.length).toBe(0)

      // Query with matching id but mismatching filePath
      const fileMismatch = findSymbols(index, { id: "src/router.ts#Router:class", filePath: "src/other.ts" })
      expect(fileMismatch.length).toBe(0)
    })

    it("completely purges symbols, exports, imports, and reverse imports on removeFile", () => {
      const index = new SymbolIndex()

      const parsedA = parseSourceFile({
        relFilePath: "src/a.ts",
        content: `export class ServiceA { run() {} }`,
      })
      const parsedB = parseSourceFile({
        relFilePath: "src/b.ts",
        content: `import { ServiceA } from "./a"; export function useService() {}`,
        resolutionContext: {
          sourceFilePath: "src/b.ts",
          workspaceFiles: new Set(["src/a.ts", "src/b.ts"]),
        },
      })

      index.addFile(parsedA)
      index.addFile(parsedB)

      expect(index.getSymbolById("src/a.ts#ServiceA:class")).toBeDefined()
      expect(findReferencingFiles(index, "src/a.ts")).toEqual(["src/b.ts"])

      // Remove file B
      index.removeFile("src/b.ts")

      expect(index.getSymbolsByFilePath("src/b.ts")).toEqual([])
      expect(findReferencingFiles(index, "src/a.ts")).toEqual([])
      expect(index.getSymbolById("src/b.ts#useService:function")).toBeUndefined()

      // ServiceA in file A remains intact
      expect(index.getSymbolById("src/a.ts#ServiceA:class")).toBeDefined()
    })

    it("updates symbol index cleanly when a file is modified and re-added without stale remnants", () => {
      const index = new SymbolIndex()

      const v1 = parseSourceFile({
        relFilePath: "src/app.ts",
        content: `export function oldFunction() {}`,
      })
      index.addFile(v1)

      expect(index.getSymbolsByName("oldFunction").length).toBe(1)
      expect(index.getSymbolsByName("newFunction").length).toBe(0)

      const v2 = parseSourceFile({
        relFilePath: "src/app.ts",
        content: `export function newFunction() {}`,
      })
      index.addFile(v2)

      expect(index.getSymbolsByName("oldFunction").length).toBe(0)
      expect(index.getSymbolsByName("newFunction").length).toBe(1)
      expect(index.getSymbolsByFilePath("src/app.ts").length).toBe(1)
      expect(index.getSymbolsByFilePath("src/app.ts")[0].name).toBe("newFunction")
    })
  })

  // =========================================================================
  // 6. PARSER ROBUSTNESS & SECURITY
  // =========================================================================

  describe("Parser Robustness & Security", () => {
    it("handles empty source files gracefully with success status and zero symbols", () => {
      const parsed = parseSourceFile({ relFilePath: "src/empty.ts", content: "   \n\t  " })

      expect(parsed.status).toBe("success")
      expect(parsed.symbols.length).toBe(0)
      expect(parsed.imports.length).toBe(0)
      expect(parsed.exports.length).toBe(0)
      expect(parsed.stats.linesOfCode).toBe(0)
    })

    it("returns partial status and extracts valid symbols when source file contains syntax diagnostics", () => {
      const malformedSource = `
        export class ValidClass {
          public test(): void {}
        }
        function broken( { // missing closing paren and body
      `

      const parsed = parseSourceFile({ relFilePath: "src/broken.ts", content: malformedSource })

      expect(parsed.status).toBe("partial")
      expect(parsed.error).toBeDefined()
      expect(parsed.error).toContain("syntax diagnostics")
      // ValidClass should still have been extracted
      const validClass = parsed.symbols.find((s) => s.name === "ValidClass")
      expect(validClass).toBeDefined()
    })

    it("safely skips files exceeding the 2 MB safety ceiling with skipped_oversized status", () => {
      // 2.5 MB content string
      const oversizedContent = "const x = 1;\n".repeat(200_000)

      const parsed = parseSourceFile({
        relFilePath: "src/huge.ts",
        content: oversizedContent,
      })

      expect(parsed.status).toBe("skipped_oversized")
      expect(parsed.symbols.length).toBe(0)
      expect(parsed.error).toContain("exceeds maximum parse ceiling (2 MB)")
    })

    it("strictly excludes secret and credential files with skipped_excluded status", () => {
      const sensitiveFiles = [".env", ".env.local", "id_rsa", "secrets/secrets.json", "config/credentials.json"]

      for (const f of sensitiveFiles) {
        const parsed = parseSourceFile({
          relFilePath: f,
          content: 'SECRET_API_KEY="supersecret123"',
        })

        expect(parsed.status).toBe("skipped_excluded")
        expect(parsed.symbols.length).toBe(0)
        expect(parsed.error).toContain("credential/secret protection")
      }
    })

    it("parses TSX and JSX components with mixed markup seamlessly", () => {
      const tsxSource = `
        import React from "react";

        export interface CardProps {
          title: string;
          count?: number;
        }

        export const Card: React.FC<CardProps> = ({ title, count = 0 }) => {
          return (
            <div className="card-container">
              <h3>{title}</h3>
              <p>Count: {count}</p>
            </div>
          );
        };
      `

      const parsed = parseSourceFile({ relFilePath: "src/Card.tsx", content: tsxSource })

      expect(parsed.status).toBe("success")
      expect(parsed.language).toBe("TSX")
      expect(parsed.symbols.some((s) => s.name === "CardProps")).toBe(true)
      expect(parsed.symbols.some((s) => s.name === "Card")).toBe(true)
    })
  })
})
