import {
  type Component,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js"
import { Button } from "@opencode/ui/button"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { EmptyState } from "@opencode/ui/illustration"
import { BrandLoader } from "@opencode/ui/logo"
import { useDialog } from "@opencode/ui/context/dialog"
import { useServerSDK } from "@/runtime/server/client"
import { showToast } from "@/shell/notifications/toast"
import { ImportModelModal } from "../import-model-modal"
import { CapabilityBadge } from "../capability-badge"

export interface MyModelsViewProps {
  onModelsChanged?: () => void
}

export const MyModelsView: Component<MyModelsViewProps> = (props) => {
  const dialog = useDialog()
  const serverSdk = useServerSDK()

  const [registeredModels, setRegisteredModels] = createSignal<any[]>([])
  const [downloadedFiles, setDownloadedFiles] = createSignal<any[]>([])
  const [loading, setLoading] = createSignal(true)
  const [runtimeStatus, setRuntimeStatus] = createSignal<any | null>(null)
  const [runtimeActionLoading, setRuntimeActionLoading] = createSignal(false)
  const [searchFilter, setSearchFilter] = createSignal("")

  const loadAll = async () => {
    setLoading(true)
    try {
      const [models, downloads, status] = await Promise.all([
        serverSdk.api.localModel.list().catch(() => []),
        serverSdk.api.modelLibrary.listDownloadedFiles().catch(() => []),
        serverSdk.api.localModel.runtimeStatus().catch(() => null),
      ])

      setRegisteredModels([...models])
      setDownloadedFiles([...downloads])
      setRuntimeStatus(status)
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void loadAll()
  })

  const handleLoadModel = async (id: string) => {
    setRuntimeActionLoading(true)
    try {
      const status = await serverSdk.api.localModel.load({ id })
      setRuntimeStatus(status)
      await loadAll()
      showToast({
        variant: "success",
        title: "Model loaded",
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
      await loadAll()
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

  const handleUnregister = (id: string, name: string) => {
    dialog.push(() => {
      const [working, setWorking] = createSignal(false)
      const confirmUnregister = async () => {
        setWorking(true)
        try {
          await serverSdk.api.localModel.remove({ id })
          dialog.close()
          await loadAll()
          props.onModelsChanged?.()
        } catch (e: any) {
          showToast({
            variant: "error",
            title: "Failed to unregister model",
            description: e?.message ?? String(e),
          })
          setWorking(false)
        }
      }

      return (
        <Dialog size="normal" fit>
          <DialogHeader>
            <DialogTitleGroup
              title={`Unregister '${name}'?`}
              description="Removes this model from the CodeForge registry. The physical model file on disk will not be deleted."
            />
          </DialogHeader>
          <DialogBody class="py-1" />
          <DialogFooter>
            <Button variant="neutral" onClick={() => dialog.close()} disabled={working()}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void confirmUnregister()} disabled={working()}>
              {working() ? "Removing..." : "Unregister"}
            </Button>
          </DialogFooter>
        </Dialog>
      )
    })
  }

  const handleDeletePhysicalFile = (filename: string) => {
    dialog.push(() => {
      const [deleting, setDeleting] = createSignal(false)
      const confirmDelete = async () => {
        setDeleting(true)
        try {
          await serverSdk.api.modelLibrary.deleteFile({ filename })
          dialog.close()
          await loadAll()
          props.onModelsChanged?.()
          showToast({
            variant: "success",
            title: "File deleted",
          })
        } catch (e: any) {
          showToast({
            variant: "error",
            title: "Failed to delete file",
            description: e?.message ?? String(e),
          })
          setDeleting(false)
        }
      }

      return (
        <Dialog size="normal" fit>
          <DialogHeader>
            <DialogTitleGroup
              title={`Delete '${filename}' permanently?`}
              description="This permanently removes the physical model file from your disk and cannot be undone."
            />
          </DialogHeader>
          <DialogBody class="py-1" />
          <DialogFooter>
            <Button variant="neutral" onClick={() => dialog.close()} disabled={deleting()}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void confirmDelete()} disabled={deleting()}>
              {deleting() ? "Deleting..." : "Delete File"}
            </Button>
          </DialogFooter>
        </Dialog>
      )
    })
  }

  const openImportModal = (filePath: string) => {
    dialog.push(() => (
      <ImportModelModal
        filePath={filePath}
        onClose={() => dialog.close()}
        onSuccess={() => {
          dialog.close()
          void loadAll()
          props.onModelsChanged?.()
        }}
      />
    ))
  }

  const formatGb = (bytes?: number) => {
    if (!bytes) return "0.0 GB"
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  }

  const isModelLoaded = (modelId: string) => {
    const status = runtimeStatus()
    return (status?.status === "loaded" || status?.status === "generating") && status?.activeModelId === modelId
  }

  const filenameFromPath = (filePath: string | undefined, fallback: string) => {
    if (!filePath) return fallback
    return filePath.split(/[\\/]/).pop() || fallback
  }

  // Filter unimported downloaded files (files on disk not currently in registry)
  const unimportedFiles = () => {
    const registeredPaths = new Set(registeredModels().map((m) => m.filePath))
    return downloadedFiles().filter((f) => !registeredPaths.has(f.filePath))
  }

  return (
    <div class="space-y-6">
      {/* Search Header */}
      <div class="flex items-center justify-between gap-3 flex-wrap pb-2 border-b border-v2-border-border-muted">
        <div>
          <h4 class="text-[14px] font-semibold text-v2-text-text-base">My Local Models</h4>
          <p class="text-[12px] text-v2-text-text-muted">
            Manage your imported local models, runtime loading state, and downloaded files.
          </p>
        </div>
        <div class="flex items-center gap-2">
          <input
            type="text"
            aria-label="Filter installed models"
            value={searchFilter()}
            onInput={(e) => setSearchFilter(e.currentTarget.value)}
            placeholder="Filter installed models..."
            class="px-3 py-1 text-[12px] rounded-lg bg-v2-background-bg-layer-01 border border-v2-border-border-base text-v2-text-text-base placeholder:text-v2-text-text-muted focus:outline-none focus:border-v2-border-border-accent"
          />
          <Button variant="outline" class="text-[11px] h-7 px-2.5" onClick={loadAll}>
            Refresh
          </Button>
        </div>
      </div>

      <Show when={loading()}>
        <div class="flex flex-col items-center justify-center py-12 gap-3 text-v2-text-text-muted">
          <BrandLoader size="large" label="Loading personal model collection" />
          <span class="text-[13px]">Loading personal model collection...</span>
        </div>
      </Show>

      <Show when={!loading()}>
        {/* Section 1: Registered Models in CodeForge */}
        <div class="space-y-3">
          <h5 class="text-[12px] font-bold uppercase tracking-wider text-v2-text-text-muted flex items-center justify-between">
            <span>Imported & Ready ({registeredModels().length})</span>
          </h5>

          <Show
            when={registeredModels().length > 0}
            fallback={
              <div class="border border-v2-border-border-base rounded-lg bg-v2-background-bg-layer-01">
                <EmptyState
                  compact
                  kind="local-model"
                  title="No local models imported yet"
                  description="Download models from the Discover tab or import a local .gguf file to run offline."
                />
              </div>
            }
          >
            <div class="space-y-2">
              <For
                each={registeredModels().filter((m) =>
                  !searchFilter().trim() ||
                  m.name?.toLowerCase().includes(searchFilter().trim().toLowerCase()) ||
                  m.filePath?.toLowerCase().includes(searchFilter().trim().toLowerCase()),
                )}
              >
                {(model) => {
                  const loaded = () => isModelLoaded(model.id)

                  return (
                    <div
                      class={`p-4 rounded-lg border transition-all ${loaded()
                          ? "bg-v2-background-bg-accent-subtle border-v2-border-border-accent shadow-sm"
                          : "bg-v2-background-bg-layer-01 border-v2-border-border-base"
                        }`}
                    >
                      <div class="flex items-center justify-between gap-3 flex-wrap">
                        <div class="min-w-0">
                          <div class="flex items-center gap-2 flex-wrap">
                            <h4 class="text-[13px] font-semibold text-v2-text-text-base truncate">
                              {model.name}
                            </h4>
                            <span class="px-1.5 py-0.5 rounded bg-v2-background-bg-layer-02 border border-v2-border-border-muted text-[10px] font-mono text-v2-text-text-muted">
                              {model.quantization}
                            </span>
                            <span class="px-1.5 py-0.5 rounded bg-v2-background-bg-layer-02 border border-v2-border-border-muted text-[10px] font-mono text-v2-text-text-muted">
                              {model.parameterCount}
                            </span>
                            <Show when={loaded()}>
                              <span class="px-2 py-0.5 rounded text-[10px] font-semibold bg-v2-state-bg-success text-v2-state-fg-success border border-v2-state-border-success animate-pulse motion-reduce:animate-none">
                                Active in RAM
                              </span>
                            </Show>
                          </div>

                          <div class="text-[11px] text-v2-text-text-muted font-mono truncate max-w-lg mt-0.5" title={model.filePath}>
                            {model.filePath} • {formatGb(model.fileSizeBytes)}
                          </div>
                        </div>

                        {/* Actions */}
                        <div class="flex items-center gap-1.5 shrink-0">
                          <Show
                            when={!loaded()}
                            fallback={
                              <Button
                                variant="outline"
                                class="text-[11px] h-7 px-2.5 text-v2-state-fg-warning"
                                disabled={runtimeActionLoading()}
                                onClick={handleUnloadModel}
                              >
                                Unload
                              </Button>
                            }
                          >
                            <Button
                              variant="contrast"
                              class="text-[11px] h-7 px-2.5"
                              disabled={runtimeActionLoading()}
                              onClick={() => handleLoadModel(model.id)}
                            >
                              Load
                            </Button>
                          </Show>

                          <Button
                            variant="outline"
                            class="text-[11px] h-7 px-2"
                            title="Remove from CodeForge catalog (leaves file on disk)"
                            onClick={() => handleUnregister(model.id, model.name)}
                          >
                            Unregister
                          </Button>

                          <Button
                            variant="outline"
                            class="text-[11px] h-7 px-2 text-v2-state-fg-error"
                            title="Permanently delete physical model file from disk"
                            onClick={() => handleDeletePhysicalFile(filenameFromPath(model.filePath, model.name))}
                          >
                            Delete File
                          </Button>
                        </div>
                      </div>

                      {/* Capabilities */}
                      <div class="flex items-center gap-1.5 mt-2 pt-2 border-t border-v2-border-border-muted">
                        <CapabilityBadge
                          type="tools"
                          status={model.capabilities.tools ? "detected" : "unsupported"}
                        />
                        <CapabilityBadge
                          type="vision"
                          status={model.capabilities.vision ? "detected" : "unsupported"}
                        />
                        <CapabilityBadge
                          type="reasoning"
                          status={model.capabilities.reasoning ? "detected" : "unsupported"}
                        />
                      </div>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>

        {/* Section 2: Downloaded Files on Disk (Not Yet Imported) */}
        <Show when={unimportedFiles().length > 0}>
          <div class="space-y-3 pt-4 border-t border-v2-border-border-muted">
            <h5 class="text-[12px] font-bold uppercase tracking-wider text-v2-text-text-muted flex items-center justify-between">
              <span>Downloaded Files on Disk ({unimportedFiles().length})</span>
              <span class="text-[11px] lowercase font-normal">not yet registered in codeforge</span>
            </h5>

            <div class="space-y-2">
              <For each={unimportedFiles()}>
                {(file) => (
                  <div class="p-3 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 flex items-center justify-between gap-3 flex-wrap">
                    <div class="min-w-0">
                      <div class="font-mono text-[12px] font-semibold text-v2-text-text-base truncate max-w-md">
                        {file.filename}
                      </div>
                      <div class="text-[11px] text-v2-text-text-muted font-mono mt-0.5">
                        {formatGb(file.sizeBytes)} • {file.filePath}
                      </div>
                    </div>

                    <div class="flex items-center gap-1.5 shrink-0">
                      <Button
                        variant="contrast"
                        class="text-[11px] h-7 px-3"
                        onClick={() => openImportModal(file.filePath)}
                      >
                        Import to CodeForge
                      </Button>
                      <Button
                        variant="outline"
                        class="text-[11px] h-7 px-2 text-v2-state-fg-error"
                        onClick={() => handleDeletePhysicalFile(file.filename)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
      </Show>
    </div>
  )
}
