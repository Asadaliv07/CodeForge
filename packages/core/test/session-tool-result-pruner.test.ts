import { describe, expect, test } from "bun:test"
import {
  AssistantMessage,
  ToolMessage,
  type ToolResultPart,
  UserMessage,
} from "@opencode/ai/effect"
import type { Content as ToolContent } from "@opencode/schema/tool"
import {
  codePointLength,
  DEFAULTS,
  pruneContentBlocks,
  pruneText,
  pruneToolResultPart,
  pruneToolResults,
  resolveConfig,
  type ToolResultPrunerConfig,
} from "@opencode/core/session/tool-result-pruner"

describe("FEAT-DSH-001: Deterministic Tool Result Pruner", () => {
  describe("Configuration resolution & validation", () => {
    test("returns defaults when no config provided", () => {
      const resolved = resolveConfig()
      expect(resolved.thresholdChars).toBe(DEFAULTS.thresholdChars)
      expect(resolved.headChars).toBe(DEFAULTS.headChars)
      expect(resolved.tailChars).toBe(DEFAULTS.tailChars)
      expect(resolved.recentProtectionCount).toBe(DEFAULTS.recentProtectionCount)
      expect(resolved.emergencyThresholdChars).toBe(DEFAULTS.emergencyThresholdChars)
      expect(resolved.enabled).toBe(true)
    })

    test("preserves valid custom config", () => {
      const resolved = resolveConfig({
        thresholdChars: 10_000,
        headChars: 2_000,
        tailChars: 1_000,
        recentProtectionCount: 2,
        emergencyThresholdChars: 50_000,
        enabled: false,
      })
      expect(resolved.thresholdChars).toBe(10_000)
      expect(resolved.headChars).toBe(2_000)
      expect(resolved.tailChars).toBe(1_000)
      expect(resolved.recentProtectionCount).toBe(2)
      expect(resolved.emergencyThresholdChars).toBe(50_000)
      expect(resolved.enabled).toBe(false)
    })

    test("adapts thresholds for constrained context models (< 16k tokens)", () => {
      const resolved = resolveConfig({
        contextWindowTokens: 8_192,
      })
      // Should scale down threshold so it doesn't overwhelm an 8k model
      expect(resolved.thresholdChars).toBeLessThan(DEFAULTS.thresholdChars)
      expect(resolved.headChars + resolved.tailChars).toBeLessThan(resolved.thresholdChars)
      expect(resolved.contextWindowTokens).toBe(8_192)
    })

    test("throws on invalid parameters", () => {
      expect(() => resolveConfig({ thresholdChars: -100 })).toThrow(/positive integer/)
      expect(() => resolveConfig({ headChars: -5 })).toThrow(/non-negative integer/)
      expect(() => resolveConfig({ tailChars: -1 })).toThrow(/non-negative integer/)
      expect(() => resolveConfig({ recentProtectionCount: -1 })).toThrow(/non-negative integer/)
      expect(() =>
        resolveConfig({
          thresholdChars: 1_000,
          headChars: 800,
          tailChars: 300, // head + tail (1100) >= threshold (1000)
        }),
      ).toThrow(/strictly less than thresholdChars/)
      expect(() =>
        resolveConfig({
          thresholdChars: 10_000,
          emergencyThresholdChars: 5_000, // emergency < threshold
        }),
      ).toThrow(/emergencyThresholdChars/)
    })
  })

  describe("Unicode code-point measurement", () => {
    test("correctly measures ASCII text", () => {
      expect(codePointLength("hello world")).toBe(11)
      expect(codePointLength("")).toBe(0)
    })

    test("correctly measures emojis without splitting surrogate pairs", () => {
      // "🚀" has UTF-16 length 2, but code point length 1
      expect("🚀".length).toBe(2)
      expect(codePointLength("🚀")).toBe(1)
      expect(codePointLength("Build 🚀 Understand 💡 Ship 🚢")).toBe(27)
    })

    test("correctly measures CJK and multibyte characters", () => {
      const text = "OpenForge 深度探索"
      expect(codePointLength(text)).toBe(14)
    })
  })

  describe("Single text string pruning (pruneText)", () => {
    const config = resolveConfig({
      thresholdChars: 100,
      headChars: 20,
      tailChars: 10,
    })

    test("does not prune output under threshold", () => {
      const text = "A".repeat(50)
      const outcome = pruneText(text, config)
      expect(outcome.pruned).toBe(false)
      expect(outcome.text).toBe(text)
      expect(outcome.charsRemoved).toBe(0)
    })

    test("does not prune output exactly at threshold", () => {
      const text = "A".repeat(100)
      const outcome = pruneText(text, config)
      expect(outcome.pruned).toBe(false)
      expect(outcome.text).toBe(text)
      expect(outcome.charsRemoved).toBe(0)
    })

    test("prunes output over threshold, preserving head and tail", () => {
      const head = "HEAD_START_" + "H".repeat(9) // 20 chars
      const middle = "M".repeat(200)
      const tail = "T".repeat(5) + "_TAIL" // 10 chars
      const full = head + middle + tail

      const outcome = pruneText(full, config, "test_tool")
      expect(outcome.pruned).toBe(true)
      expect(outcome.text.startsWith(head)).toBe(true)
      expect(outcome.text.endsWith(tail)).toBe(true)
      expect(outcome.text).toContain("200 characters omitted")
      expect(outcome.text).toContain("test_tool")
      expect(outcome.text).toContain("Full output preserved in session log")
      expect(outcome.charsRemoved).toBeGreaterThan(0)
    })

    test("prunes extremely large output (500,000 characters) efficiently", () => {
      const huge = "X".repeat(500_000)
      const start = performance.now()
      const outcome = pruneText(huge, config)
      const elapsed = performance.now() - start

      expect(outcome.pruned).toBe(true)
      expect(outcome.text.length).toBeLessThan(1_000)
      expect(outcome.charsRemoved).toBeGreaterThan(490_000)
      expect(elapsed).toBeLessThan(150) // fast in-memory execution
    })

    test("handles unicode emojis at slice boundaries safely", () => {
      const emojis = "🚀🔥✨🎉💡".repeat(30) // 150 code points
      const outcome = pruneText(emojis, config)
      expect(outcome.pruned).toBe(true)
      // Check that string is valid and surrogate pairs are intact
      expect(() => JSON.stringify(outcome.text)).not.toThrow()
      // Should not contain replacement character 
      expect(outcome.text).not.toContain("\uFFFD")
    })
  })

  describe("Multi-block content pruning (pruneContentBlocks)", () => {
    const config = resolveConfig({
      thresholdChars: 80,
      headChars: 20,
      tailChars: 10,
    })

    test("preserves non-text content blocks in exact positions", () => {
      const blocks: ToolContent[] = [
        { type: "text", text: "Start: " + "A".repeat(50) },
        { type: "file", mime: "image/png", uri: "data:image/png;base64,abc", name: "screenshot.png" },
        { type: "text", text: "End: " + "B".repeat(50) },
      ]

      const outcome = pruneContentBlocks(blocks, config, "read_tool")
      expect(outcome.pruned).toBe(true)
      expect(outcome.content).toHaveLength(3)
      expect(outcome.content[0]?.type).toBe("text")
      expect(outcome.content[1]?.type).toBe("file")
      expect((outcome.content[1] as any)?.name).toBe("screenshot.png")
      expect(outcome.content[2]?.type).toBe("text")
    })

    test("distributes slices across multiple text blocks and inserts marker once", () => {
      const blocks: ToolContent[] = [
        { type: "text", text: "PART1_" + "A".repeat(40) },
        { type: "text", text: "PART2_" + "B".repeat(40) },
        { type: "text", text: "PART3_" + "C".repeat(40) },
      ]

      const outcome = pruneContentBlocks(blocks, config)
      expect(outcome.pruned).toBe(true)

      const joinedText = outcome.content
        .filter((b): b is { type: "text"; text: string } => b.type === "text")
        .map((b) => b.text)
        .join("")

      // Marker must appear exactly once
      const markerMatches = joinedText.match(/tool result middle pruned/g)
      expect(markerMatches?.length).toBe(1)
    })
  })

  describe("ToolResultPart pruning (pruneToolResultPart)", () => {
    const config = resolveConfig({
      thresholdChars: 100,
      headChars: 20,
      tailChars: 10,
    })

    test("prunes text result part and preserves metadata", () => {
      const part: ToolResultPart = {
        type: "tool-result",
        id: "call_123",
        name: "shell",
        namespace: "system",
        providerExecuted: true,
        result: {
          type: "text",
          value: "COMMAND_OUT: " + "O".repeat(300) + " EXIT_0",
        },
      }

      const outcome = pruneToolResultPart(part, config)
      expect(outcome.pruned).toBe(true)
      expect(outcome.part.id).toBe("call_123")
      expect(outcome.part.name).toBe("shell")
      expect(outcome.part.namespace).toBe("system")
      expect(outcome.part.providerExecuted).toBe(true)
      expect(outcome.part.result.type).toBe("text")
      expect(typeof outcome.part.result.value).toBe("string")
      expect(outcome.part.result.value as string).toContain("COMMAND_OUT:")
      expect(outcome.part.result.value as string).toContain("EXIT_0")
    })

    test("prunes error result part while preserving error flags and details", () => {
      const errorConfig = resolveConfig({
        thresholdChars: 100,
        headChars: 20,
        tailChars: 20,
      })
      const part: ToolResultPart = {
        type: "tool-result",
        id: "call_err_456",
        name: "test_runner",
        result: {
          type: "error",
          value: {
            message: "FAIL: " + "E".repeat(200) + " ErrorCode: 1",
            code: "ERR_TEST_FAIL",
          },
        },
      }

      const outcome = pruneToolResultPart(part, errorConfig)
      expect(outcome.pruned).toBe(true)
      expect(outcome.part.result.type).toBe("error")
      const val = outcome.part.result.value as any
      expect(val.code).toBe("ERR_TEST_FAIL")
      expect(val.message).toContain("FAIL:")
      expect(val.message).toContain("ErrorCode: 1")
    })
  })

  describe("Full Transcript Pruning (pruneToolResults)", () => {
    const customConfig: ToolResultPrunerConfig = {
      thresholdChars: 100,
      headChars: 20,
      tailChars: 10,
      recentProtectionCount: 1, // Protect the newest tool result
      emergencyThresholdChars: 500,
      enabled: true,
    }

    test("leaves user and system messages completely untouched", () => {
      const userMsg = new UserMessage({
        id: "user_1",
        role: "user",
        content: [{ type: "text", text: "A".repeat(500) }],
      })

      const messages = [userMsg]
      const result = pruneToolResults(messages, customConfig)
      expect(result[0]).toBe(userMsg) // exact identity
    })

    test("protects the most recent tool result under recentProtectionCount", () => {
      const oldToolMsg = new ToolMessage({
        id: "tool_old",
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "call_old",
            name: "read_file",
            result: { type: "text", value: "OLD_DATA_" + "X".repeat(200) + "_OLD_END" },
          },
        ],
      })

      const recentToolMsg = new ToolMessage({
        id: "tool_recent",
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "call_recent",
            name: "read_file",
            result: { type: "text", value: "RECENT_DATA_" + "Y".repeat(200) + "_RECENT_END" },
          },
        ],
      })

      const messages = [oldToolMsg, recentToolMsg]
      const pruned = pruneToolResults(messages, customConfig)

      // Old message should be pruned
      const oldPart = (pruned[0] as ToolMessage).content[0] as ToolResultPart
      expect(oldPart.result.value as string).toContain("tool result middle pruned")

      // Recent message should be protected from normal pruning
      const recentPart = (pruned[1] as ToolMessage).content[0] as ToolResultPart
      expect(recentPart.result.value as string).toBe("RECENT_DATA_" + "Y".repeat(200) + "_RECENT_END")
      expect(recentPart.result.value as string).not.toContain("tool result middle pruned")
    })

    test("prunes even the recent tool result if it exceeds emergencyThresholdChars", () => {
      const catastrophicToolMsg = new ToolMessage({
        id: "tool_emergency",
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "call_catastrophic",
            name: "dump_db",
            result: { type: "text", value: "Z".repeat(1_000) }, // > emergencyThresholdChars (500)
          },
        ],
      })

      const messages = [catastrophicToolMsg]
      const pruned = pruneToolResults(messages, customConfig)

      const part = (pruned[0] as ToolMessage).content[0] as ToolResultPart
      expect(part.result.value as string).toContain("tool result middle pruned")
    })

    test("idempotency: running pruneToolResults twice produces identical results", () => {
      const toolMsg = new ToolMessage({
        id: "tool_1",
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "call_1",
            name: "shell",
            result: { type: "text", value: "START_" + "K".repeat(300) + "_END" },
          },
        ],
      })

      // Turn off recency protection to test idempotency on the message
      const noRecencyConfig: ToolResultPrunerConfig = {
        ...customConfig,
        recentProtectionCount: 0,
      }

      const firstPass = pruneToolResults([toolMsg], noRecencyConfig)
      const secondPass = pruneToolResults(firstPass, noRecencyConfig)

      const firstText = ((firstPass[0] as ToolMessage).content[0] as ToolResultPart).result.value
      const secondText = ((secondPass[0] as ToolMessage).content[0] as ToolResultPart).result.value

      expect(firstText).toBe(secondText)
    })

    test("does not mutate original stored message instances", () => {
      const originalValue = "ORIGINAL_START_" + "W".repeat(400) + "_ORIGINAL_END"
      const toolPart: ToolResultPart = {
        type: "tool-result",
        id: "call_orig",
        name: "shell",
        result: { type: "text", value: originalValue },
      }
      const toolMsg = new ToolMessage({
        id: "tool_orig_msg",
        role: "tool",
        content: [toolPart],
      })

      const noRecencyConfig: ToolResultPrunerConfig = {
        ...customConfig,
        recentProtectionCount: 0,
      }

      pruneToolResults([toolMsg], noRecencyConfig)

      // Original part and message must retain exact original value
      expect(toolPart.result.value).toBe(originalValue)
    })

    test("handles assistant messages with embedded tool-result parts", () => {
      const assistantMsg = new AssistantMessage({
        id: "asst_1",
        role: "assistant",
        content: [
          {
            type: "tool-result",
            id: "call_embedded",
            name: "eval",
            result: { type: "text", value: "EMBEDDED_" + "E".repeat(300) + "_END" },
          },
        ],
      })

      const noRecencyConfig: ToolResultPrunerConfig = {
        ...customConfig,
        recentProtectionCount: 0,
      }

      const pruned = pruneToolResults([assistantMsg], noRecencyConfig)
      const part = (pruned[0] as AssistantMessage).content[0] as ToolResultPart
      expect(part.result.value as string).toContain("tool result middle pruned")
    })

    test("full output retrieval: marker provides clear retrieval guidance to agent", () => {
      const toolMsg = new ToolMessage({
        id: "tool_retrieval",
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "call_retrieval",
            name: "read_large_file",
            result: { type: "text", value: "START_" + "L".repeat(500) + "_END" },
          },
        ],
      })

      const noRecencyConfig: ToolResultPrunerConfig = {
        ...customConfig,
        recentProtectionCount: 0,
      }

      const pruned = pruneToolResults([toolMsg], noRecencyConfig)
      const part = (pruned[0] as ToolMessage).content[0] as ToolResultPart
      const text = part.result.value as string
      expect(text).toContain("Full output preserved in session log")
      expect(text).toContain("tool result middle pruned")
    })
  })
})
