import { type Component, createSignal, For, onMount, Show } from "solid-js"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Button } from "@opencode/ui/button"
import { TextInput } from "@opencode/ui/text-input"
import { Spinner } from "@opencode/ui/spinner"
import { Icon } from "@opencode/ui/icon"
import { useServerSDK } from "@/runtime/server/client"
import { CapabilityBadge } from "./capability-badge"

export interface ImportModelModalProps {
  filePath: string
  onClose: () => void
  onSuccess: (record: any) => void
}

export const ImportModelModal: Component<ImportModelModalProps> = (props) => {
  const serverSdk = useServerSDK()

  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)
  const [preview, setPreview] = createSignal<any | null>(null)
  const [modelName, setModelName] = createSignal("")
  const [contextLimit, setContextLimit] = createSignal(4096)
  const [gpuLayers, setGpuLayers] = createSignal<number | "auto">("auto")
  const [saving, setSaving] = createSignal(false)

  const loadPreview = async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await serverSdk.api.localModel.preview({
        filePath: props.filePath,
      })
      setPreview(result)
      setModelName(result.suggestedName)
      setContextLimit(
        result.recommendedRuntimeSettings?.customContextLimit ?? result.metadata?.contextLength?.native ?? 4096,
      )
      setGpuLayers(result.recommendedRuntimeSettings?.gpuLayers ?? "auto")
    } catch (err: any) {
      setError(err?.message ?? "Failed to parse GGUF model file header.")
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void loadPreview()
  })

  const handleImport = async () => {
    const p = preview()
    if (!p) return

    setSaving(true)
    try {
      const record = await serverSdk.api.localModel.register({
        name: modelName().trim() || p.suggestedName,
        filePath: p.canonicalPath,
        fileSizeBytes: p.fileSizeBytes,
        fileHash: p.headerSha256,
        architecture: p.metadata.architecture.raw,
        parameterCount: p.metadata.parameterCount.formatted,
        quantization: p.metadata.quantization.tag,
        contextLength: p.metadata.contextLength.native,
        capabilities: {
          tools:
            p.metadata.capabilities.toolCalling.status === "detected" ||
            p.metadata.capabilities.toolCalling.status === "likely",
          vision:
            p.metadata.capabilities.vision.status === "detected" || p.metadata.capabilities.vision.status === "likely",
          reasoning:
            p.metadata.capabilities.reasoning.status === "detected" ||
            p.metadata.capabilities.reasoning.status === "likely",
        },
        runtimeSettings: {
          gpuLayers: gpuLayers(),
          customContextLimit: contextLimit(),
          temperature: p.recommendedRuntimeSettings?.temperature ?? 0.7,
          threads: p.recommendedRuntimeSettings?.threads ?? 4,
        },
      })
      props.onSuccess(record)
      props.onClose()
    } catch (err: any) {
      setError(err?.message ?? "Failed to register local model.")
      setSaving(false)
    }
  }

  return (
    <Dialog size="large">
      <DialogHeader>
        <DialogTitleGroup
          title="Import Local Model (.gguf)"
          description="Inspect extracted metadata, verify capabilities, and configure runtime settings before registering."
        />
      </DialogHeader>

      <DialogBody class="flex flex-col gap-5 py-2">
        <Show when={loading()}>
          <div class="flex flex-col items-center justify-center py-12 gap-3">
            <Spinner class="w-6 h-6 text-v2-text-text-base" />
            <div class="text-[13px] font-medium text-v2-text-text-base">Inspecting GGUF binary header...</div>
            <div class="text-[11px] text-v2-text-text-muted">
              Reading key-value metadata and tensor descriptors without loading weights
            </div>
          </div>
        </Show>

        <Show when={error()}>
          <div class="p-3 bg-v2-state-bg-error border border-v2-state-border-error rounded-md text-[12px] text-v2-state-fg-error flex flex-col gap-2">
            <div class="font-semibold flex items-center gap-1.5">
              <Icon name="circle-x" class="w-4 h-4" />
              <span>GGUF Inspection Error</span>
            </div>
            <div>{error()}</div>
            <Button variant="neutral" size="small" onClick={() => void loadPreview()}>
              Try Again
            </Button>
          </div>
        </Show>

        <Show when={!loading() && preview()}>
          {(() => {
            const p = preview()!
            const meta = p.metadata

            return (
              <div class="flex flex-col gap-4 text-[12px]">
                {/* Duplicate Callout */}
                <Show when={p.isDuplicate}>
                  <div class="p-2.5 bg-v2-state-bg-warning border border-v2-state-border-warning rounded-md text-v2-state-fg-warning flex items-start gap-2">
                    <Icon name="info" class="w-4 h-4 mt-0.5 shrink-0" />
                    <div>
                      <span class="font-semibold">Notice:</span> This model file is already registered in CodeForge.
                      Registering again will update its settings.
                    </div>
                  </div>
                </Show>

                {/* File Overview Bar */}
                <div class="p-3 bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded-md flex flex-col gap-1.5">
                  <div class="flex items-center justify-between text-v2-text-text-muted text-[11px]">
                    <span class="font-mono truncate max-w-md" title={p.canonicalPath}>
                      {p.canonicalPath}
                    </span>
                    <span class="shrink-0 font-medium text-v2-text-text-base">{p.fileSizeBytesFormatted}</span>
                  </div>
                  <div class="flex items-center gap-3 text-[11px] text-v2-text-text-muted">
                    <span>
                      Format: <strong class="text-v2-text-text-base">GGUF v{p.version}</strong>
                    </span>
                    <span>•</span>
                    <span>
                      Architecture: <strong class="text-v2-text-text-base">{meta.architecture.display}</strong>
                    </span>
                    <span>•</span>
                    <span>
                      Tensors: <strong class="text-v2-text-text-base">{meta.general.tensorCount}</strong>
                    </span>
                  </div>
                </div>

                {/* Model Display Name */}
                <div class="flex flex-col gap-1.5">
                  <label class="text-[12px] font-semibold text-v2-text-text-base">Model Display Name</label>
                  <TextInput
                    value={modelName()}
                    onInput={(e) => setModelName(e.currentTarget.value)}
                    placeholder={p.suggestedName}
                  />
                  <span class="text-[11px] text-v2-text-text-muted">
                    How this model will be identified throughout CodeForge
                  </span>
                </div>

                {/* Spec Badges Grid */}
                <div class="grid grid-cols-3 gap-2">
                  <div class="p-2.5 bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded flex flex-col gap-0.5">
                    <span class="text-[10px] uppercase font-semibold text-v2-text-text-muted">Parameters</span>
                    <span class="text-[13px] font-bold text-v2-text-text-base">{meta.parameterCount.formatted}</span>
                    <span class="text-[10px] text-v2-text-text-muted">Source: {meta.parameterCount.source}</span>
                  </div>

                  <div class="p-2.5 bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded flex flex-col gap-0.5">
                    <span class="text-[10px] uppercase font-semibold text-v2-text-text-muted">Quantization</span>
                    <span class="text-[13px] font-bold text-v2-text-text-base">{meta.quantization.tag}</span>
                    <span class="text-[10px] text-v2-text-text-muted">Format: GGUF</span>
                  </div>

                  <div class="p-2.5 bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded flex flex-col gap-0.5">
                    <span class="text-[10px] uppercase font-semibold text-v2-text-text-muted">Native Context</span>
                    <span class="text-[13px] font-bold text-v2-text-text-base">
                      {meta.contextLength.native.toLocaleString()}
                    </span>
                    <span class="text-[10px] text-v2-text-text-muted">tokens max</span>
                  </div>
                </div>

                {/* Inferred Capabilities */}
                <div class="flex flex-col gap-2 p-3 bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded-md">
                  <span class="text-[11px] font-semibold uppercase text-v2-text-text-muted">Capabilities Detected</span>
                  <div class="flex flex-wrap gap-2">
                    <CapabilityBadge
                      type="tools"
                      status={meta.capabilities.toolCalling.status}
                      reason={meta.capabilities.toolCalling.reason}
                    />
                    <CapabilityBadge
                      type="vision"
                      status={meta.capabilities.vision.status}
                      reason={meta.capabilities.vision.reason}
                    />
                    <CapabilityBadge
                      type="reasoning"
                      status={meta.capabilities.reasoning.status}
                      reason={meta.capabilities.reasoning.reason}
                    />
                  </div>
                  <div class="text-[11px] text-v2-text-text-muted mt-1 space-y-1">
                    <div>
                      • <strong>Tool Calling:</strong> {meta.capabilities.toolCalling.reason}
                    </div>
                    <Show when={meta.capabilities.vision.status !== "unsupported"}>
                      <div>
                        • <strong>Vision:</strong> {meta.capabilities.vision.reason}
                      </div>
                    </Show>
                    <Show when={meta.capabilities.reasoning.status !== "unsupported"}>
                      <div>
                        • <strong>Reasoning:</strong> {meta.capabilities.reasoning.reason}
                      </div>
                    </Show>
                  </div>
                </div>

                {/* Runtime Configuration */}
                <div class="flex flex-col gap-3 p-3 bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded-md">
                  <span class="text-[11px] font-semibold uppercase text-v2-text-text-muted">Runtime Settings</span>

                  <div class="flex flex-col gap-1.5">
                    <div class="flex items-center justify-between">
                      <label class="text-[11px] font-medium text-v2-text-text-base">Context Limit</label>
                      <span class="text-[11px] font-mono text-v2-text-text-muted">
                        {contextLimit().toLocaleString()} tokens
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1024}
                      max={meta.contextLength.native}
                      step={1024}
                      value={contextLimit()}
                      onInput={(e) => setContextLimit(Number(e.currentTarget.value))}
                      class="w-full accent-[var(--v2-background-bg-accent)] cursor-pointer"
                    />
                    <span class="text-[10px] text-v2-text-text-muted">
                      Allocates KV memory during execution (defaults to recommended safe ceiling)
                    </span>
                  </div>

                  <div class="flex flex-col gap-1.5">
                    <label class="text-[11px] font-medium text-v2-text-text-base">GPU Acceleration / Offload</label>
                    <div class="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        class={`p-2 rounded border text-left text-[11px] transition-all ${
                          gpuLayers() === "auto"
                            ? "bg-v2-background-bg-accent-subtle border-v2-border-border-accent text-v2-text-text-accent font-semibold"
                            : "bg-v2-background-bg-layer-02 border-v2-border-border-muted text-v2-text-text-muted"
                        }`}
                        onClick={() => setGpuLayers("auto")}
                      >
                        <div>Auto (Recommended)</div>
                        <div class="text-[9px] opacity-70">Detect Metal / CUDA</div>
                      </button>

                      <button
                        type="button"
                        class={`p-2 rounded border text-left text-[11px] transition-all ${
                          gpuLayers() === 99
                            ? "bg-v2-background-bg-accent-subtle border-v2-border-border-accent text-v2-text-text-accent font-semibold"
                            : "bg-v2-background-bg-layer-02 border-v2-border-border-muted text-v2-text-text-muted"
                        }`}
                        onClick={() => setGpuLayers(99)}
                      >
                        <div>Full GPU</div>
                        <div class="text-[9px] opacity-70">Offload all layers</div>
                      </button>

                      <button
                        type="button"
                        class={`p-2 rounded border text-left text-[11px] transition-all ${
                          gpuLayers() === 0
                            ? "bg-v2-background-bg-accent-subtle border-v2-border-border-accent text-v2-text-text-accent font-semibold"
                            : "bg-v2-background-bg-layer-02 border-v2-border-border-muted text-v2-text-text-muted"
                        }`}
                        onClick={() => setGpuLayers(0)}
                      >
                        <div>CPU Only</div>
                        <div class="text-[9px] opacity-70">0 GPU layers</div>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Warnings Callout */}
                <Show when={meta.warnings.length > 0}>
                  <div class="p-2.5 bg-v2-state-bg-warning border border-v2-state-border-warning rounded text-v2-state-fg-warning text-[11px] flex flex-col gap-1">
                    <span class="font-semibold">Model Warnings:</span>
                    <For each={meta.warnings}>{(w: string) => <div>• {w}</div>}</For>
                  </div>
                </Show>

                {/* Milestone Scope Disclaimer */}
                <div class="text-[10px] text-v2-text-text-muted italic bg-v2-background-bg-layer-02 border border-v2-border-border-muted p-2 rounded">
                  * Importing registers this model with CodeForge and configures local runtime defaults.
                </div>
              </div>
            )
          })()}
        </Show>
      </DialogBody>

      <DialogFooter>
        <Button variant="neutral" onClick={props.onClose} disabled={saving()}>
          Cancel
        </Button>
        <Button variant="contrast" onClick={handleImport} disabled={loading() || saving() || !preview()}>
          {saving() ? "Registering..." : "Import Model"}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
