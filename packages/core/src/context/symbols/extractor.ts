/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — AST-Based Symbol Extractor
 */

import ts from "typescript"
import type { CodeSymbol, SourceLocation, SymbolKind, SymbolVisibility } from "./types.js"
import { getNodeLocation } from "./imports.js"

export interface ExtractorOptions {
  /** Relative file path of the source file */
  relFilePath: string
  /** Source language detected (TypeScript, TSX, JavaScript, JSX) */
  language: string
}

/**
 * Generates deterministic, format-compliant symbol identifiers.
 * Appends a sequence counter for duplicate signatures/overloads in the same file.
 */
class SymbolIdGenerator {
  private counts = new Map<string, number>()

  generate(relFilePath: string, qualifiedName: string, kind: string): string {
    const baseId = `${relFilePath}#${qualifiedName}:${kind}`
    const count = this.counts.get(baseId) ?? 0
    this.counts.set(baseId, count + 1)
    if (count === 0) {
      return baseId
    }
    return `${baseId}#${count + 1}`
  }
}

interface ExtractedBinding {
  name: string
  loc: SourceLocation
}

/**
 * Extracts binding identifiers from identifier or destructuring pattern nodes.
 */
function extractBindingIdentifiers(
  nameNode: ts.BindingName,
  sourceFile: ts.SourceFile,
  relFilePath: string,
): ExtractedBinding[] {
  if (ts.isIdentifier(nameNode)) {
    return [{ name: nameNode.text, loc: getNodeLocation(nameNode, sourceFile, relFilePath) }]
  }
  const result: ExtractedBinding[] = []
  if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
    for (const element of nameNode.elements) {
      if (ts.isOmittedExpression(element)) continue
      if (ts.isBindingElement(element)) {
        result.push(...extractBindingIdentifiers(element.name, sourceFile, relFilePath))
      }
    }
  }
  return result
}

/**
 * Traverses a TypeScript AST and extracts hierarchical code symbols.
 */
export function extractSymbolsFromSourceFile(sourceFile: ts.SourceFile, options: ExtractorOptions): CodeSymbol[] {
  const symbols: CodeSymbol[] = []
  const { relFilePath, language } = options
  const idGen = new SymbolIdGenerator()

  // Set of top-level export names from export declarations or export default
  const fileExports = collectFileLevelExports(sourceFile)

  function visitTopLevel(node: ts.Node): void {
    // 1. Function Declaration: `function foo(...) {}` or `export default function(...) {}`
    if (ts.isFunctionDeclaration(node)) {
      const isExported =
        hasModifier(node, ts.SyntaxKind.ExportKeyword) || (node.name ? fileExports.has(node.name.text) : false)
      const isDefault = hasModifier(node, ts.SyntaxKind.DefaultKeyword) || fileExports.has("default")
      const name = node.name ? node.name.text : isDefault ? "default" : undefined
      if (!name) return

      const loc = getNodeLocation(node, sourceFile, relFilePath)
      const sig = extractFunctionSignature(node, sourceFile)
      const doc = extractDocComment(node, sourceFile)
      const symId = idGen.generate(relFilePath, name, "function")

      symbols.push({
        id: symId,
        name,
        qualifiedName: name,
        kind: "function",
        location: loc,
        isExported: isExported || isDefault,
        isDefaultExport: isDefault,
        isAsync: hasModifier(node, ts.SyntaxKind.AsyncKeyword),
        signature: sig,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      return
    }

    // 2. Class Declaration: `class Foo {}` or `export default class {}`
    if (ts.isClassDeclaration(node)) {
      const isExported =
        hasModifier(node, ts.SyntaxKind.ExportKeyword) || (node.name ? fileExports.has(node.name.text) : false)
      const isDefault = hasModifier(node, ts.SyntaxKind.DefaultKeyword) || fileExports.has("default")
      const name = node.name ? node.name.text : isDefault ? "default" : "AnonymousClass"
      const isAbstract = hasModifier(node, ts.SyntaxKind.AbstractKeyword)
      const loc = getNodeLocation(node, sourceFile, relFilePath)
      const doc = extractDocComment(node, sourceFile)
      const classId = idGen.generate(relFilePath, name, "class")

      symbols.push({
        id: classId,
        name,
        qualifiedName: name,
        kind: "class",
        location: loc,
        isExported: isExported || isDefault,
        isDefaultExport: isDefault,
        isAbstract,
        docComment: doc,
        language,
        confidence: "confirmed",
      })

      // Extract class members (methods, constructors, properties, accessors)
      extractClassMembers(node, classId, name, sourceFile, relFilePath, language, symbols, idGen)
      return
    }

    // 3. Interface Declaration: `interface Bar {}`
    if (ts.isInterfaceDeclaration(node)) {
      const name = node.name.text
      const isExported = hasModifier(node, ts.SyntaxKind.ExportKeyword) || fileExports.has(name)
      const loc = getNodeLocation(node, sourceFile, relFilePath)
      const doc = extractDocComment(node, sourceFile)
      const ifaceId = idGen.generate(relFilePath, name, "interface")

      symbols.push({
        id: ifaceId,
        name,
        qualifiedName: name,
        kind: "interface",
        location: loc,
        isExported,
        docComment: doc,
        language,
        confidence: "confirmed",
      })

      // Extract interface members
      extractInterfaceMembers(node, ifaceId, name, sourceFile, relFilePath, language, symbols, idGen)
      return
    }

    // 4. Type Alias Declaration: `type Point = ...`
    if (ts.isTypeAliasDeclaration(node)) {
      const name = node.name.text
      const isExported = hasModifier(node, ts.SyntaxKind.ExportKeyword) || fileExports.has(name)
      const loc = getNodeLocation(node, sourceFile, relFilePath)
      const doc = extractDocComment(node, sourceFile)
      const symId = idGen.generate(relFilePath, name, "type_alias")

      symbols.push({
        id: symId,
        name,
        qualifiedName: name,
        kind: "type_alias",
        location: loc,
        isExported,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      return
    }

    // 5. Enum Declaration: `enum Direction { Up, Down }`
    if (ts.isEnumDeclaration(node)) {
      const name = node.name.text
      const isExported = hasModifier(node, ts.SyntaxKind.ExportKeyword) || fileExports.has(name)
      const loc = getNodeLocation(node, sourceFile, relFilePath)
      const doc = extractDocComment(node, sourceFile)
      const enumId = idGen.generate(relFilePath, name, "enum")

      symbols.push({
        id: enumId,
        name,
        qualifiedName: name,
        kind: "enum",
        location: loc,
        isExported,
        docComment: doc,
        language,
        confidence: "confirmed",
      })

      // Extract enum members
      for (const member of node.members) {
        const memberName = member.name.getText(sourceFile).trim()
        const memLoc = getNodeLocation(member, sourceFile, relFilePath)
        const memDoc = extractDocComment(member, sourceFile)
        const qualified = `${name}.${memberName}`
        const memberId = idGen.generate(relFilePath, qualified, "enum_member")

        symbols.push({
          id: memberId,
          name: memberName,
          qualifiedName: qualified,
          kind: "enum_member",
          location: memLoc,
          parentId: enumId,
          isExported,
          docComment: memDoc,
          language,
          confidence: "confirmed",
        })
      }
      return
    }

    // 6. Variable Statement: `const x = 1`, `export const foo = () => ...`, `const { a, b } = options`
    if (ts.isVariableStatement(node)) {
      const isExported = hasModifier(node, ts.SyntaxKind.ExportKeyword)
      const isConst = (node.declarationList.flags & ts.NodeFlags.Const) !== 0
      const doc = extractDocComment(node, sourceFile)

      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          const name = decl.name.text
          const loc = getNodeLocation(decl, sourceFile, relFilePath)
          const exported = isExported || fileExports.has(name)

          // Check if initializer is an arrow function or function expression
          if (decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
            const fnNode = decl.initializer
            const sig = extractFunctionSignature(fnNode, sourceFile)
            const isAsync = hasModifier(fnNode, ts.SyntaxKind.AsyncKeyword)
            const symId = idGen.generate(relFilePath, name, "function")

            symbols.push({
              id: symId,
              name,
              qualifiedName: name,
              kind: "function",
              location: loc,
              isExported: exported,
              isAsync,
              signature: sig,
              docComment: doc,
              language,
              confidence: "confirmed",
            })
          } else {
            // Regular variable or constant
            const kind: SymbolKind = isConst ? "constant" : "variable"
            let sig: string | undefined
            if (decl.type) {
              sig = `: ${decl.type.getText(sourceFile).trim()}`
            }
            const symId = idGen.generate(relFilePath, name, kind)

            symbols.push({
              id: symId,
              name,
              qualifiedName: name,
              kind,
              location: loc,
              isExported: exported,
              signature: sig,
              docComment: doc,
              language,
              confidence: "confirmed",
            })
          }
        } else {
          // Destructuring binding patterns: `const { a, b: customB } = obj` or `const [first, second] = arr`
          const bindings = extractBindingIdentifiers(decl.name, sourceFile, relFilePath)
          const kind: SymbolKind = isConst ? "constant" : "variable"
          for (const binding of bindings) {
            const name = binding.name
            const exported = isExported || fileExports.has(name)
            const symId = idGen.generate(relFilePath, name, kind)

            symbols.push({
              id: symId,
              name,
              qualifiedName: name,
              kind,
              location: binding.loc,
              isExported: exported,
              docComment: doc,
              language,
              confidence: "confirmed",
            })
          }
        }
      }
      return
    }

    // 7. Module / Namespace Declaration: `namespace MyNamespace { ... }`
    if (ts.isModuleDeclaration(node)) {
      const name = node.name.text
      const isExported = hasModifier(node, ts.SyntaxKind.ExportKeyword) || fileExports.has(name)
      const loc = getNodeLocation(node, sourceFile, relFilePath)
      const doc = extractDocComment(node, sourceFile)
      const nsId = idGen.generate(relFilePath, name, "namespace")

      symbols.push({
        id: nsId,
        name,
        qualifiedName: name,
        kind: "namespace",
        location: loc,
        isExported,
        docComment: doc,
        language,
        confidence: "confirmed",
      })

      // If namespace has a body with statements, recursively extract nested symbols
      if (node.body && ts.isModuleBlock(node.body)) {
        extractNamespaceMembers(node.body, nsId, name, sourceFile, relFilePath, language, symbols, idGen)
      }
      return
    }

    // 8. Export Assignment: `export default foo;` or `export default 42;`
    if (ts.isExportAssignment(node)) {
      if (ts.isIdentifier(node.expression)) {
        const name = node.expression.text
        // Mark matching symbol as default export
        const existing = symbols.find((s) => s.name === name)
        if (existing) {
          existing.isExported = true
          existing.isDefaultExport = true
          return
        }
      }

      // Default expression export that was not already an existing symbol (e.g. `export default 42;`, `export default { a: 1 };`)
      const loc = getNodeLocation(node, sourceFile, relFilePath)
      const doc = extractDocComment(node, sourceFile)
      const defaultId = idGen.generate(relFilePath, "default", "other")
      symbols.push({
        id: defaultId,
        name: "default",
        qualifiedName: "default",
        kind: "other",
        location: loc,
        isExported: true,
        isDefaultExport: true,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      return
    }
  }

  // Iterate top-level statements
  for (const statement of sourceFile.statements) {
    visitTopLevel(statement)
  }

  return symbols
}

/**
 * Extracts class members (methods, constructors, properties, accessors).
 */
function extractClassMembers(
  classNode: ts.ClassDeclaration,
  classId: string,
  className: string,
  sourceFile: ts.SourceFile,
  relFilePath: string,
  language: string,
  symbols: CodeSymbol[],
  idGen: SymbolIdGenerator,
): void {
  for (const member of classNode.members) {
    const isStatic = hasModifier(member, ts.SyntaxKind.StaticKeyword)
    const isAbstract = hasModifier(member, ts.SyntaxKind.AbstractKeyword)
    const visibility = getMemberVisibility(member)
    const doc = extractDocComment(member, sourceFile)
    const loc = getNodeLocation(member, sourceFile, relFilePath)

    // Constructor
    if (ts.isConstructorDeclaration(member)) {
      const sig = extractConstructorSignature(member, sourceFile)
      const memberId = idGen.generate(relFilePath, `${className}.constructor`, "constructor")
      symbols.push({
        id: memberId,
        name: "constructor",
        qualifiedName: `${className}.constructor`,
        kind: "constructor",
        location: loc,
        parentId: classId,
        isExported: false,
        visibility: visibility ?? "public",
        signature: sig,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      continue
    }

    // Method Declaration
    if (ts.isMethodDeclaration(member) && member.name) {
      const name = member.name.getText(sourceFile).trim()
      const qualified = `${className}.${name}`
      const sig = extractFunctionSignature(member, sourceFile)
      const isAsync = hasModifier(member, ts.SyntaxKind.AsyncKeyword)
      const memberId = idGen.generate(relFilePath, qualified, "method")

      symbols.push({
        id: memberId,
        name,
        qualifiedName: qualified,
        kind: "method",
        location: loc,
        parentId: classId,
        isExported: false,
        visibility: visibility ?? "public",
        isStatic,
        isAbstract,
        isAsync,
        signature: sig,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      continue
    }

    // Property Declaration
    if (ts.isPropertyDeclaration(member) && member.name) {
      const name = member.name.getText(sourceFile).trim()
      const qualified = `${className}.${name}`
      let sig: string | undefined
      if (member.type) {
        sig = `: ${member.type.getText(sourceFile).trim()}`
      }
      const memberId = idGen.generate(relFilePath, qualified, "property")

      symbols.push({
        id: memberId,
        name,
        qualifiedName: qualified,
        kind: "property",
        location: loc,
        parentId: classId,
        isExported: false,
        visibility: visibility ?? "public",
        isStatic,
        signature: sig,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      continue
    }

    // Accessor (getter / setter)
    if ((ts.isGetAccessor(member) || ts.isSetAccessor(member)) && member.name) {
      const name = member.name.getText(sourceFile).trim()
      const accessorType = ts.isGetAccessor(member) ? "get" : "set"
      const qualified = `${className}.${name}`
      const sig = ts.isGetAccessor(member) && member.type ? `(): ${member.type.getText(sourceFile).trim()}` : undefined
      const memberId = idGen.generate(relFilePath, qualified, `${accessorType}_accessor`)

      symbols.push({
        id: memberId,
        name,
        qualifiedName: qualified,
        kind: "accessor",
        location: loc,
        parentId: classId,
        isExported: false,
        visibility: visibility ?? "public",
        isStatic,
        signature: sig,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      continue
    }
  }
}

/**
 * Extracts interface members (methods, properties).
 */
function extractInterfaceMembers(
  ifaceNode: ts.InterfaceDeclaration,
  ifaceId: string,
  ifaceName: string,
  sourceFile: ts.SourceFile,
  relFilePath: string,
  language: string,
  symbols: CodeSymbol[],
  idGen: SymbolIdGenerator,
): void {
  for (const member of ifaceNode.members) {
    const loc = getNodeLocation(member, sourceFile, relFilePath)
    const doc = extractDocComment(member, sourceFile)

    // Method Signature
    if (ts.isMethodSignature(member) && member.name) {
      const name = member.name.getText(sourceFile).trim()
      const qualified = `${ifaceName}.${name}`
      const sig = extractSignatureFromParamsAndType(member.parameters, member.type, sourceFile)
      const memberId = idGen.generate(relFilePath, qualified, "method")

      symbols.push({
        id: memberId,
        name,
        qualifiedName: qualified,
        kind: "method",
        location: loc,
        parentId: ifaceId,
        isExported: false,
        visibility: "public",
        signature: sig,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      continue
    }

    // Property Signature
    if (ts.isPropertySignature(member) && member.name) {
      const name = member.name.getText(sourceFile).trim()
      const qualified = `${ifaceName}.${name}`
      let sig: string | undefined
      if (member.type) {
        sig = `: ${member.type.getText(sourceFile).trim()}`
      }
      const memberId = idGen.generate(relFilePath, qualified, "property")

      symbols.push({
        id: memberId,
        name,
        qualifiedName: qualified,
        kind: "property",
        location: loc,
        parentId: ifaceId,
        isExported: false,
        visibility: "public",
        signature: sig,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      continue
    }
  }
}

/**
 * Extracts namespace/module members.
 */
function extractNamespaceMembers(
  block: ts.ModuleBlock,
  nsId: string,
  nsName: string,
  sourceFile: ts.SourceFile,
  relFilePath: string,
  language: string,
  symbols: CodeSymbol[],
  idGen: SymbolIdGenerator,
): void {
  for (const stmt of block.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const name = stmt.name.text
      const qualified = `${nsName}.${name}`
      const loc = getNodeLocation(stmt, sourceFile, relFilePath)
      const sig = extractFunctionSignature(stmt, sourceFile)
      const doc = extractDocComment(stmt, sourceFile)
      const isExported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword)
      const fnId = idGen.generate(relFilePath, qualified, "function")

      symbols.push({
        id: fnId,
        name,
        qualifiedName: qualified,
        kind: "function",
        location: loc,
        parentId: nsId,
        isExported,
        isAsync: hasModifier(stmt, ts.SyntaxKind.AsyncKeyword),
        signature: sig,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      const name = stmt.name.text
      const qualified = `${nsName}.${name}`
      const loc = getNodeLocation(stmt, sourceFile, relFilePath)
      const doc = extractDocComment(stmt, sourceFile)
      const isExported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword)
      const childClassId = idGen.generate(relFilePath, qualified, "class")

      symbols.push({
        id: childClassId,
        name,
        qualifiedName: qualified,
        kind: "class",
        location: loc,
        parentId: nsId,
        isExported,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      extractClassMembers(stmt, childClassId, qualified, sourceFile, relFilePath, language, symbols, idGen)
    } else if (ts.isInterfaceDeclaration(stmt)) {
      const name = stmt.name.text
      const qualified = `${nsName}.${name}`
      const loc = getNodeLocation(stmt, sourceFile, relFilePath)
      const doc = extractDocComment(stmt, sourceFile)
      const isExported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword)
      const childIfaceId = idGen.generate(relFilePath, qualified, "interface")

      symbols.push({
        id: childIfaceId,
        name,
        qualifiedName: qualified,
        kind: "interface",
        location: loc,
        parentId: nsId,
        isExported,
        docComment: doc,
        language,
        confidence: "confirmed",
      })
      extractInterfaceMembers(stmt, childIfaceId, qualified, sourceFile, relFilePath, language, symbols, idGen)
    }
  }
}

/**
 * Extracts a concise function/method signature e.g. `(a: number, b?: string): Promise<void>`.
 */
function extractFunctionSignature(
  node: ts.FunctionDeclaration | ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression,
  sourceFile: ts.SourceFile,
): string {
  return extractSignatureFromParamsAndType(node.parameters, node.type, sourceFile)
}

function extractConstructorSignature(node: ts.ConstructorDeclaration, sourceFile: ts.SourceFile): string {
  const params = node.parameters.map((p) => p.getText(sourceFile).trim()).join(", ")
  return `(${params})`
}

function extractSignatureFromParamsAndType(
  parameters: ts.NodeArray<ts.ParameterDeclaration>,
  returnType: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
): string {
  const params = parameters.map((p) => p.getText(sourceFile).trim()).join(", ")
  if (returnType) {
    return `(${params}): ${returnType.getText(sourceFile).trim()}`
  }
  return `(${params})`
}

/**
 * Extracts JSDoc or leading block documentation comment from an AST node.
 */
function extractDocComment(node: ts.Node, sourceFile: ts.SourceFile): string | undefined {
  const fullText = sourceFile.getFullText()
  const ranges = ts.getLeadingCommentRanges(fullText, node.getFullStart())
  if (!ranges || ranges.length === 0) {
    return undefined
  }

  // Pick the nearest leading comment to the declaration
  const lastRange = ranges[ranges.length - 1]
  if (!lastRange) return undefined

  const rawComment = fullText.slice(lastRange.pos, lastRange.end)

  // Strip comment markers: `/** ... */` or `// ...`
  if (rawComment.startsWith("/*")) {
    return rawComment
      .replace(/^\/\*+/, "")
      .replace(/\*+\/$/, "")
      .split("\n")
      .map((line) => line.replace(/^\s*\*\s?/, "").trim())
      .filter((line) => line.length > 0)
      .join("\n")
      .trim()
  }

  if (rawComment.startsWith("//")) {
    return rawComment.replace(/^\/\/\s?/, "").trim()
  }

  return undefined
}

/**
 * Checks whether an AST node has a specific syntax modifier.
 */
function hasModifier(node: ts.Node, syntaxKind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false
  const modifiers = ts.getModifiers(node)
  if (!modifiers) return false
  return modifiers.some((m) => m.kind === syntaxKind)
}

/**
 * Determines the explicit visibility modifier of a class member.
 */
function getMemberVisibility(node: ts.Node): SymbolVisibility | undefined {
  // Check ECMAScript private identifier syntax `#myField` or `#privateMethod`
  if ((node as any).name && ts.isPrivateIdentifier((node as any).name)) {
    return "private"
  }

  if (ts.canHaveModifiers(node)) {
    const modifiers = ts.getModifiers(node)
    if (modifiers) {
      if (modifiers.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword)) return "private"
      if (modifiers.some((m) => m.kind === ts.SyntaxKind.ProtectedKeyword)) return "protected"
      if (modifiers.some((m) => m.kind === ts.SyntaxKind.PublicKeyword)) return "public"
    }
  }

  return undefined
}

/**
 * Scans top-level export declarations to map explicitly exported symbol names.
 */
function collectFileLevelExports(sourceFile: ts.SourceFile): Set<string> {
  const exports = new Set<string>()

  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause) {
      if (ts.isNamedExports(statement.exportClause)) {
        for (const el of statement.exportClause.elements) {
          // The local name is propertyName or name
          const local = el.propertyName ? el.propertyName.text : el.name.text
          exports.add(local)
        }
      }
    } else if (ts.isExportAssignment(statement)) {
      if (ts.isIdentifier(statement.expression)) {
        exports.add(statement.expression.text)
        exports.add("default")
      }
    }
  }

  return exports
}
