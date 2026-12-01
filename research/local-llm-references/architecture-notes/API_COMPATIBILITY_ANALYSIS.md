# Architecture Analysis: API Compatibility Standards (`openai-node`, `ollama-js`, `lmstudio.js`)

**Repositories:**
- `openai/openai-node` (Commit: `2442a0ca8a`, License: Apache-2.0)
- `ollama/ollama-js` (Commit: `c276d078ee`, License: MIT)
- `lmstudio-ai/lmstudio.js` (Commit: `2f8b0782e9`, License: MIT)

---

## 1. Executive Summary
This document analyzes the communication protocols, SSE streaming contracts, and client abstractions across the three dominant local/cloud API standards. Standardizing on the OpenAI-compatible HTTP/SSE protocol allows OpenForge to treat `llama-server`, `Ollama`, and `LM Studio` identically at the gateway layer.

---

## 2. OpenAI Protocol Contract (`openai-node`)

### 2.1 Request Schema (`POST /v1/chat/completions`)
```json
{
  "model": "local-model-id",
  "messages": [
    { "role": "system", "content": "You are a coding assistant." },
    { "role": "user", "content": "Write a function in TypeScript." }
  ],
  "stream": true,
  "temperature": 0.7,
  "max_tokens": 4096,
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "read_file",
        "description": "Read file contents",
        "parameters": { ... }
      }
    }
  ]
}
```

### 2.2 Streaming Delta Event Format (SSE)
Every chunk arrives over the HTTP connection as a Server-Sent Event formatted as:
```text
data: {"id":"chatcmpl-123","object":"chat.completion.chunk","created":1700000000,"model":"local","choices":[{"index":0,"delta":{"content":"def "},"finish_reason":null}]}

data: {"id":"chatcmpl-123","object":"chat.completion.chunk","created":1700000000,"model":"local","choices":[{"index":0,"delta":{"content":"hello():"},"finish_reason":null}]}

data: [DONE]
```

OpenForge's `@opencode/ai/providers/openai-compatible` adapter directly parses this exact SSE chunk contract.

---

## 3. Ollama Protocol Differences & Translation (`ollama-js`)
- **Native Endpoint:** Ollama provides `/api/chat` which outputs NDJSON lines (`{"message": {"role": "assistant", "content": "hello"}, "done": false}`).
- **OpenAI Endpoint:** Ollama also exposes `/v1/chat/completions` on the same port (`11434`), translating internal NDJSON into standard OpenAI SSE chunks!
- **Model Discovery:** Probed via `GET http://127.0.0.1:11434/api/tags`. Returns an array of `{ "name": "qwen2.5-coder:7b", "size": 4700000000, "details": { "family": "qwen2" } }`.

---

## 4. LM Studio Protocol Differences & Translation (`lmstudio.js`)
- **OpenAI Endpoint:** LM Studio exposes a standard OpenAI-compatible server on port `1234` (`http://127.0.0.1:1234/v1/chat/completions`).
- **Model Discovery:** Probed via `GET http://127.0.0.1:1234/v1/models`. Returns a list of currently loaded model identifiers.

---

## 5. Architectural Synthesis for OpenForge Gateway
1. **Single Internal Adapter:** OpenForge requires only **one** core local client adapter: `@opencode/ai/providers/openai-compatible`.
2. **Dynamic Endpoint Binding:**
   - For managed `llama-server`: Point adapter to `http://127.0.0.1:<dynamic_port>/v1` with authorization token.
   - For external Ollama: Point adapter to `http://127.0.0.1:11434/v1`.
   - For external LM Studio: Point adapter to `http://127.0.0.1:1234/v1`.
3. **Zero Protocol Code Duplication:** This architecture eliminates the need for separate client drivers for each tool.

