import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { ConfigRouting } from "@opencode/schema/config/routing"
import { resolveRoutingConfig } from "../../src/routing/routing-config.js"

describe("OpenForge Intelligent Model Routing — Configuration Schema & Loader", () => {
  test("Validates valid routing configuration object", () => {
    const raw = {
      mode: "smart",
      fallback: {
        enabled: true,
        maxAttempts: 3,
        allowPaidFallback: true,
      },
      preferences: {
        costSensitivity: "frugal",
        reasoningPriority: "high",
        preferredProviders: ["ollama", "custom-vllm"],
        allowedPaidProviders: ["openai"],
        maxCostPerMillionTokens: 10.0,
      },
    }

    const decoded = Schema.decodeUnknownSync(ConfigRouting.Info)(raw)
    expect(decoded.mode).toBe("smart")
    expect(decoded.fallback?.enabled).toBe(true)
    expect(decoded.fallback?.maxAttempts).toBe(3)
    expect(decoded.preferences?.costSensitivity).toBe("frugal")
    expect(decoded.preferences?.preferredProviders).toEqual(["ollama", "custom-vllm"])
  })

  test("Rejects invalid routing mode with schema error", () => {
    const raw = {
      mode: "invalid_mode_name",
    }
    expect(() => Schema.decodeUnknownSync(ConfigRouting.Info)(raw)).toThrow()
  })

  test("Rejects negative maxAttempts", () => {
    const raw = {
      fallback: {
        maxAttempts: -1,
      },
    }
    expect(() => Schema.decodeUnknownSync(ConfigRouting.Info)(raw)).toThrow()
  })

  test("resolveRoutingConfig falls back cleanly to defaults when configuration is omitted", () => {
    const resolved = resolveRoutingConfig(undefined)
    expect(resolved.mode).toBe("manual")
    expect(resolved.fallback.enabled).toBe(false)
    expect(resolved.fallback.maxAttempts).toBe(2)
    expect(resolved.fallback.allowPaidFallback).toBe(false)
    expect(resolved.preferences.costSensitivity).toBe("balanced")
  })

  test("resolveRoutingConfig merges partial config cleanly onto defaults", () => {
    const resolved = resolveRoutingConfig({
      routing: {
        mode: "cost",
        fallback: {
          enabled: true,
        },
      },
    } as any)

    expect(resolved.mode).toBe("cost")
    expect(resolved.fallback.enabled).toBe(true)
    expect(resolved.fallback.maxAttempts).toBe(2) // Kept default
    expect(resolved.preferences.reasoningPriority).toBe("high") // Kept default
  })
})
