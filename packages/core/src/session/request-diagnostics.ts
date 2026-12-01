import { Effect } from "effect"

export type RequestLifecycleEvent =
  | "MESSAGE_SUBMITTED"
  | "REQUEST_CREATED"
  | "PROVIDER_SELECTED"
  | "API_REQUEST_STARTED"
  | "API_RESPONSE_RECEIVED"
  | "STREAM_STARTED"
  | "STREAM_CHUNK_RECEIVED"
  | "TOOL_CALL_STARTED"
  | "TOOL_CALL_COMPLETED"
  | "RESPONSE_COMPLETED"
  | "REQUEST_FAILED"
  | "REQUEST_CANCELLED"

export interface RequestDiagnosticMetadata {
  readonly requestID?: string
  readonly sessionID?: string
  readonly messageID?: string
  readonly providerID?: string
  readonly modelID?: string
  readonly agent?: string
  readonly turn?: number
  readonly step?: number
  readonly durationMs?: number
  readonly chunkCount?: number
  readonly chunkType?: string
  readonly status?: number
  readonly finishReason?: string
  readonly toolName?: string
  readonly toolCallID?: string
  readonly errorType?: string
  readonly reason?: string
}

/**
 * Emits a structured request-lifecycle log entry without ever logging API keys,
 * authorization headers, or user/model content.
 */
export const logRequestEvent = (event: RequestLifecycleEvent, metadata: RequestDiagnosticMetadata = {}) =>
  Effect.logInfo(`request.lifecycle.${event}`, {
    lifecycleEvent: event,
    timestamp: new Date().toISOString(),
    ...metadata,
  })

