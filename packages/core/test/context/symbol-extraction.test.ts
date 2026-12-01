/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — AST-Based Symbol Extraction Test Suite
 *
 * Validates all 30 required scenarios + Effect service integration.
 */

import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { Effect } from "effect"
import {
  parseSourceFile,
  extractSymbolsFromFile,
  extractSymbolsFromTopology,
  scanProjectTopology,
  SymbolIndex,
  findSymbols,
  getSymbolById,
  getSymbolsByName,
  getSymbolsByFilePath,
  getSymbolsByKind,
  getExportedSymbols,
  getChildSymbols,
  getFileImports,
  getFileExports,
  findReferencingFiles,
  SymbolExtractor,
} from "../../src/context/index.js"

describe("Phase 7.2 — Code Structure & Symbol Extraction Engine", () => {
  let tempDirs: string[] = []

  async function createFixture(files: Record<string, string>): Promise<string> {
    const fixtureDir = path.join(os.tmpdir(), `openforge-sym-${randomUUID()}`)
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
    for (const d of tempDirs) {
      try {
        await fs.rm(d, { recursive: true, force: true })
      } catch {}
    }
    tempDirs = []
  })

  // 1. Simple TypeScript functions
  it("Scenario 1: extracts named TypeScript functions with parameters, return type, and docstrings", () => {
    const code = `
/**
 * Adds two numbers together.
 * @param a First number
 * @param b Second number
 */
export function add(a: number, b: number): number {
  return a + b;
}

async function fetchUser(id: string): Promise<User> {
  return { id };
}
`
    const result = parseSourceFile({ relFilePath: "src/math.ts", content: code })
    expect(result.status).toBe("success")
    expect(result.symbols.length).toBe(2)

    const addFn = result.symbols.find((s) => s.name === "add")!
    expect(addFn).toBeDefined()
    expect(addFn.kind).toBe("function")
    expect(addFn.qualifiedName).toBe("add")
    expect(addFn.isExported).toBe(true)
    expect(addFn.isAsync).toBe(false)
    expect(addFn.signature).toBe("(a: number, b: number): number")
    expect(addFn.docComment).toContain("Adds two numbers together.")
    expect(addFn.location.startLine).toBe(7)

    const fetchFn = result.symbols.find((s) => s.name === "fetchUser")!
    expect(fetchFn).toBeDefined()
    expect(fetchFn.isExported).toBe(false)
    expect(fetchFn.isAsync).toBe(true)
    expect(fetchFn.signature).toBe("(id: string): Promise<User>")
  })

  // 2. Classes with methods
  it("Scenario 2: extracts classes and hierarchical methods with visibility, static, and abstract flags", () => {
    const code = `
export abstract class BaseService {
  public abstract initialize(): Promise<void>;
}

export class UserService extends BaseService {
  private cache: Map<string, any>;
  public static readonly VERSION = "1.0.0";

  /** Authenticates user with credentials */
  public async authenticate(username: string, pass: string): Promise<boolean> {
    return true;
  }

  protected cleanup(): void {}
  #privateHelper(): void {}
}
`
    const result = parseSourceFile({ relFilePath: "src/service.ts", content: code })
    expect(result.symbols.length).toBe(8) // BaseService, initialize, UserService, cache, VERSION, authenticate, cleanup, #privateHelper

    const userClass = result.symbols.find((s) => s.name === "UserService")!
    expect(userClass.kind).toBe("class")
    expect(userClass.isExported).toBe(true)

    const authMethod = result.symbols.find((s) => s.name === "authenticate")!
    expect(authMethod.kind).toBe("method")
    expect(authMethod.qualifiedName).toBe("UserService.authenticate")
    expect(authMethod.parentId).toBe(userClass.id)
    expect(authMethod.visibility).toBe("public")
    expect(authMethod.isAsync).toBe(true)
    expect(authMethod.docComment).toBe("Authenticates user with credentials")

    const versionProp = result.symbols.find((s) => s.name === "VERSION")!
    expect(versionProp.kind).toBe("property")
    expect(versionProp.isStatic).toBe(true)

    const cleanupMethod = result.symbols.find((s) => s.name === "cleanup")!
    expect(cleanupMethod.visibility).toBe("protected")

    const privMethod = result.symbols.find((s) => s.name === "#privateHelper")!
    expect(privMethod.visibility).toBe("private")
  })

  // 3. Constructors
  it("Scenario 3: extracts constructors with parameter signatures and parent class linking", () => {
    const code = `
export class Client {
  /** Creates new client instance */
  constructor(private readonly apiKey: string, timeoutMs: number = 5000) {}
}
`
    const result = parseSourceFile({ relFilePath: "src/client.ts", content: code })
    const ctor = result.symbols.find((s) => s.kind === "constructor")!
    expect(ctor).toBeDefined()
    expect(ctor.name).toBe("constructor")
    expect(ctor.qualifiedName).toBe("Client.constructor")
    expect(ctor.parentId).toBe("src/client.ts#Client:class")
    expect(ctor.signature).toBe("(private readonly apiKey: string, timeoutMs: number = 5000)")
    expect(ctor.docComment).toBe("Creates new client instance")
  })

  // 4. Interfaces
  it("Scenario 4: extracts interfaces with property signatures and method signatures", () => {
    const code = `
/** User entity definition */
export interface User {
  id: string;
  name?: string;
  getPermissions(): string[];
}
`
    const result = parseSourceFile({ relFilePath: "src/types.ts", content: code })
    const iface = result.symbols.find((s) => s.name === "User")!
    expect(iface.kind).toBe("interface")
    expect(iface.isExported).toBe(true)
    expect(iface.docComment).toBe("User entity definition")

    const idProp = result.symbols.find((s) => s.name === "id")!
    expect(idProp.kind).toBe("property")
    expect(idProp.parentId).toBe(iface.id)
    expect(idProp.signature).toBe(": string")

    const permMethod = result.symbols.find((s) => s.name === "getPermissions")!
    expect(permMethod.kind).toBe("method")
    expect(permMethod.parentId).toBe(iface.id)
    expect(permMethod.signature).toBe("(): string[]")
  })

  // 5. Type aliases
  it("Scenario 5: extracts type alias declarations", () => {
    const code = `
export type ID = string | number;
type Callback<T> = (err: Error | null, result: T) => void;
`
    const result = parseSourceFile({ relFilePath: "src/alias.ts", content: code })
    expect(result.symbols.length).toBe(2)

    const idType = result.symbols.find((s) => s.name === "ID")!
    expect(idType.kind).toBe("type_alias")
    expect(idType.isExported).toBe(true)

    const cbType = result.symbols.find((s) => s.name === "Callback")!
    expect(cbType.kind).toBe("type_alias")
    expect(cbType.isExported).toBe(false)
  })

  // 6. Enums
  it("Scenario 6: extracts enums and individual enum members with qualified names", () => {
    const code = `
export enum LogLevel {
  Debug = 0,
  Info = 1,
  Warn = 2,
  Error = 3,
}
`
    const result = parseSourceFile({ relFilePath: "src/log.ts", content: code })
    expect(result.symbols.length).toBe(5) // Enum + 4 members

    const logEnum = result.symbols.find((s) => s.kind === "enum")!
    expect(logEnum.name).toBe("LogLevel")
    expect(logEnum.isExported).toBe(true)

    const errorMem = result.symbols.find((s) => s.name === "Error")!
    expect(errorMem.kind).toBe("enum_member")
    expect(errorMem.qualifiedName).toBe("LogLevel.Error")
    expect(errorMem.parentId).toBe(logEnum.id)
  })

  // 7. Exported and non-exported declarations
  it("Scenario 7: accurately differentiates exported vs internal declarations", () => {
    const code = `
const SECRET_KEY = "internal";
export const PUBLIC_KEY = "public";

function internalHelper() {}
export function publicApi() {}
`
    const result = parseSourceFile({ relFilePath: "src/keys.ts", content: code })
    const secret = result.symbols.find((s) => s.name === "SECRET_KEY")!
    const pub = result.symbols.find((s) => s.name === "PUBLIC_KEY")!
    const helper = result.symbols.find((s) => s.name === "internalHelper")!
    const api = result.symbols.find((s) => s.name === "publicApi")!

    expect(secret.isExported).toBe(false)
    expect(pub.isExported).toBe(true)
    expect(helper.isExported).toBe(false)
    expect(api.isExported).toBe(true)
  })

  // 8. Default exports
  it("Scenario 8: tracks default export status on declarations and export assignments", () => {
    const code = `
export default class AppRouter {
  public start(): void {}
}
`
    const result = parseSourceFile({ relFilePath: "src/router.ts", content: code })
    const router = result.symbols.find((s) => s.name === "AppRouter")!
    expect(router.isExported).toBe(true)
    expect(router.isDefaultExport).toBe(true)
  })

  // 9. Named exports
  it("Scenario 9: detects symbols exported via trailing export statement", () => {
    const code = `
function createServer() {}
const PORT = 3000;

export { createServer, PORT as ServerPort };
`
    const result = parseSourceFile({ relFilePath: "src/server.ts", content: code })
    const fn = result.symbols.find((s) => s.name === "createServer")!
    const port = result.symbols.find((s) => s.name === "PORT")!

    expect(fn.isExported).toBe(true)
    expect(port.isExported).toBe(true)
    expect(result.exports.length).toBe(1)
    expect(result.exports[0].exportedSymbols.some((e) => e.name === "ServerPort" && e.localName === "PORT")).toBe(true)
  })

  // 10. Re-exports
  it("Scenario 10: extracts re-export declarations (named and wildcard)", () => {
    const code = `
export * from "./components";
export { Button, Input as TextInput } from "./ui";
export type { Theme } from "./theme";
`
    const result = parseSourceFile({ relFilePath: "src/index.ts", content: code })
    expect(result.exports.length).toBe(3)

    const allExp = result.exports.find((e) => e.kind === "re_export_all")!
    expect(allExp.reExportModuleSpecifier).toBe("./components")

    const namedReExp = result.exports.find((e) => e.reExportModuleSpecifier === "./ui")!
    expect(namedReExp.exportedSymbols.some((s) => s.name === "TextInput" && s.localName === "Input")).toBe(true)

    const typeReExp = result.exports.find((e) => e.isTypeOnly)!
    expect(typeReExp.exportedSymbols[0].name).toBe("Theme")
  })

  // 11. Aliased imports
  it("Scenario 11: extracts aliased import specifiers", () => {
    const code = `import { debounce as throttle, memo } from "lodash";`
    const result = parseSourceFile({ relFilePath: "src/app.ts", content: code })
    expect(result.imports.length).toBe(1)
    const imp = result.imports[0]
    expect(imp.moduleSpecifier).toBe("lodash")
    expect(imp.importedSymbols).toEqual([
      { name: "debounce", alias: "throttle", isTypeOnly: false },
      { name: "memo", alias: undefined, isTypeOnly: false },
    ])
  })

  // 12. Type-only imports
  it("Scenario 12: detects type-only import clauses and inline type specifiers", () => {
    const code = `
import type { Request, Response } from "express";
import { type User, getUser } from "./db";
`
    const result = parseSourceFile({ relFilePath: "src/routes.ts", content: code })
    expect(result.imports.length).toBe(2)

    const expressImp = result.imports[0]
    expect(expressImp.isTypeOnly).toBe(true)
    expect(expressImp.kind).toBe("type_only")

    const dbImp = result.imports[1]
    expect(dbImp.isTypeOnly).toBe(false)
    expect(dbImp.importedSymbols.find((s) => s.name === "User")?.isTypeOnly).toBe(true)
    expect(dbImp.importedSymbols.find((s) => s.name === "getUser")?.isTypeOnly).toBe(false)
  })

  // 13. Namespace imports
  it("Scenario 13: extracts namespace wildcard imports", () => {
    const code = `import * as path from "node:path";`
    const result = parseSourceFile({ relFilePath: "src/file.ts", content: code })
    expect(result.imports.length).toBe(1)
    const imp = result.imports[0]
    expect(imp.kind).toBe("namespace")
    expect(imp.importedSymbols[0]).toEqual({ name: "*", alias: "path", isTypeOnly: false })
  })

  // 14. Nested classes or namespaces
  it("Scenario 14: extracts nested namespaces and classes with hierarchical parentId", () => {
    const code = `
export namespace System {
  export class Kernel {
    public boot(): void {}
  }
}
`
    const result = parseSourceFile({ relFilePath: "src/kernel.ts", content: code })
    expect(result.symbols.length).toBe(3) // System, System.Kernel, System.Kernel.boot

    const ns = result.symbols.find((s) => s.name === "System")!
    expect(ns.kind).toBe("namespace")

    const kernel = result.symbols.find((s) => s.name === "Kernel")!
    expect(kernel.parentId).toBe(ns.id)
    expect(kernel.qualifiedName).toBe("System.Kernel")

    const boot = result.symbols.find((s) => s.name === "boot")!
    expect(boot.parentId).toBe(kernel.id)
    expect(boot.qualifiedName).toBe("System.Kernel.boot")
  })

  // 15. JSX/TSX
  it("Scenario 15: parses TSX/JSX components without syntax errors", () => {
    const code = `
import React from "react";

export interface ButtonProps {
  label: string;
}

export const ActionButton: React.FC<ButtonProps> = ({ label }) => {
  return <button className="btn">{label}</button>;
};
`
    const result = parseSourceFile({ relFilePath: "src/Button.tsx", content: code })
    expect(result.status).toBe("success")
    expect(result.language).toBe("TSX")

    const btn = result.symbols.find((s) => s.name === "ActionButton")!
    expect(btn).toBeDefined()
    expect(btn.kind).toBe("function")
    expect(btn.isExported).toBe(true)
  })

  // 16. JavaScript files
  it("Scenario 16: parses plain JavaScript files (.js, .mjs)", () => {
    const code = `
function calculateTax(subtotal) {
  return subtotal * 0.08;
}

export { calculateTax };
`
    const result = parseSourceFile({ relFilePath: "src/tax.js", content: code })
    expect(result.status).toBe("success")
    expect(result.language).toBe("JavaScript")
    const fn = result.symbols.find((s) => s.name === "calculateTax")!
    expect(fn.kind).toBe("function")
    expect(fn.isExported).toBe(true)
  })

  // 17. Arrow functions
  it("Scenario 17: treats assigned arrow functions as function symbols", () => {
    const code = `
export const computeHash = async (data: string): Promise<string> => {
  return "hash";
};
`
    const result = parseSourceFile({ relFilePath: "src/hash.ts", content: code })
    const fn = result.symbols.find((s) => s.name === "computeHash")!
    expect(fn).toBeDefined()
    expect(fn.kind).toBe("function")
    expect(fn.isAsync).toBe(true)
    expect(fn.signature).toBe("(data: string): Promise<string>")
  })

  // 18. Duplicate symbol names in different files
  it("Scenario 18: handles duplicate symbol names across different files cleanly in SymbolIndex", () => {
    const index = new SymbolIndex()

    const fileA = parseSourceFile({
      relFilePath: "packages/a/service.ts",
      content: "export class Service { public run(): void {} }",
    })
    const fileB = parseSourceFile({
      relFilePath: "packages/b/service.ts",
      content: "export class Service { public execute(): void {} }",
    })

    index.addFile(fileA)
    index.addFile(fileB)

    const matches = index.getSymbolsByName("Service")
    expect(matches.length).toBe(2)
    expect(matches.some((s) => s.location.filePath === "packages/a/service.ts")).toBe(true)
    expect(matches.some((s) => s.location.filePath === "packages/b/service.ts")).toBe(true)

    // IDs are distinct and stable
    expect(matches[0].id).not.toBe(matches[1].id)
  })

  // 19. Malformed source
  it("Scenario 19: parses malformed source gracefully without throwing errors", () => {
    const malformed = `
export function broken(a: number
class Incomplete {
`
    const result = parseSourceFile({ relFilePath: "src/broken.ts", content: malformed })
    // Must not throw, status marked partial due to syntax diagnostics
    expect(result.status).toBe("partial")
    expect(result.error).toContain("syntax diagnostics")
  })

  // 20. Empty source files
  it("Scenario 20: handles empty source files with success status and zero symbols", () => {
    const result = parseSourceFile({ relFilePath: "src/empty.ts", content: "   \n\n  " })
    expect(result.status).toBe("success")
    expect(result.symbols.length).toBe(0)
    expect(result.stats.symbolCount).toBe(0)
  })

  // 21. Unsupported language files
  it("Scenario 21: returns explicit unsupported_language status for non-TS/JS files", () => {
    const pythonCode = "def hello():\n    print('hello')\n"
    const result = parseSourceFile({ relFilePath: "scripts/setup.py", content: pythonCode })

    expect(result.status).toBe("unsupported_language")
    expect(result.language).toBe("Python")
    expect(result.symbols.length).toBe(0)
    expect(result.error).toContain("does not have an active AST parser")
  })

  // 22. Large source files
  it("Scenario 22: parses large source files safely within memory and execution bounds", () => {
    // Generate a file with 100 classes, each with 5 methods = 600 symbols
    const lines: string[] = []
    for (let c = 0; c < 100; c++) {
      lines.push(`export class Entity_${c} {`)
      for (let m = 0; m < 5; m++) {
        lines.push(`  public method_${c}_${m}(): number { return ${m}; }`)
      }
      lines.push(`}`)
    }
    const largeContent = lines.join("\n")

    const start = performance.now()
    const result = parseSourceFile({ relFilePath: "src/large.ts", content: largeContent })
    const elapsed = performance.now() - start

    expect(result.status).toBe("success")
    expect(result.symbols.length).toBe(600)
    expect(elapsed).toBeLessThan(500) // Fast execution under 500ms
  })

  // 23. Workspace package boundaries
  it("Scenario 23: maps symbols across workspace packages with Phase 7.1 topology integration", async () => {
    const fixtureDir = await createFixture({
      "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
      "packages/core/src/index.ts": 'export const CORE_VERSION = "1.0.0";',
      "packages/app/src/index.ts": 'import { CORE_VERSION } from "@repo/core"; export function start() {}',
      "packages/core/package.json": JSON.stringify({ name: "@repo/core", version: "1.0.0" }),
      "packages/app/package.json": JSON.stringify({ name: "@repo/app", dependencies: { "@repo/core": "workspace:*" } }),
    })

    const topology = await scanProjectTopology(fixtureDir)
    const index = await extractSymbolsFromTopology(topology)

    const stats = index.getStats()
    expect(stats.totalFiles).toBe(2)
    expect(stats.totalSymbols).toBe(2)

    const coreSymbol = index.getSymbolsByName("CORE_VERSION")[0]
    expect(coreSymbol).toBeDefined()
    expect(coreSymbol.location.filePath).toBe("packages/core/src/index.ts")

    const appSymbol = index.getSymbolsByName("start")[0]
    expect(appSymbol).toBeDefined()
    expect(appSymbol.location.filePath).toBe("packages/app/src/index.ts")
  })

  // 24. Relative import resolution
  it("Scenario 24: resolves relative imports to workspace file targets", () => {
    const code = `
import { helper } from "./utils";
import { Config } from "../config/settings";
`
    const resolutionContext = {
      sourceFilePath: "src/services/user.ts",
      workspaceFiles: new Set(["src/services/user.ts", "src/services/utils.ts", "src/config/settings.ts"]),
    }

    const result = parseSourceFile({
      relFilePath: "src/services/user.ts",
      content: code,
      resolutionContext,
    })

    const utilsImp = result.imports.find((i) => i.moduleSpecifier === "./utils")!
    expect(utilsImp.isResolved).toBe(true)
    expect(utilsImp.resolvedPath).toBe("src/services/utils.ts")
    expect(utilsImp.resolutionStatus).toBe("resolved_workspace")

    const cfgImp = result.imports.find((i) => i.moduleSpecifier === "../config/settings")!
    expect(cfgImp.isResolved).toBe(true)
    expect(cfgImp.resolvedPath).toBe("src/config/settings.ts")
  })

  // 25. Unresolved imports
  it("Scenario 25: explicitly flags unresolvable relative imports without false resolution claims", () => {
    const code = `import { missing } from "./non-existent-module";`
    const resolutionContext = {
      sourceFilePath: "src/app.ts",
      workspaceFiles: new Set(["src/app.ts", "src/valid.ts"]),
    }

    const result = parseSourceFile({
      relFilePath: "src/app.ts",
      content: code,
      resolutionContext,
    })

    const imp = result.imports[0]
    expect(imp.isResolved).toBe(false)
    expect(imp.resolvedPath).toBeUndefined()
    expect(imp.resolutionStatus).toBe("unresolved")
  })

  // 26. Secret-file exclusion
  it("Scenario 26: strictly excludes secret and credential files from AST parsing", () => {
    const secretFiles = [".env", ".env.local", ".env.production", "credentials.json", "id_rsa", "server.key"]

    for (const secret of secretFiles) {
      const result = parseSourceFile({
        relFilePath: secret,
        content: "API_KEY=super-secret-123",
      })
      expect(result.status).toBe("skipped_excluded")
      expect(result.symbols.length).toBe(0)
      expect(result.error).toContain("security policy")
    }
  })

  // 27. Symlink escape rejection
  it("Scenario 27: drops symlinked source files that escape the workspace boundary", async () => {
    const outsideDir = path.join(os.tmpdir(), `openforge-ext-sym-${randomUUID()}`)
    await fs.mkdir(outsideDir, { recursive: true })
    tempDirs.push(outsideDir)
    await fs.writeFile(path.join(outsideDir, "secret.ts"), "export const ESCAPED = 123;", "utf8")

    const fixtureDir = await createFixture({
      "src/index.ts": "export const LOCAL = true;",
    })

    // Create escaping symlink inside fixture
    await fs.symlink(outsideDir, path.join(fixtureDir, "src/escaped-link"))

    const topology = await scanProjectTopology(fixtureDir)
    const index = await extractSymbolsFromTopology(topology)

    // Only local files indexed; escaped symlink rejected by topology scanner
    expect(index.getSymbolsByName("ESCAPED").length).toBe(0)
    expect(index.getSymbolsByName("LOCAL").length).toBe(1)
  })

  // 28. Deterministic results
  it("Scenario 28: guarantees deterministic ordering and identical symbol extraction across multiple runs", () => {
    const code = `
export const z = 1;
export const a = 2;
export function m() {}
export class B {}
`
    const run1 = parseSourceFile({ relFilePath: "src/det.ts", content: code })
    const run2 = parseSourceFile({ relFilePath: "src/det.ts", content: code })

    expect(run1.symbols).toEqual(run2.symbols)
  })

  // 29. Stable symbol identifiers
  it("Scenario 29: produces stable, format-compliant symbol identifiers", () => {
    const code = `
export class AuthService {
  public verifyToken(): boolean { return true; }
}
`
    const result = parseSourceFile({ relFilePath: "src/auth.ts", content: code })
    const cls = result.symbols.find((s) => s.name === "AuthService")!
    const method = result.symbols.find((s) => s.name === "verifyToken")!

    expect(cls.id).toBe("src/auth.ts#AuthService:class")
    expect(method.id).toBe("src/auth.ts#AuthService.verifyToken:method")
  })

  // 30. Query API behavior
  it("Scenario 30: supports comprehensive queries by name, file, kind, export status, and parentId", async () => {
    const index = new SymbolIndex()
    const file1 = parseSourceFile({
      relFilePath: "src/math.ts",
      content: `
export function add(a: number, b: number): number { return a + b; }
export function sub(a: number, b: number): number { return a - b; }
function internalHelper(): void {}
`,
    })
    const file2 = parseSourceFile({
      relFilePath: "src/controller.ts",
      content: `
import { add } from "./math";
export class MathController {
  public handle(): void {}
}
`,
      resolutionContext: {
        sourceFilePath: "src/controller.ts",
        workspaceFiles: new Set(["src/math.ts", "src/controller.ts"]),
      },
    })

    index.addFile(file1)
    index.addFile(file2)

    // Lookup by ID
    expect(getSymbolById(index, "src/math.ts#add:function")).toBeDefined()

    // Lookup by Name
    expect(getSymbolsByName(index, "add").length).toBe(1)

    // Lookup by File Path
    expect(getSymbolsByFilePath(index, "src/math.ts").length).toBe(3)

    // Lookup by Kind
    expect(getSymbolsByKind(index, "class").length).toBe(1)
    expect(getSymbolsByKind(index, "function").length).toBe(3)

    // Lookup Exported Symbols
    expect(getExportedSymbols(index, "src/math.ts").length).toBe(2)

    // Child Symbols
    const ctrlClass = index.getSymbolsByName("MathController")[0]
    expect(getChildSymbols(index, ctrlClass.id).length).toBe(1)

    // Reverse imports
    expect(findReferencingFiles(index, "src/math.ts")).toEqual(["src/controller.ts"])

    // File imports and exports
    expect(getFileImports(index, "src/controller.ts").length).toBe(1)
    expect(getFileExports(index, "src/math.ts").length).toBe(2)

    // Direct extractSymbolsFromFile check
    const directFile = await extractSymbolsFromFile("/mock", "src/math.ts", "export const PI = 3.14;")
    expect(directFile.symbols[0].name).toBe("PI")

    // Query with filter combinations and limit
    const limited = findSymbols(index, { kind: "function", isExported: true, limit: 1 })
    expect(limited.length).toBe(1)
  })

  // 31. Effect-TS Service Integration
  it("Scenario 31: provides SymbolExtractor.Service via Effect-TS layer", async () => {
    const program = Effect.gen(function* () {
      const extractor = yield* SymbolExtractor.Service
      const fileInfo = yield* extractor.parseFile("/mock/root", "src/test.ts", "export const EFFECT_WORKS = true;")
      return fileInfo
    })

    const result = await Effect.runPromise(Effect.provide(program, SymbolExtractor.layer))
    expect(result.status).toBe("success")
    expect(result.symbols[0].name).toBe("EFFECT_WORKS")
  })
})
