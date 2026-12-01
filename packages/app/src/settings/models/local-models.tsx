import { type Component, createSignal, For, onMount, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { EmptyState } from "@opencode/ui/illustration"
import { Icon } from "@opencode/ui/icon"
import { BrandLoader } from "@opencode/ui/logo"
import { useDialog } from "@opencode/ui/context/dialog"
import { usePlatform } from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { showToast } from "@/shell/notifications/toast"
import { ImportModelModal } from "./import-model-modal"
import { CapabilityBadge } from "./capability-badge"

export const LocalModelsSection: Component = () => {
  const dialog = useDialog()
  const platform = usePlatform()
  const serverSdk = useServerSDK()

  const [models, setModels] = createSignal<any[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)
  const [isDragging, setIsDragging] = createSignal(false)
  const [runtimeStatus, setRuntimeStatus] = createSignal<any | null>(null)
  const [runtimeActionLoading, setRuntimeActionLoading] = createSignal(false)
  let fileInputRef: HTMLInputElement | undefined

  const loadRuntimeStatus = async () => {
    try {
      const status = await serverSdk.api.localModel.runtimeStatus()
      setRuntimeStatus(status)
    } catch {
      // Ignore background status polling errors
    }
  }

  const loadModels = async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await serverSdk.api.localModel.list()
      setModels([...list])
      await loadRuntimeStatus()
    } catch (err: any) {
      setError(err?.message ?? "Failed to fetch local models.")
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void loadModels()
  })

  const handleLoadModel = async (id: string) => {
    setRuntimeActionLoading(true)
    try {
      const status = await serverSdk.api.localModel.load({ id })
      setRuntimeStatus(status)
      await loadModels()
      showToast({
        variant: "success",
        title: "Model loaded",
        description: "Local inference runtime is active.",
      })
    } catch (err: any) {
      showToast({
        variant: "error",
        title: "Failed to load model",
        description: err?.message ?? String(err),
      })
    } finally {
      setRuntimeActionLoading(false)
    }
  }

  const handleUnloadModel = async () => {
    setRuntimeActionLoading(true)
    try {
      await serverSdk.api.localModel.unload()
      await loadRuntimeStatus()
      await loadModels()
    } catch (err: any) {
      showToast({
        variant: "error",
        title: "Failed to unload model",
        description: err?.message ?? String(err),
      })
    } finally {
      setRuntimeActionLoading(false)
    }
  }

  const openModalForPath = (filePath: string) => {
    dialog.push(() => (
      <ImportModelModal filePath={filePath} onClose={() => dialog.close()} onSuccess={() => void loadModels()} />
    ))
  }

  const handleSelectFile = async () => {
    if (platform.openFilePathPickerDialog) {
      try {
        const paths = await platform.openFilePathPickerDialog({
          title: "Select GGUF Model",
          extensions: ["gguf"],
        })
        if (paths && paths.length > 0) {
          openModalForPath(paths[0])
        }
      } catch (err: any) {
        setError(err?.message ?? "Failed to open file picker.")
      }
    } else {
      fileInputRef?.click()
    }
  }

  const handleFileInputChange = (e: Event) => {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return

    const filePath = (file as any).path ?? platform.getPathForFile?.(file) ?? file.name
    if (filePath) {
      openModalForPath(filePath)
    }
    input.value = ""
  }

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }

  const handleDragLeave = () => {
    setIsDragging(false)
  }

  const handleDrop = (e: DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer?.files?.[0]
    if (!file) return

    const filePath = (file as any).path ?? platform.getPathForFile?.(file) ?? file.name
    if (filePath) {
      openModalForPath(filePath)
    }
  }

  const handleRemove = (id: string, name: string) => {
    dialog.push(() => {
      const [removing, setRemoving] = createSignal(false)
      const confirmRemove = async () => {
        setRemoving(true)
        try {
          await serverSdk.api.localModel.remove({ id })
          dialog.close()
          await loadModels()
          showToast({
            variant: "success",
            title: "Model removed",
            description: `${name} was unregistered from CodeForge.`,
          })
        } catch (err: any) {
          showToast({
            variant: "error",
            title: "Failed to remove model",
            description: err?.message ?? String(err),
          })
          setRemoving(false)
        }
      }

      return (
        <Dialog size="normal" fit>
          <DialogHeader>
            <DialogTitleGroup
              title={`Remove "${name}"?`}
              description="This removes the model from CodeForge. The physical .gguf file on your disk will not be deleted."
            />
          </DialogHeader>
          <DialogBody class="py-1" />
          <DialogFooter>
            <Button variant="neutral" onClick={() => dialog.close()} disabled={removing()}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void confirmRemove()} disabled={removing()}>
              {removing() ? "Removing..." : "Remove"}
            </Button>
          </DialogFooter>
        </Dialog>
      )
    })
  }

  const handleRelink = async (id: string) => {
    if (platform.openFilePathPickerDialog) {
      try {
        const paths = await platform.openFilePathPickerDialog({
          title: "Relink GGUF Model File",
          extensions: ["gguf"],
        })
        if (paths && paths.length > 0) {
          await serverSdk.api.localModel.relink({
            id,
            newFilePath: paths[0],
          })
          await loadModels()
          showToast({
            variant: "success",
            title: "Model path relinked",
          })
        }
      } catch (err: any) {
        showToast({
          variant: "error",
          title: "Failed to relink model",
          description: err?.message ?? String(err),
        })
      }
    }
  }

  return (
    <div class="flex flex-col gap-4 mt-6 pt-6 border-t border-v2-border-border-muted">
      {/* Hidden file input fallback */}
      <input ref={fileInputRef} type="file" accept=".gguf" class="hidden" onChange={handleFileInputChange} />

      {/* Header and Action */}
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <div class="flex flex-col gap-0.5">
          <h3 class="text-[14px] font-[550] text-v2-text-text-base flex items-center gap-2">
            <span>Local Models (GGUF)</span>
            <span class="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-v2-background-bg-accent-subtle text-v2-text-text-accent border border-v2-border-border-accent">
              Offline / Private
            </span>
          </h3>
          <span class="text-[11px] text-v2-text-text-muted">
            Import and manage local GGUF models running directly on your computer
          </span>
        </div>

        <Button
          variant="contrast"
          size="small"
          onClick={() => void handleSelectFile()}
          class="flex items-center gap-1.5"
        >
          <Icon name="plus" class="w-3.5 h-3.5" />
          <span>Import GGUF Model</span>
        </Button>
      </div>

      {/* Runtime Diagnostics Card */}
      <Show when={runtimeStatus()}>
        {(status) => {
          const isAvailable = status().engine.available
          const isActive = status().status === "loaded" || status().status === "generating"
          const isError = status().status === "error"

          return (
            <div class="p-3.5 bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded-lg flex flex-col gap-2.5">
              <div class="flex items-center justify-between gap-3 flex-wrap">
                <div class="flex items-center gap-2 flex-wrap">
                  <span
                    class={`w-2 h-2 rounded-full ${
                      isActive
                        ? "bg-v2-state-fg-success shadow-[0_0_8px_var(--v2-state-border-success)]"
                        : isAvailable
                          ? "bg-v2-state-fg-info"
                          : "bg-v2-state-fg-warning"
                    }`}
                  />
                  <span class="text-[12px] font-semibold text-v2-text-text-base">
                    {isActive
                      ? `Runtime Active: ${status().activeModelId}`
                      : isAvailable
                        ? "Inference Engine Ready"
                        : "Inference Engine Unavailable"}
                  </span>
                  <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-v2-background-bg-layer-02 border border-v2-border-border-muted text-v2-text-text-muted">
                    {isAvailable ? `llama-server (${status().engine.backend ?? "CPU"})` : "Not Found"}
                  </span>
                </div>

                <div class="flex items-center gap-2">
                  <Show when={isActive}>
                    <Button
                      variant="warning"
                      size="small"
                      disabled={runtimeActionLoading()}
                      onClick={() => void handleUnloadModel()}
                    >
                      Unload Model
                    </Button>
                  </Show>
                  <Button
                    variant="neutral"
                    size="small"
                    disabled={runtimeActionLoading()}
                    onClick={() => void loadRuntimeStatus()}
                  >
                    Refresh Status
                  </Button>
                </div>
              </div>

              <div class="flex items-center flex-wrap gap-3 text-[11px] text-v2-text-text-muted pt-2 border-t border-v2-border-border-muted">
                <span>
                  Hardware:{" "}
                  <strong class="text-v2-text-text-base">
                    {status().hardware.gpuDeviceName ?? status().hardware.gpuBackend.toUpperCase()}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  Platform:{" "}
                  <strong class="text-v2-text-text-base">
                    {status().hardware.platform} ({status().hardware.arch})
                  </strong>
                </span>
                <span>•</span>
                <span>
                  State: <strong class="text-v2-text-text-base capitalize">{status().status}</strong>
                </span>
                <Show when={status().port}>
                  <span>•</span>
                  <span>
                    Port: <strong class="text-v2-text-text-base">{status().port}</strong>
                  </span>
                </Show>
              </div>

              <Show when={!isAvailable}>
                <div class="text-[11px] text-v2-state-fg-warning bg-v2-state-bg-warning p-2 rounded border border-v2-state-border-warning">
                  {status().engine.diagnostic}
                </div>
              </Show>

              <Show when={isError && status().errorMessage}>
                <div class="text-[11px] text-v2-state-fg-error bg-v2-state-bg-error p-2 rounded border border-v2-state-border-error">
                  {status().errorMessage}
                </div>
              </Show>
            </div>
          )
        }}
      </Show>

      {/* Drop Zone / Empty State / List */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        class={`transition-all rounded-lg ${
          isDragging()
            ? "border-2 border-dashed border-v2-border-border-accent bg-v2-background-bg-accent-subtle p-6"
            : ""
        }`}
      >
        <Show when={loading()}>
          <div class="flex items-center justify-center py-8 gap-2.5 text-v2-text-text-muted text-[12px]">
            <BrandLoader size="small" label="Loading local models" />
            <span>Loading local models...</span>
          </div>
        </Show>

        <Show when={error()}>
          <div class="p-3 bg-v2-state-bg-error border border-v2-state-border-error rounded text-[12px] text-v2-state-fg-error flex items-center justify-between">
            <span>{error()}</span>
            <Button variant="neutral" size="small" onClick={() => void loadModels()}>
              Retry
            </Button>
          </div>
        </Show>

        <Show when={!loading() && models().length === 0}>
          <div class="bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded-lg">
            <EmptyState
              kind="local-model"
              title="No Local Models Imported"
              description="Select or drag-and-drop a .gguf model file to import it into CodeForge and execute locally on your hardware without cloud API keys."
              actions={
                <Button variant="neutral" size="small" onClick={() => void handleSelectFile()}>
                  Browse GGUF File...
                </Button>
              }
            />
          </div>
        </Show>

        <Show when={!loading() && models().length > 0}>
          <div class="flex flex-col gap-2.5">
            <For each={models()}>
              {(model) => {
                const isReady = model.status === "ready"
                const isMissing = model.status === "missing"

                return (
                  <div class="p-3.5 bg-v2-background-bg-layer-01 border border-v2-border-border-base rounded-lg flex flex-col gap-2.5 hover:border-v2-border-border-active transition-colors">
                    <div class="flex items-start justify-between gap-3">
                      <div class="flex flex-col gap-1 min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          {/* Status Dot */}
                          <span
                            class={`w-2 h-2 rounded-full shrink-0 ${
                              isReady
                                ? "bg-v2-state-fg-success shadow-[0_0_8px_var(--v2-state-border-success)]"
                                : "bg-v2-state-fg-error"
                            }`}
                            title={isReady ? "Model file verified on disk" : "Model file missing"}
                          />

                          {/* Model Name */}
                          <span class="text-[13px] font-semibold text-v2-text-text-base truncate">{model.name}</span>

                          {/* Architecture Pill */}
                          <span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-v2-background-bg-layer-02 border border-v2-border-border-muted text-v2-text-text-muted">
                            {model.architecture}
                          </span>

                          {/* Parameter Count */}
                          <span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-v2-background-bg-layer-02 border border-v2-border-border-muted text-v2-text-text-muted">
                            {model.parameterCount}
                          </span>

                          {/* Quantization Badge */}
                          <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-v2-background-bg-accent-subtle text-v2-text-text-accent border border-v2-border-border-accent">
                            {model.quantization}
                          </span>
                        </div>

                        {/* File Path */}
                        <div
                          class="text-[11px] font-mono text-v2-text-text-muted truncate max-w-xl"
                          title={model.filePath}
                        >
                          {model.filePath}
                        </div>
                      </div>

                      {/* Actions */}
                      <div class="flex items-center gap-1.5 shrink-0">
                        <Show when={isReady && runtimeStatus()?.engine.available}>
                          {(() => {
                            const isLoaded = runtimeStatus()?.activeModelId === model.id
                            return (
                              <Button
                                variant={isLoaded ? "warning" : "contrast"}
                                size="small"
                                disabled={runtimeActionLoading()}
                                onClick={() => (isLoaded ? void handleUnloadModel() : void handleLoadModel(model.id))}
                              >
                                {isLoaded ? "Unload" : "Load Model"}
                              </Button>
                            )
                          })()}
                        </Show>

                        <Show when={isMissing}>
                          <Button variant="warning" size="small" onClick={() => void handleRelink(model.id)}>
                            Relink Path
                          </Button>
                        </Show>

                        <Button
                          variant="neutral"
                          size="small"
                          onClick={() => void handleRemove(model.id, model.name)}
                          class="text-v2-state-fg-error hover:text-v2-state-fg-error"
                        >
                          Remove
                        </Button>
                      </div>
                    </div>

                    {/* Bottom Metadata & Capabilities */}
                    <div class="flex items-center justify-between gap-2 flex-wrap text-[11px] text-v2-text-text-muted pt-2 border-t border-v2-border-border-muted">
                      <div class="flex items-center gap-3">
                        <span>
                          Context:{" "}
                          <strong class="text-v2-text-text-base">{model.contextLength?.toLocaleString()} tokens</strong>
                        </span>
                        <span>•</span>
                        <span>
                          Offload:{" "}
                          <strong class="text-v2-text-text-base">
                            {model.runtimeSettings?.gpuLayers === "auto"
                              ? "Auto"
                              : `${model.runtimeSettings?.gpuLayers} layers`}
                          </strong>
                        </span>
                      </div>

                      <div class="flex items-center gap-1.5">
                        <Show when={model.capabilities?.tools}>
                          <CapabilityBadge type="tools" status="detected" />
                        </Show>
                        <Show when={model.capabilities?.vision}>
                          <CapabilityBadge type="vision" status="detected" />
                        </Show>
                        <Show when={model.capabilities?.reasoning}>
                          <CapabilityBadge type="reasoning" status="detected" />
                        </Show>
                      </div>
                    </div>

                    <Show when={isMissing}>
                      <div class="text-[10px] text-v2-state-fg-error bg-v2-state-bg-error border border-v2-state-border-error p-2 rounded">
                        Model file not found at the registered disk location. Click "Relink Path" to locate the file if
                        it was moved.
                      </div>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}
