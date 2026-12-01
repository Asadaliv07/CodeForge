export * as SessionLifecycleTypes from "./types.js"

import type { SessionSchema } from "../schema.js"
import type { SessionError } from "@opencode/schema/session-error"
import type { Agent } from "@opencode/schema/agent"
import type { Model } from "@opencode/schema/model"
import type { Message } from "@opencode/ai/effect"
import { Data } from "effect"

export type TurnEndReason =
  | { readonly kind: "completed" }
  | { readonly kind: "max-tokens" }
  | { readonly kind: "aborted"; readonly reason: "user" | "shutdown" | "hook" }
  | { readonly kind: "error"; readonly error: SessionError.Error }
  | { readonly kind: "blocked"; readonly reason: string }

export type PreStepDecision = Data.TaggedEnum<{
  Enter: { readonly messages: ReadonlyArray<Message> }
  Reject: { readonly reason: string }
}>
export const PreStepDecision = Data.taggedEnum<PreStepDecision>()

export type RequestErrorDecision = Data.TaggedEnum<{
  Retry: { readonly delayMillis?: number }
  Fail: { readonly error: SessionError.Error }
}>
export const RequestErrorDecision = Data.taggedEnum<RequestErrorDecision>()

export interface TurnStartPayload {
  readonly sessionID: SessionSchema.ID
  readonly turn: number
  readonly started: number
  readonly promotable?: string
  readonly agent?: Agent.ID
}

export interface TurnStoppingPayload {
  readonly sessionID: SessionSchema.ID
  readonly turn: number
}

export interface TurnEndPayload {
  readonly sessionID: SessionSchema.ID
  readonly turn: number
  readonly steps: number
  readonly reason: TurnEndReason
  readonly durationMs: number
}

export interface PreStepPayload {
  readonly sessionID: SessionSchema.ID
  readonly turn: number
  readonly step: number
  readonly agent: Agent.ID
  readonly model: Model.Ref
  readonly messages: ReadonlyArray<Message>
}

export interface RequestErrorPayload {
  readonly sessionID: SessionSchema.ID
  readonly turn: number
  readonly step: number
  readonly agent: Agent.ID
  readonly model: Model.Ref
  readonly error: SessionError.Error
  readonly attempt: number
  readonly defaultDelay: number
}

