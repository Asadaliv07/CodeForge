/**
 * OpenForge Context Intelligence Engine (OCIE) — Context Inspector
 * Modal inspection panel displaying verified context provenance, token budgeting, and strategy diagnostics.
 */

import { createMemo } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { Button } from "@opencode/ui/button"
import { formatTokenCount } from "./context-pill"
import { getAgentIdentity } from "../agent/agent-identity"
import "./context-inspector.css"

export interface ContextInspectorProps {
  readonly tokens?: {
    readonly input: number
    readonly output: number
    readonly reasoning?: number
    readonly cache?: { readonly read: number; readonly write: number }
  }
  readonly contextLimit?: number
  readonly agentRole?: string
  readonly sourceCount?: number
  readonly sources?: readonly { path: string; relevance?: number; reason?: string }[]
  readonly onClose: () => void
}

export function ContextInspectorDialog(props: ContextInspectorProps) {
  const inputTokens = () => props.tokens?.input ?? 0
  const outputTokens = () => props.tokens?.output ?? 0
  const cacheRead = () => props.tokens?.cache?.read ?? 0
  const cacheWrite = () => props.tokens?.cache?.write ?? 0
  const contextLimit = () => props.contextLimit ?? 128_000

  const utilizationPercent = createMemo(() => {
    if (contextLimit() <= 0) return 0
    return Math.min(100, Math.round((inputTokens() / contextLimit()) * 100))
  })

  const remainingTokens = createMemo(() => Math.max(0, contextLimit() - inputTokens()))
  const identity = createMemo(() => getAgentIdentity(props.agentRole))

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Context Intelligence Inspector"
      data-component="openforge-context-inspector"
      class="openforge-context-inspector"
      tabindex="-1"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation()
          props.onClose()
        }
      }}
    >
      <div class="openforge-inspector-header">
        <div class="openforge-inspector-title">
          <Icon name="outline-brain" size="small" />
          <span>Context Intelligence Engine (OCIE)</span>
        </div>
        <Button size="small" variant="ghost-muted" aria-label="Close Context Inspector" onClick={props.onClose}>
          <Icon name="xmark-small" />
        </Button>
      </div>

      {/* 1. Token Budget Utilization */}
      <div class="openforge-inspector-section">
        <span class="openforge-inspector-section-title">Token Budget & Utilization</span>
        <div class="openforge-inspector-stats-grid">
          <div class="openforge-inspector-stat-card">
            <span class="openforge-inspector-stat-label">Prompt / Context Used</span>
            <span class="openforge-inspector-stat-value">
              {inputTokens().toLocaleString()} ({formatTokenCount(inputTokens())})
            </span>
          </div>
          <div class="openforge-inspector-stat-card">
            <span class="openforge-inspector-stat-label">Model Context Limit</span>
            <span class="openforge-inspector-stat-value">
              {contextLimit().toLocaleString()} ({formatTokenCount(contextLimit())})
            </span>
          </div>
          <div class="openforge-inspector-stat-card">
            <span class="openforge-inspector-stat-label">Completion / Generated</span>
            <span class="openforge-inspector-stat-value">{outputTokens().toLocaleString()}</span>
          </div>
          <div class="openforge-inspector-stat-card">
            <span class="openforge-inspector-stat-label">Cache Read / Write</span>
            <span class="openforge-inspector-stat-value">
              {cacheRead().toLocaleString()} / {cacheWrite().toLocaleString()}
            </span>
          </div>
          <div class="openforge-inspector-stat-card col-span-2">
            <span class="openforge-inspector-stat-label">Budget Headroom Remaining</span>
            <span class="openforge-inspector-stat-value">
              {remainingTokens().toLocaleString()} ({100 - utilizationPercent()}%)
            </span>
          </div>
        </div>

        <div class="openforge-inspector-bar" aria-hidden="true">
          <div class="openforge-inspector-bar-fill" style={{ width: `${Math.max(2, utilizationPercent())}%` }} />
        </div>
        <div class="flex justify-between text-[10px] text-v2-text-text-muted mt-1">
          <span>0 tokens</span>
          <span>{utilizationPercent()}% utilized</span>
          <span>{formatTokenCount(contextLimit())} limit</span>
        </div>
      </div>

      {/* 2. Active Role Context Strategy */}
      <div class="openforge-inspector-section">
        <span class="openforge-inspector-section-title">Active Role Strategy</span>
        <div class="openforge-inspector-note">
          <div class="flex items-center gap-2 mb-1">
            <Icon name={identity().icon} size="small" />
            <span class="font-semibold text-v2-text-text-base">{identity().name} Agent</span>
            <span class="text-[10px] text-v2-text-text-muted">({identity().roleTitle})</span>
          </div>
          <span>{identity().fullDescription}</span>
        </div>
      </div>

      {/* 3. Multi-Channel Provenance */}
      <div class="openforge-inspector-section">
        <span class="openforge-inspector-section-title">Context Channels & Provenance</span>
        <div class="grid grid-cols-3 gap-2 text-[11px]">
          <div class="p-2 rounded bg-v2-background-bg-layer-02 border border-v2-border-border-base flex flex-col gap-1">
            <span class="font-medium text-v2-text-text-base">Lexical BM25</span>
            <span class="text-[10px] text-v2-text-text-muted">Exact identifier & text matching</span>
          </div>
          <div class="p-2 rounded bg-v2-background-bg-layer-02 border border-v2-border-border-base flex flex-col gap-1">
            <span class="font-medium text-v2-text-text-base">AST Symbols</span>
            <span class="text-[10px] text-v2-text-text-muted">Functions, classes & type signatures</span>
          </div>
          <div class="p-2 rounded bg-v2-background-bg-layer-02 border border-v2-border-border-base flex flex-col gap-1">
            <span class="font-medium text-v2-text-text-base">Topology</span>
            <span class="text-[10px] text-v2-text-text-muted">Workspace imports & package graph</span>
          </div>
        </div>
      </div>

      {/* 4. Security & Privacy Invariants */}
      <div class="openforge-inspector-security">
        <Icon name="lock" size="small" />
        <span>Security Invariant: Sensitive secrets (.env files, private keys) are redacted by default.</span>
      </div>
    </div>
  )
}
