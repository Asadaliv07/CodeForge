import {
  type Component,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { Button } from "@opencode/ui/button"
import { Spinner } from "@opencode/ui/spinner"
import { useServerSDK } from "@/runtime/server/client"
import type {
  DiscoveredModelDetail,
  DiscoveredModelSummary,
  HardwareCompatibilityReport,
  ModelVariant,
} from "@opencode/schema/model-library"

export interface ModelDetailModalProps {
  modelSummary: DiscoveredModelSummary
  onClose: () => void
  onDownloadStarted?: () => void
}

export const ModelDetailModal: Component<ModelDetailModalProps> = (props) => {
  const serverSdk = useServerSDK()
  const [detail, setDetail] = createSignal<DiscoveredModelDetail | null>(null)
  const [loading, setLoading] = createSignal(true)
  const [compatReport, setCompatReport] = createSignal<HardwareCompatibilityReport | null>(null)
  const [downloadingFile, setDownloadingFile] = createSignal<string | null>(null)
  const [downloadError, setDownloadError] = createSignal<string | null>(null)
  const [downloadSuccess, setDownloadSuccess] = createSignal<string | null>(null)

  const isOllama = () => props.modelSummary.source === "ollama"

  onMount(async () => {
    try {
      const data = await serverSdk.api.modelLibrary.detail({
        source: props.modelSummary.source,
        modelId: props.modelSummary.id,
      })
      setDetail(data)

      // Fetch compatibility estimate for the first variant or default size
      const defaultSize =
        data?.summary.variants[0]?.sizeBytes || 4_800_000_000
      const compat = await serverSdk.api.modelLibrary.compatibility({
        fileSizeBytes: defaultSize,
        parameterCount: props.modelSummary.parameterCount,
        contextLength: data?.contextLength || 4096,
      })
      setCompatReport(compat)
    } catch {
      // Fallback
    } finally {
      setLoading(false)
    }
  })

  const handleStartDownload = async (variant: ModelVariant) => {
    setDownloadingFile(variant.filename)
    setDownloadError(null)
    setDownloadSuccess(null)

    try {
      await serverSdk.api.modelLibrary.startDownload({
        modelId: props.modelSummary.id,
        modelName: props.modelSummary.name,
        source: props.modelSummary.source,
        filename: variant.filename,
        downloadUrl: variant.downloadUrl,
        expectedSha256: variant.sha256,
        totalBytes: variant.sizeBytes,
      })
      setDownloadSuccess(`Download started for ${variant.filename}.`)
      props.onDownloadStarted?.()
    } catch (err: any) {
      setDownloadError(err?.message ?? String(err))
    } finally {
      setDownloadingFile(null)
    }
  }

  const formatGb = (bytes?: number) => {
    if (!bytes) return "0.0 GB"
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  }

  return (
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-in fade-in duration-150 motion-reduce:animate-none"
      onClick={props.onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={props.modelSummary.name}
        class="flex flex-col w-full max-w-3xl max-h-[90vh] bg-v2-background-bg-base border border-v2-border-border-base rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div class="flex items-center justify-between px-6 py-4 border-b border-v2-border-border-muted bg-v2-background-bg-layer-01">
          <div class="flex items-center gap-2.5 min-w-0">
            <span
              class={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded border ${
                isOllama()
                  ? "bg-v2-state-bg-warning text-v2-state-fg-warning border-v2-state-border-warning"
                  : "bg-v2-state-bg-info text-v2-state-fg-info border-v2-state-border-info"
              }`}
            >
              {isOllama() ? "Ollama Library" : "Hugging Face"}
            </span>
            <h3 class="text-[16px] font-semibold text-v2-text-text-base truncate">
              {props.modelSummary.name}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close model details"
            class="p-1.5 rounded text-v2-text-text-muted hover:text-v2-text-text-base hover:bg-v2-background-bg-layer-02 transition-colors"
            onClick={props.onClose}
          >
            <Icon name="x" class="w-4 h-4" />
          </button>
        </div>

        {/* Modal Scrollable Content */}
        <div class="flex-1 overflow-y-auto p-6 space-y-6">
          <Show when={loading()}>
            <div class="flex flex-col items-center justify-center py-12 gap-3 text-v2-text-text-muted">
              <Spinner class="w-6 h-6 animate-spin motion-reduce:animate-none text-v2-icon-icon-accent" />
              <span class="text-[13px]">Retrieving model specifications and variants...</span>
            </div>
          </Show>

          <Show when={!loading()}>
            {/* Publisher & Repo link */}
            <div class="flex items-center justify-between text-[12px] text-v2-text-text-muted pb-3 border-b border-v2-border-border-muted">
              <div class="flex items-center gap-1.5">
                <span>Published by:</span>
                <span class="font-medium text-v2-text-text-base">{props.modelSummary.publisher}</span>
              </div>
              <Show when={detail()?.repositoryUrl}>
                <a
                  href={detail()!.repositoryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex items-center gap-1 text-v2-text-text-accent hover:underline"
                >
                  <span>View Repository</span>
                  <Icon name="arrow-up-right" class="w-3.5 h-3.5" />
                </a>
              </Show>
            </div>

            {/* Description */}
            <div>
              <h5 class="text-[12px] font-bold uppercase tracking-wider text-v2-text-text-muted mb-2">
                About this Model
              </h5>
              <p class="text-[13px] text-v2-text-text-base leading-relaxed bg-v2-background-bg-layer-01 p-3.5 rounded-lg border border-v2-border-border-base whitespace-pre-line">
                {detail()?.fullDescription || props.modelSummary.description}
              </p>
            </div>

            {/* Technical Specifications */}
            <div>
              <h5 class="text-[12px] font-bold uppercase tracking-wider text-v2-text-text-muted mb-2">
                Technical Specifications
              </h5>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
                <div class="p-2.5 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-base">
                  <div class="text-[11px] text-v2-text-text-muted">Parameter Count</div>
                  <div class="font-semibold text-v2-text-text-base font-mono mt-0.5">
                    {props.modelSummary.parameterCount}
                  </div>
                </div>
                <div class="p-2.5 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-base">
                  <div class="text-[11px] text-v2-text-text-muted">Architecture</div>
                  <div class="font-semibold text-v2-text-text-base uppercase mt-0.5">
                    {props.modelSummary.architecture}
                  </div>
                </div>
                <div class="p-2.5 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-base">
                  <div class="text-[11px] text-v2-text-text-muted">Max Context</div>
                  <div class="font-semibold text-v2-text-text-base mt-0.5">
                    {detail()?.contextLength ? `${detail()!.contextLength.toLocaleString()} tokens` : "32,768 tokens"}
                  </div>
                </div>
                <div class="p-2.5 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-base">
                  <div class="text-[11px] text-v2-text-text-muted">License</div>
                  <div class="font-semibold text-v2-text-text-base mt-0.5 truncate">
                    {props.modelSummary.license}
                  </div>
                </div>
              </div>
            </div>

            {/* Capabilities with Evidence Tiers */}
            <div>
              <h5 class="text-[12px] font-bold uppercase tracking-wider text-v2-text-text-muted mb-2">
                Capabilities & Evidence
              </h5>
              <div class="grid grid-cols-3 gap-2 text-[12px]">
                <div class="p-2.5 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-base">
                  <div class="flex items-center justify-between mb-1">
                    <span class="font-medium text-v2-text-text-base">Tool Calling</span>
                    <Show
                      when={props.modelSummary.capabilities.tools}
                      fallback={<span class="text-[11px] text-v2-state-fg-error">Unsupported</span>}
                    >
                      <span class="text-[11px] text-v2-state-fg-success font-medium">Supported</span>
                    </Show>
                  </div>
                  <div class="text-[10px] text-v2-text-text-muted">
                    Evidence: <span class="capitalize">{props.modelSummary.capabilityEvidence.tools}</span>
                  </div>
                </div>

                <div class="p-2.5 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-base">
                  <div class="flex items-center justify-between mb-1">
                    <span class="font-medium text-v2-text-text-base">Vision</span>
                    <Show
                      when={props.modelSummary.capabilities.vision}
                      fallback={<span class="text-[11px] text-v2-state-fg-error">Unsupported</span>}
                    >
                      <span class="text-[11px] text-v2-state-fg-success font-medium">Supported</span>
                    </Show>
                  </div>
                  <div class="text-[10px] text-v2-text-text-muted">
                    Evidence: <span class="capitalize">{props.modelSummary.capabilityEvidence.vision}</span>
                  </div>
                </div>

                <div class="p-2.5 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-base">
                  <div class="flex items-center justify-between mb-1">
                    <span class="font-medium text-v2-text-text-base">Reasoning</span>
                    <Show
                      when={props.modelSummary.capabilities.reasoning}
                      fallback={<span class="text-[11px] text-v2-state-fg-error">Unsupported</span>}
                    >
                      <span class="text-[11px] text-v2-state-fg-success font-medium">Supported</span>
                    </Show>
                  </div>
                  <div class="text-[10px] text-v2-text-text-muted">
                    Evidence: <span class="capitalize">{props.modelSummary.capabilityEvidence.reasoning}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Hardware Compatibility & Memory Advisor */}
            <Show when={compatReport()}>
              <div class="p-4 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 space-y-3">
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-2">
                    <Icon name="shield-check" class="w-4 h-4 text-v2-icon-icon-accent" />
                    <span class="text-[13px] font-semibold text-v2-text-text-base">
                      Hardware & Resource Compatibility
                    </span>
                  </div>
                  <span
                    class={`text-[11px] font-semibold px-2 py-0.5 rounded capitalize border ${
                      compatReport()!.tier === "likely_compatible"
                        ? "bg-v2-state-bg-success text-v2-state-fg-success border-v2-state-border-success"
                        : compatReport()!.tier === "potentially_compatible"
                        ? "bg-v2-state-bg-warning text-v2-state-fg-warning border-v2-state-border-warning"
                        : "bg-v2-state-bg-error text-v2-state-fg-error border-v2-state-border-error"
                    }`}
                  >
                    {compatReport()!.tier.replace("_", " ")}
                  </span>
                </div>

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div>
                    <span class="text-v2-text-text-muted">Model Weights:</span>
                    <div class="font-mono text-v2-text-text-base">
                      {formatGb(compatReport()!.estimatedWeightsBytes)}
                    </div>
                  </div>
                  <div>
                    <span class="text-v2-text-text-muted">KV Cache Buffer:</span>
                    <div class="font-mono text-v2-text-text-base">
                      {formatGb(compatReport()!.estimatedKvCacheBytes)}
                    </div>
                  </div>
                  <div>
                    <span class="text-v2-text-text-muted">Total Estimated:</span>
                    <div class="font-mono font-semibold text-v2-text-text-base">
                      {formatGb(compatReport()!.totalEstimatedBytes)}
                    </div>
                  </div>
                  <div>
                    <span class="text-v2-text-text-muted">System RAM:</span>
                    <div class="font-mono text-v2-text-text-base">
                      {formatGb(compatReport()!.hostTotalMemoryBytes)} ({compatReport()!.gpuBackend.toUpperCase()})
                    </div>
                  </div>
                </div>

                <Show when={compatReport()!.warning}>
                  <p class="text-[11px] text-v2-state-fg-warning leading-tight">
                    {compatReport()!.warning}
                  </p>
                </Show>

                <p class="text-[10px] text-v2-text-text-muted italic">
                  Note: Memory requirements are mathematically estimated from model architecture and context limits. Performance depends on active GPU layer offload.
                </p>
              </div>
            </Show>

            {/* Download Status Banners */}
            <Show when={downloadError()}>
              <div class="p-3 rounded bg-v2-state-bg-error border border-v2-state-border-error text-v2-state-fg-error text-[12px]">
                {downloadError()}
              </div>
            </Show>
            <Show when={downloadSuccess()}>
              <div class="p-3 rounded bg-v2-state-bg-success border border-v2-state-border-success text-v2-state-fg-success text-[12px]">
                {downloadSuccess()}
              </div>
            </Show>

            {/* Available Variants Table */}
            <div>
              <h5 class="text-[12px] font-bold uppercase tracking-wider text-v2-text-text-muted mb-2">
                Available Quantizations & Files
              </h5>

              <Show
                when={detail()?.summary.variants && detail()!.summary.variants.length > 0}
                fallback={
                  <div class="p-4 text-center text-v2-text-text-muted text-[12px] border border-v2-border-border-base rounded bg-v2-background-bg-layer-01">
                    No downloadable GGUF files found for this repository.
                  </div>
                }
              >
                <div class="border border-v2-border-border-base rounded-lg overflow-hidden bg-v2-background-bg-layer-01">
                  <table class="w-full text-left text-[12px]">
                    <thead class="bg-v2-background-bg-layer-02 border-b border-v2-border-border-muted text-[11px] text-v2-text-text-muted">
                      <tr>
                        <th class="p-2.5">File Name</th>
                        <th class="p-2.5">Quantization</th>
                        <th class="p-2.5">File Size</th>
                        <th class="p-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-v2-border-border-muted">
                      <For each={detail()!.summary.variants}>
                        {(variant) => (
                          <tr class="hover:bg-v2-background-bg-layer-02/60 transition-colors">
                            <td class="p-2.5 font-mono text-[11px] text-v2-text-text-base truncate max-w-[200px]" title={variant.filename}>
                              {variant.filename}
                            </td>
                            <td class="p-2.5">
                              <span class="px-1.5 py-0.5 rounded bg-v2-background-bg-layer-02 border border-v2-border-border-muted text-[10px] font-mono text-v2-text-text-muted">
                                {variant.quantization}
                              </span>
                            </td>
                            <td class="p-2.5 font-mono text-v2-text-text-muted">
                              {formatGb(variant.sizeBytes)}
                            </td>
                            <td class="p-2.5 text-right">
                              <Button
                                variant="contrast"
                                class="text-[11px] h-7 px-3"
                                disabled={downloadingFile() === variant.filename}
                                onClick={() => handleStartDownload(variant)}
                              >
                                <Show
                                  when={downloadingFile() === variant.filename}
                                  fallback={isOllama() ? "Pull Model" : "Download"}
                                >
                                  <Spinner class="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
                                </Show>
                              </Button>
                            </td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </Show>
            </div>
          </Show>
        </div>

        {/* Modal Footer */}
        <div class="px-6 py-3 border-t border-v2-border-border-muted bg-v2-background-bg-layer-01 flex items-center justify-end">
          <Button variant="outline" class="text-[12px] h-8" onClick={props.onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  )
}

