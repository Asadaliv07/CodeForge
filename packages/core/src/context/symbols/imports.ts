/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — AST-Based Import and Export Analysis
 */

import ts from "typescript"
import path from "node:path"
import type {
  ImportStatement,
  ExportStatement,
  ImportKind,
  ExportKind,
  ImportedSymbolItem,
  ExportedSymbolItem,
  SourceLocation,
} from "./types.js"

export interface ResolutionContext {
  /** Relative file path of the current file being analyzed */
  sourceFilePath: string
  /** Set of known relative file paths within the workspace */
  workspaceFiles?: ReadonlySet<string>
  /** Set of known workspace package names (e.g. "@repo/core") */
  workspacePackageNames?: ReadonlySet<string>
}

/**
 * Extracts all import and export statements from a parsed TypeScript SourceFile.
 */
export function extractImportsAndExports(
  sourceFile: ts.SourceFile,
  relFilePath: string,
  resolutionContext?: ResolutionContext,
): {
  imports: ImportStatement[]
  exports: ExportStatement[]
} {
  const imports: ImportStatement[] = []
  const exports: ExportStatement[] = []

  let importIdx = 0
  let exportIdx = 0

  for (const statement of sourceFile.statements) {
    // 1. Regular Import Declarations: `import ... from "..."`
    if (ts.isImportDeclaration(statement)) {
      importIdx++
      const loc = getNodeLocation(statement, sourceFile, relFilePath)
      const moduleSpecifier = statement.moduleSpecifier.getText(sourceFile).replace(/['"]/g, "").trim()
      const isTypeOnly = statement.importClause?.isTypeOnly ?? false

      const importedSymbols: ImportedSymbolItem[] = []
      let kind: ImportKind = "side_effect"

      const clause = statement.importClause
      if (clause) {
        // Default import: `import Foo from "./foo"`
        if (clause.name) {
          importedSymbols.push({
            name: "default",
            alias: clause.name.text,
            isTypeOnly: isTypeOnly,
          })
          kind = "default"
        }

        // Named bindings or Namespace: `import { a, b as c } from "..."` or `import * as ns from "..."`
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            // `import * as ns from "./foo"`
            importedSymbols.push({
              name: "*",
              alias: clause.namedBindings.name.text,
              isTypeOnly: isTypeOnly,
            })
            kind = "namespace"
          } else if (ts.isNamedImports(clause.namedBindings)) {
            // `import { a, b as c } from "./foo"`
            if (kind !== "default") {
              kind = isTypeOnly ? "type_only" : "named"
            }
            for (const element of clause.namedBindings.elements) {
              const elIsTypeOnly = isTypeOnly || element.isTypeOnly
              const importedName = element.propertyName ? element.propertyName.text : element.name.text
              const alias = element.propertyName ? element.name.text : undefined
              importedSymbols.push({
                name: importedName,
                alias,
                isTypeOnly: elIsTypeOnly,
              })
            }
          }
        }
      }

      // If there are only type-only symbols, mark kind as type_only
      if (isTypeOnly) {
        kind = "type_only"
      }

      const resolution = resolveModulePath(relFilePath, moduleSpecifier, resolutionContext)

      imports.push({
        id: `${relFilePath}#import:${importIdx}`,
        sourceFile: relFilePath,
        moduleSpecifier,
        kind,
        importedSymbols,
        isTypeOnly,
        location: loc,
        resolvedPath: resolution.resolvedPath,
        isResolved: resolution.isResolved,
        resolutionStatus: resolution.status,
      })
      continue
    }

    // 2. TypeScript Import Equals Declaration: `import foo = require("...")`
    if (ts.isImportEqualsDeclaration(statement)) {
      importIdx++
      const loc = getNodeLocation(statement, sourceFile, relFilePath)
      let moduleSpecifier = ""
      if (ts.isExternalModuleReference(statement.moduleReference)) {
        if (statement.moduleReference.expression) {
          moduleSpecifier = statement.moduleReference.expression.getText(sourceFile).replace(/['"]/g, "").trim()
        }
      } else {
        moduleSpecifier = statement.moduleReference.getText(sourceFile).trim()
      }

      const resolution = resolveModulePath(relFilePath, moduleSpecifier, resolutionContext)
      imports.push({
        id: `${relFilePath}#import:${importIdx}`,
        sourceFile: relFilePath,
        moduleSpecifier,
        kind: "default",
        importedSymbols: [
          {
            name: "default",
            alias: statement.name.text,
            isTypeOnly: statement.isTypeOnly,
          },
        ],
        isTypeOnly: statement.isTypeOnly,
        location: loc,
        resolvedPath: resolution.resolvedPath,
        isResolved: resolution.isResolved,
        resolutionStatus: resolution.status,
      })
      continue
    }

    // 3. Export Declarations: `export { ... } from "..."` or `export * from "..."`
    if (ts.isExportDeclaration(statement)) {
      exportIdx++
      const loc = getNodeLocation(statement, sourceFile, relFilePath)
      const isTypeOnly = statement.isTypeOnly
      const exportedSymbols: ExportedSymbolItem[] = []

      let reExportSpecifier: string | undefined
      let resolvedReExport:
        | {
            resolvedPath?: string
            isResolved: boolean
            status: "resolved_workspace" | "external_package" | "unresolved"
          }
        | undefined

      if (statement.moduleSpecifier) {
        reExportSpecifier = statement.moduleSpecifier.getText(sourceFile).replace(/['"]/g, "").trim()
        resolvedReExport = resolveModulePath(relFilePath, reExportSpecifier, resolutionContext)
      }

      let kind: ExportKind = reExportSpecifier ? "re_export" : "named"
      if (isTypeOnly) {
        kind = "type_only"
      }

      // `export * from "./module"` or `export * as ns from "./module"`
      if (!statement.exportClause) {
        kind = "re_export_all"
        exportedSymbols.push({
          name: "*",
          isTypeOnly,
        })
      } else if (ts.isNamespaceExport(statement.exportClause)) {
        kind = "re_export"
        exportedSymbols.push({
          name: statement.exportClause.name.text,
          localName: "*",
          isTypeOnly,
        })
      } else if (ts.isNamedExports(statement.exportClause)) {
        for (const el of statement.exportClause.elements) {
          const elIsType = isTypeOnly || el.isTypeOnly
          const expName = el.name.text
          const local = el.propertyName ? el.propertyName.text : undefined
          exportedSymbols.push({
            name: expName,
            localName: local,
            isTypeOnly: elIsType,
          })
        }
      }

      exports.push({
        id: `${relFilePath}#export:${exportIdx}`,
        sourceFile: relFilePath,
        kind,
        exportedSymbols,
        reExportModuleSpecifier: reExportSpecifier,
        resolvedReExportPath: resolvedReExport?.resolvedPath,
        isTypeOnly,
        location: loc,
      })
      continue
    }

    // 4. Export Assignment: `export default ...` or `export = ...`
    if (ts.isExportAssignment(statement)) {
      exportIdx++
      const loc = getNodeLocation(statement, sourceFile, relFilePath)
      let name = "default"
      if (ts.isIdentifier(statement.expression)) {
        name = statement.expression.text
      }
      exports.push({
        id: `${relFilePath}#export:${exportIdx}`,
        sourceFile: relFilePath,
        kind: "default",
        exportedSymbols: [
          {
            name: "default",
            localName: name !== "default" ? name : undefined,
            isTypeOnly: false,
          },
        ],
        isTypeOnly: false,
        location: loc,
      })
      continue
    }

    // 5. Inline Exported Declarations: `export function ...`, `export class ...`, `export const ...`, etc.
    const hasExport = hasModifier(statement, ts.SyntaxKind.ExportKeyword)
    if (hasExport) {
      exportIdx++
      const loc = getNodeLocation(statement, sourceFile, relFilePath)
      const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
      const exportedSymbols: ExportedSymbolItem[] = []

      if (isDefault) {
        let localName: string | undefined
        if ((statement as any).name && typeof (statement as any).name.text === "string") {
          localName = (statement as any).name.text
        }
        exportedSymbols.push({
          name: "default",
          localName,
          isTypeOnly: false,
        })
        exports.push({
          id: `${relFilePath}#export:${exportIdx}`,
          sourceFile: relFilePath,
          kind: "default",
          exportedSymbols,
          isTypeOnly: false,
          location: loc,
        })
        continue
      }

      // Named declaration exports
      if (
        ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement) ||
        ts.isModuleDeclaration(statement)
      ) {
        if (statement.name && ts.isIdentifier(statement.name)) {
          const isTypeOnly = ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
          exportedSymbols.push({
            name: statement.name.text,
            isTypeOnly,
          })
        }
      } else if (ts.isVariableStatement(statement)) {
        for (const decl of statement.declarationList.declarations) {
          const names = extractBindingNames(decl.name)
          for (const n of names) {
            exportedSymbols.push({
              name: n,
              isTypeOnly: false,
            })
          }
        }
      }

      if (exportedSymbols.length > 0) {
        exports.push({
          id: `${relFilePath}#export:${exportIdx}`,
          sourceFile: relFilePath,
          kind: "named",
          exportedSymbols,
          isTypeOnly: exportedSymbols.every((s) => s.isTypeOnly),
          location: loc,
        })
      }
    }
  }

  return { imports, exports }
}

/**
 * Resolves a module specifier to a relative file path within the workspace when possible.
 */
export function resolveModulePath(
  sourceFilePath: string,
  moduleSpecifier: string,
  context?: ResolutionContext,
): {
  resolvedPath?: string
  isResolved: boolean
  status: "resolved_workspace" | "external_package" | "unresolved"
} {
  const cleanSpecifier = moduleSpecifier.trim()
  if (!cleanSpecifier) {
    return { isResolved: false, status: "unresolved" }
  }

  // Security & syntax guard: Absolute paths or root-relative paths must never be treated as external packages
  if (path.isAbsolute(cleanSpecifier) || cleanSpecifier.startsWith("/") || /^[a-zA-Z]:[/\\]/.test(cleanSpecifier)) {
    return {
      resolvedPath: undefined,
      isResolved: false,
      status: "unresolved",
    }
  }

  const isRelative =
    cleanSpecifier.startsWith("./") ||
    cleanSpecifier.startsWith("../") ||
    cleanSpecifier === "." ||
    cleanSpecifier === ".."

  if (!isRelative) {
    // TypeScript path aliases (e.g. `@/*`, `~/*`) cannot be resolved without a tsconfig loader.
    // They are internal aliases, NOT external npm packages. Explicitly mark as unresolved.
    if (cleanSpecifier.startsWith("@/") || cleanSpecifier.startsWith("~/")) {
      return {
        resolvedPath: undefined,
        isResolved: false,
        status: "unresolved",
      }
    }

    // Direct match against known workspace packages (e.g. "@repo/core")
    if (context?.workspacePackageNames?.has(cleanSpecifier)) {
      return {
        resolvedPath: cleanSpecifier,
        isResolved: true,
        status: "resolved_workspace",
      }
    }

    // Match subpath exports of workspace packages (e.g. "@repo/core/utils")
    if (context?.workspacePackageNames) {
      for (const pkgName of context.workspacePackageNames) {
        if (cleanSpecifier.startsWith(`${pkgName}/`)) {
          return {
            resolvedPath: cleanSpecifier,
            isResolved: true,
            status: "resolved_workspace",
          }
        }
      }
    }

    return {
      isResolved: false,
      status: "external_package",
    }
  }

  // Relative specifier resolution
  const sourceDir = path.dirname(sourceFilePath)
  const candidateBase = path.normalize(path.join(sourceDir, cleanSpecifier)).replace(/\\/g, "/")

  // Security guard: Ensure relative resolution never escapes the workspace root boundary
  if (candidateBase.startsWith("..") || path.isAbsolute(candidateBase)) {
    return {
      resolvedPath: undefined,
      isResolved: false,
      status: "unresolved",
    }
  }

  const knownFiles = context?.workspaceFiles
  if (!knownFiles) {
    // Without known file set, cannot verify resolution
    return {
      resolvedPath: undefined,
      isResolved: false,
      status: "unresolved",
    }
  }

  // 1. Direct match (e.g. `./styles.css` or `./helper.ts`)
  if (knownFiles.has(candidateBase)) {
    return {
      resolvedPath: candidateBase,
      isResolved: true,
      status: "resolved_workspace",
    }
  }

  // 2. Try common extensions (.ts, .tsx, .js, .jsx, .d.ts, .mts, .cts, .mjs, .cjs)
  const extensions = [".ts", ".tsx", ".js", ".jsx", ".d.ts", ".mts", ".cts", ".mjs", ".cjs"]
  for (const ext of extensions) {
    const withExt = `${candidateBase}${ext}`
    if (knownFiles.has(withExt)) {
      return {
        resolvedPath: withExt,
        isResolved: true,
        status: "resolved_workspace",
      }
    }
  }

  // Also support ESM imports where the code writes .js/.mjs/.cjs, but the source file on disk is .ts/.tsx
  const baseWithoutExt = candidateBase.replace(/\.(js|mjs|cjs|jsx)$/, "")
  if (baseWithoutExt !== candidateBase) {
    for (const ext of extensions) {
      const withExt = `${baseWithoutExt}${ext}`
      if (knownFiles.has(withExt)) {
        return {
          resolvedPath: withExt,
          isResolved: true,
          status: "resolved_workspace",
        }
      }
    }
  }

  // 3. Try directory index files (index.ts, index.tsx, index.js, etc.)
  const indexFiles = [
    `${candidateBase}/index.ts`,
    `${candidateBase}/index.tsx`,
    `${candidateBase}/index.js`,
    `${candidateBase}/index.jsx`,
    `${candidateBase}/index.d.ts`,
    `${candidateBase}/index.mts`,
    `${candidateBase}/index.cts`,
    `${candidateBase}/index.mjs`,
    `${candidateBase}/index.cjs`,
  ]
  for (const idx of indexFiles) {
    if (knownFiles.has(idx)) {
      return {
        resolvedPath: idx,
        isResolved: true,
        status: "resolved_workspace",
      }
    }
  }

  // Target could not be found within known workspace files
  return {
    resolvedPath: undefined,
    isResolved: false,
    status: "unresolved",
  }
}

function hasModifier(node: ts.Node, syntaxKind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false
  const modifiers = ts.getModifiers(node)
  if (!modifiers) return false
  return modifiers.some((m) => m.kind === syntaxKind)
}

function extractBindingNames(nameNode: ts.BindingName): string[] {
  if (ts.isIdentifier(nameNode)) {
    return [nameNode.text]
  }
  const results: string[] = []
  if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
    for (const element of nameNode.elements) {
      if (ts.isBindingElement(element)) {
        results.push(...extractBindingNames(element.name))
      }
    }
  }
  return results
}

/**
 * Computes 1-based start and end line/column coordinates for a TypeScript AST node.
 */
export function getNodeLocation(node: ts.Node, sourceFile: ts.SourceFile, relFilePath: string): SourceLocation {
  const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
  const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd())

  return {
    filePath: relFilePath,
    startLine: start.line + 1,
    startColumn: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
  }
}
