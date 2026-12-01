# CodeForge

> **Build. Understand. Ship.**

CodeForge is an intelligent local-first AI development environment for building, understanding, debugging, and improving software.

_CodeForge is an independent derivative work based on OpenCode. See [NOTICE.md](NOTICE.md) for full licensing, trademark, and attribution details._

---

### Key Capabilities

- **Intelligent Agent Orchestration:** Five specialized agent roles (Architect, Developer, Debugger, Code Reviewer, Testing) working together on complex development workflows.
- **OCIE Context Intelligence:** Deep project topology indexing, lexical and semantic code search, and token-budgeted context assembly.
- **Direct Model Integrations:** Direct connection to OpenAI, Anthropic, Google AI, DeepSeek, Qwen/Alibaba, OpenRouter, Groq, Cerebras, Together AI, Fireworks AI, Mistral, NVIDIA, and local LLMs (Ollama, LM Studio, vLLM).
- **Local-First Architecture:** Desktop-native operation, local SQLite draft persistence, terminal execution, Git worktrees, and zero external telemetry dependency.

---

### CLI Usage

```bash
# Start CodeForge in current directory
codeforge

# Continue last session
codeforge -c

# Run health diagnostics
codeforge debug doctor
```

### Desktop Application

CodeForge is packaged as a standalone desktop application for macOS, Windows, and Linux.

---

### Upstream Attribution & Licensing

CodeForge is released under the MIT License. It incorporates and derives from the open-source **OpenCode** project (`https://github.com/anomalyco/opencode`). Full license texts, notices, and contributor acknowledgments are detailed in [NOTICE.md](NOTICE.md) and the in-app Third-Party Notices.
