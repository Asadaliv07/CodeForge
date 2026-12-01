import http from "node:http"
import { RUNTIME_CONFIG } from "./config.js"
import { type InferenceRequest, type InferenceStreamEvent } from "./types.js"
import { InferenceError, InferenceCancelledError } from "./errors.js"

export interface GenerationResult {
  text: string
  tokensGenerated: number
  finishReason: string
  durationMs: number
}

/**
 * Executes a streaming inference request against the local llama-server /v1/chat/completions endpoint.
 */
export async function* streamInference(
  port: number,
  apiKey: string,
  modelId: string,
  request: InferenceRequest,
): AsyncGenerator<InferenceStreamEvent, void, unknown> {
  const startTime = Date.now()
  let fullText = ""
  let tokensGenerated = 0
  let finishReason = "stop"

  yield { type: "start", modelId }

  const messages: Array<{ role: string; content: string }> = []
  if (request.system && request.system.trim().length > 0) {
    messages.push({ role: "system", content: request.system })
  }
  messages.push({ role: "user", content: request.prompt })

  const payload: Record<string, unknown> = {
    model: modelId,
    messages,
    stream: true,
  }

  if (typeof request.temperature === "number") payload.temperature = request.temperature
  if (typeof request.topP === "number") payload.top_p = request.topP
  if (typeof request.maxTokens === "number") payload.max_tokens = request.maxTokens
  if (request.stopSequences && request.stopSequences.length > 0) payload.stop = [...request.stopSequences]

  const payloadBytes = Buffer.from(JSON.stringify(payload), "utf-8")

  const queue: Array<InferenceStreamEvent | { error: unknown } | { done: true }> = []
  let notify: (() => void) | null = null

  function pushItem(item: (typeof queue)[0]) {
    queue.push(item)
    if (notify) {
      const fn = notify
      notify = null
      fn()
    }
  }

  let httpRequest: http.ClientRequest | null = null

  let isCancelled = Boolean(request.signal?.aborted)

  const req = http.request(
    {
      hostname: RUNTIME_CONFIG.LOOPBACK_HOST,
      port,
      path: "/v1/chat/completions",
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Content-Length": payloadBytes.byteLength,
        Accept: "text/event-stream",
      },
      signal: request.signal,
    },
    (res) => {
      if (res.statusCode !== 200) {
        let errBody = ""
        res.on("data", (chunk) => {
          errBody += chunk
        })
        res.on("end", () => {
          pushItem({
            error: new InferenceError({
              message: `Inference failed with HTTP status ${res.statusCode}: ${errBody}`,
              statusCode: res.statusCode,
              responseBody: errBody,
            }),
          })
        })
        return
      }

      let buffer = ""

      res.on("data", (chunk: Buffer) => {
        const str = chunk.toString("utf-8")
        buffer += str
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? "" // Retain incomplete line

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed.startsWith("data:")) continue
          const dataStr = trimmed.slice(5).trim()
          if (dataStr === "[DONE]") {
            pushItem({
              type: "completion",
              fullText,
              tokensGenerated,
              finishReason,
              durationMs: Date.now() - startTime,
            })
            pushItem({ done: true })
            return
          }

          try {
            const parsed = JSON.parse(dataStr)
            const choice = parsed.choices?.[0]
            const deltaText = choice?.delta?.content ?? choice?.delta?.reasoning_content
            if (deltaText && deltaText.length > 0) {
              fullText += deltaText
              tokensGenerated += 1
              pushItem({ type: "delta", text: deltaText })
            }
            if (choice?.finish_reason) {
              finishReason = choice.finish_reason
            }
            if (parsed.timings?.predicted_n) {
              tokensGenerated = parsed.timings.predicted_n
            }
            if (parsed.usage) {
              pushItem({
                type: "usage",
                promptTokens: parsed.usage.prompt_tokens ?? 0,
                completionTokens: parsed.usage.completion_tokens ?? tokensGenerated,
                totalTokens: parsed.usage.total_tokens ?? 0,
              })
            }
          } catch {
            // Ignore malformed intermediate JSON chunk
          }
        }
      })

      res.on("end", () => {
        pushItem({
          type: "completion",
          fullText,
          tokensGenerated,
          finishReason,
          durationMs: Date.now() - startTime,
        })
        pushItem({ done: true })
      })

      res.on("error", (err) => {
        if (
          isCancelled ||
          request.signal?.aborted ||
          err.name === "AbortError" ||
          err.message.includes("abort") ||
          (request.signal && (err.message.includes("socket hang up") || err.message.includes("ECONNRESET")))
        ) {
          if (!isCancelled) {
            isCancelled = true
            pushItem({
              type: "cancelled",
              durationMs: Date.now() - startTime,
            })
            pushItem({
              error: new InferenceCancelledError({
                message: "Inference was cancelled by caller",
                durationMs: Date.now() - startTime,
              }),
            })
          }
          return
        }
        pushItem({ error: new InferenceError({ message: `HTTP stream error: ${err.message}` }) })
      })
    },
  )

  httpRequest = req

  if (request.signal) {
    if (request.signal.aborted) {
      isCancelled = true
      pushItem({
        type: "cancelled",
        durationMs: 0,
      })
      pushItem({
        error: new InferenceCancelledError({
          message: "Inference was cancelled by caller",
          durationMs: 0,
        }),
      })
      req.destroy()
    } else {
      request.signal.addEventListener(
        "abort",
        () => {
          if (!isCancelled) {
            isCancelled = true
            pushItem({
              type: "cancelled",
              durationMs: Date.now() - startTime,
            })
            pushItem({
              error: new InferenceCancelledError({
                message: "Inference was cancelled by caller",
                durationMs: Date.now() - startTime,
              }),
            })
          }
          if (httpRequest && !httpRequest.destroyed) {
            httpRequest.destroy()
          }
        },
        { once: true },
      )
    }
  }

  req.on("error", (err) => {
    if (
      isCancelled ||
      request.signal?.aborted ||
      err.name === "AbortError" ||
      err.message.includes("abort") ||
      (request.signal && (err.message.includes("socket hang up") || err.message.includes("ECONNRESET")))
    ) {
      if (!isCancelled) {
        isCancelled = true
        pushItem({
          type: "cancelled",
          durationMs: Date.now() - startTime,
        })
        pushItem({
          error: new InferenceCancelledError({
            message: "Inference was cancelled by caller",
            durationMs: Date.now() - startTime,
          }),
        })
      }
      return
    }
    pushItem({
      error: new InferenceError({
        message: `HTTP connection to llama-server failed: ${err.message}`,
      }),
    })
  })

  req.write(payloadBytes)
  req.end()

  try {
    while (true) {
      if (queue.length === 0) {
        await new Promise<void>((res) => {
          notify = res
        })
      }

      const item = queue.shift()
      if (!item) continue

      if ("done" in item) {
        break
      }

      if ("error" in item) {
        throw item.error
      }

      yield item
    }
  } finally {
    if (httpRequest && !httpRequest.destroyed) {
      httpRequest.destroy()
    }
  }
}

/**
 * Buffered non-streaming inference execution helper.
 */
export async function generateText(
  port: number,
  apiKey: string,
  modelId: string,
  request: InferenceRequest,
): Promise<GenerationResult> {
  let fullText = ""
  let tokensGenerated = 0
  let finishReason = "stop"
  let durationMs = 0

  for await (const event of streamInference(port, apiKey, modelId, request)) {
    if (event.type === "completion") {
      fullText = event.fullText
      tokensGenerated = event.tokensGenerated
      finishReason = event.finishReason
      durationMs = event.durationMs
    }
  }

  return {
    text: fullText,
    tokensGenerated,
    finishReason,
    durationMs,
  }
}
