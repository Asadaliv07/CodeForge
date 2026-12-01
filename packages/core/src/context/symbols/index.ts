/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — Code Structure & Symbol Extraction Subsystem Entrypoint
 */

import fs from "node:fs/promises"
import path from "node:path"
import { Context, Effect, Layer } from "effect"
import type { ProjectTopology } from "../types.js"
import { isSensitiveFile } from "../directory-scanner.js"
import type { CodeSymbol, FileStructuralInfo, SymbolQueryOptions, SymbolExtractionOptions } from "./types.js"
import { parseSourceFile } from "./parser.js"
import { SymbolIndex } from "./symbol-index.js"
import { findSymbols } from "./queries.js"
import type { ResolutionContext } from "./imports.js"

export * from "./types.js"
export * from "./parser.js"
export * from "./extractor.js"
export * from "./imports.js"
export * from "./symbol-index.js"
export * from "./queries.js"

const DEFAULT_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024 // 2 MB

/**
 * Extracts code structure and symbols from a single file path.
 */
export async function extractSymbolsFromFile(
  rootPath: string,
  relFilePath: string,
  content?: string,
  resolutionContext?: ResolutionContext,
  maxFileSizeBytes = DEFAULT_MAX_FILE_SIZE_BYTES,
): Promise<FileStructuralInfo> {
  const cleanRelPath = relFilePath.replace(/\\/g, "/").replace(/^\.\//, "")

  // 1. Security check
  if (isSensitiveFile(cleanRelPath)) {
    return {
      filePath: cleanRelPath,
      language: "Unknown",
      status: "skipped_excluded",
      symbols: [],
      imports: [],
      exports: [],
      error: "File excluded due to security policy (credential/secret protection)",
      stats: {
        symbolCount: 0,
        importCount: 0,
        exportCount: 0,
        linesOfCode: 0,
      },
    }
  }

  // 2. Read content from disk if not provided
  let fileContent = content
  if (fileContent === undefined) {
    const fullPath = path.join(rootPath, cleanRelPath)
    try {
      const stat = await fs.stat(fullPath)
      if (stat.size > maxFileSizeBytes) {
        return {
          filePath: cleanRelPath,
          language: "Unknown",
          status: "skipped_oversized",
          symbols: [],
          imports: [],
          exports: [],
          error: `File size (${stat.size} bytes) exceeds safety ceiling of ${maxFileSizeBytes} bytes`,
          stats: {
            symbolCount: 0,
            importCount: 0,
            exportCount: 0,
            linesOfCode: 0,
          },
        }
      }
      fileContent = await fs.readFile(fullPath, "utf8")
    } catch (err: any) {
      return {
        filePath: cleanRelPath,
        language: "Unknown",
        status: "error",
        symbols: [],
        imports: [],
        exports: [],
        error: `Could not read file: ${err?.message ?? "unknown error"}`,
        stats: {
          symbolCount: 0,
          importCount: 0,
          exportCount: 0,
          linesOfCode: 0,
        },
      }
    }
  }

  return parseSourceFile({
    relFilePath: cleanRelPath,
    content: fileContent,
    resolutionContext,
  })
}

/**
 * Extracts symbols across an entire ProjectTopology, populating an in-memory SymbolIndex.
 */
export async function extractSymbolsFromTopology(
  topology: ProjectTopology,
  options?: SymbolExtractionOptions,
): Promise<SymbolIndex> {
  const index = new SymbolIndex()
  const rootPath = topology.root.rootPath

  // Build resolution context from topology
  const workspaceFiles = new Set(topology.files.map((f) => f.relativePath))
  const workspacePackageNames = new Set(topology.packages.map((p) => p.name))

  const resolutionContext: ResolutionContext = {
    sourceFilePath: "",
    workspaceFiles,
    workspacePackageNames,
  }

  // Determine candidate files
  let candidateFiles: string[]
  if (options?.files && options.files.length > 0) {
    candidateFiles = options.files
  } else {
    // Select source and test files from topology
    candidateFiles = topology.files
      .filter((f) => f.category === "source" || f.category === "test")
      .map((f) => f.relativePath)
  }

  const maxSizeBytes = options?.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES
  const concurrency = Math.max(1, Math.min(options?.concurrency ?? 8, 32))

  // Process in concurrent batches
  for (let i = 0; i < candidateFiles.length; i += concurrency) {
    const chunk = candidateFiles.slice(i, i + concurrency)
    await Promise.all(
      chunk.map(async (relPath) => {
        const fileInfo = await extractSymbolsFromFile(
          rootPath,
          relPath,
          undefined,
          {
            ...resolutionContext,
            sourceFilePath: relPath,
          },
          maxSizeBytes,
        )
        index.addFile(fileInfo)
      }),
    )
  }

  return index
}

// Effect-TS Service Definition
export interface SymbolExtractorInterface {
  readonly parseFile: (
    rootPath: string,
    relFilePath: string,
    content?: string,
    resolutionContext?: ResolutionContext,
    maxFileSizeBytes?: number,
  ) => Effect.Effect<FileStructuralInfo, Error>

  readonly indexTopology: (
    topology: ProjectTopology,
    options?: SymbolExtractionOptions,
  ) => Effect.Effect<SymbolIndex, Error>

  readonly querySymbols: (index: SymbolIndex, options?: SymbolQueryOptions) => Effect.Effect<CodeSymbol[], never>
}

export class SymbolExtractorService extends Context.Service<SymbolExtractorService, SymbolExtractorInterface>()(
  "@openforge/context/SymbolExtractor",
) {}

export const symbolExtractorLayer = Layer.succeed(
  SymbolExtractorService,
  SymbolExtractorService.of({
    parseFile: (rootPath, relFilePath, content, resolutionContext, maxFileSizeBytes) =>
      Effect.tryPromise({
        try: () => extractSymbolsFromFile(rootPath, relFilePath, content, resolutionContext, maxFileSizeBytes),
        catch: (error) => new Error(`Symbol parsing failed: ${error}`),
      }),
    indexTopology: (topology, options) =>
      Effect.tryPromise({
        try: () => extractSymbolsFromTopology(topology, options),
        catch: (error) => new Error(`Topology symbol indexing failed: ${error}`),
      }),
    querySymbols: (index, options) => Effect.sync(() => findSymbols(index, options)),
  }),
)

export const SymbolExtractor = {
  Service: SymbolExtractorService,
  layer: symbolExtractorLayer,
  extractSymbolsFromFile,
  extractSymbolsFromTopology,
}
