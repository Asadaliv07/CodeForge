import {
  type Component,
  createSignal,
  For,
  onCleanup,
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
import type { DownloadJobRecord } from "@opencode/schema/model-library"

export interface DownloadsViewProps {
  onImportSuccess?: () => void
}

export const DownloadsView: Component<DownloadsViewProps> = (props) => {
  const dialog = useDialog()
  const serverSdk = useServerSDK()

  const [downloads, setDownloads] = createSignal<DownloadJobRecord[]>([])
  const [loading, setLoading] = createSignal(true)
  let pollInterval: any

  const loadDownloads = async () => {
    try {
      const jobs = await serverSdk.api.modelLibrary.listDownloads()
      setDownloads([...jobs])
    } catch {
      // Ignore poll errors
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void loadDownloads()
    pollInterval = setInterval(loadDownloads, 1500)
  })

  onCleanup(() => {
    if (pollInterval) clearInterval(pollInterval)
  })

  const handlePause = async (id: string) => {
    try {
      await serverSdk.api.modelLibrary.pauseDownload({ id })
      await loadDownloads()
    } catch (e: any) {
      showToast({
        variant: "error",
        title: "Failed to pause download",
        description: e?.message ?? String(e),
      })
    }
  }

  const handleResume = async (id: string) => {
    try {
      await serverSdk.api.modelLibrary.resumeDownload({ id })
      await loadDownloads()
    } catch (e: any) {
      showToast({
        variant: "error",
        title: "Failed to resume download",
        description: e?.message ?? String(e),
      })
    }
  }

  const handleCancel = (id: string) => {
    dialog.push(() => {
      const [cancelling, setCancelling] = createSignal(false)
      const confirmCancel = async () => {
        setCancelling(true)
        try {
          await serverSdk.api.modelLibrary.cancelDownload({ id })
          dialog.close()
          await loadDownloads()
        } catch (e: any) {
          showToast({
            variant: "error",
            title: "Failed to cancel download",
            description: e?.message ?? String(e),
          })
          setCancelling(false)
        }
      }

      return (
        <Dialog size="normal" fit>
          <DialogHeader>
            <DialogTitleGroup
              title="Cancel download?"
              description="This stops the transfer and deletes any partially downloaded files."
            />
          </DialogHeader>
          <DialogBody class="py-1" />
          <DialogFooter>
            <Button variant="neutral" onClick={() => dialog.close()} disabled={cancelling()}>
              Keep
            </Button>
            <Button variant="danger" onClick={() => void confirmCancel()} disabled={cancelling()}>
              {cancelling() ? "Cancelling..." : "Cancel Download"}
            </Button>
          </DialogFooter>
        </Dialog>
      )
    })
  }

  const handleRetry = async (id: string) => {
    try {
      await serverSdk.api.modelLibrary.retryDownload({ id })
      await loadDownloads()
    } catch (e: any) {
      showToast({
        variant: "error",
        title: "Failed to retry download",
        description: e?.message ?? String(e),
      })
    }
  }

  const handleImport = (job: DownloadJobRecord) => {
    dialog.push(() => (
      <ImportModelModal
        filePath={job.destinationPath}
        onClose={() => dialog.close()}
        onSuccess={() => {
          dialog.close()
          props.onImportSuccess?.()
        }}
      />
    ))
  }

  const formatBytes = (bytes: number) => {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
    return `${(bytes / 1024).toFixed(0)} KB`
  }

  const formatSpeed = (bytesPerSec: number) => {
    if (bytesPerSec >= 1024 ** 2) return `${(bytesPerSec / 1024 ** 2).toFixed(1)} MB/s`
    if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`
    return "0 KB/s"
  }

  const formatEta = (seconds: number) => {
    if (seconds <= 0) return ""
    if (seconds >= 3600) {
      const hours = Math.floor(seconds / 3600)
      const mins = Math.floor((seconds % 3600) / 60)
      return `${hours}h ${mins}m left`
    }
    if (seconds >= 60) {
      const mins = Math.floor(seconds / 60)
      const secs = seconds % 60
      return `${mins}m ${secs}s left`
    }
    return `${seconds}s left`
  }

  const computeProgressPercent = (job: DownloadJobRecord) => {
    if (!job.totalBytes || job.totalBytes <= 0) return 0
    return Math.min(100, Math.round((job.downloadedBytes / job.totalBytes) * 100))
  }

  return (
    <div class="space-y-4">
      <div class="flex items-center justify-between gap-3 flex-wrap pb-2 border-b border-v2-border-border-muted">
        <div>
          <h4 class="text-[14px] font-semibold text-v2-text-text-base">Active & Completed Downloads</h4>
          <p class="text-[12px] text-v2-text-text-muted">
            Track streaming model file downloads, resume interrupted transfers, and import completed models.
          </p>
        </div>
        <Button variant="outline" class="text-[11px] h-7 px-2.5" onClick={loadDownloads}>
          Refresh
        </Button>
      </div>

      <Show
        when={downloads().length > 0}
        fallback={
          <Show
            when={!loading()}
            fallback={
              <div class="flex flex-col items-center justify-center py-16 text-center gap-3 border border-v2-border-border-base rounded-lg bg-v2-background-bg-layer-01">
                <BrandLoader size="large" label="Loading downloads" />
                <span class="text-[12px] text-v2-text-text-muted">Loading downloads...</span>
              </div>
            }
          >
            <div class="border border-v2-border-border-base rounded-lg bg-v2-background-bg-layer-01">
              <EmptyState
                kind="local-model"
                title="No active downloads"
                description="Discover models in the Discover tab and click Download on any quantization variant to begin streaming."
              />
            </div>
          </Show>
        }
      >
        <div class="space-y-3">
          <For each={downloads()}>
            {(job) => {
              const progress = () => computeProgressPercent(job)

              return (
                <div class="p-4 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 space-y-3">
                  <div class="flex items-center justify-between gap-3 flex-wrap">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2">
                        <span class="font-mono text-[13px] font-semibold text-v2-text-text-base truncate max-w-md">
                          {job.filename}
                        </span>
                        <span
                          class={`text-[10px] font-semibold px-2 py-0.5 rounded capitalize border ${
                            job.status === "completed"
                              ? "bg-v2-state-bg-success text-v2-state-fg-success border-v2-state-border-success"
                              : job.status === "downloading"
                              ? "bg-v2-state-bg-info text-v2-state-fg-info border-v2-state-border-info animate-pulse motion-reduce:animate-none"
                              : job.status === "paused"
                              ? "bg-v2-state-bg-warning text-v2-state-fg-warning border-v2-state-border-warning"
                              : job.status === "failed"
                              ? "bg-v2-state-bg-error text-v2-state-fg-error border-v2-state-border-error"
                              : "bg-v2-background-bg-layer-02 text-v2-text-text-muted border-v2-border-border-muted"
                          }`}
                        >
                          {job.status}
                        </span>
                      </div>
                      <div class="text-[11px] text-v2-text-text-muted truncate mt-0.5">
                        {job.modelName} ({job.source})
                      </div>
                    </div>

                    {/* Actions */}
                    <div class="flex items-center gap-1.5 shrink-0">
                      <Show when={job.status === "downloading"}>
                        <Button
                          variant="outline"
                          class="text-[11px] h-7 px-2.5"
                          onClick={() => handlePause(job.id)}
                        >
                          Pause
                        </Button>
                        <Button
                          variant="outline"
                          class="text-[11px] h-7 px-2.5 text-v2-state-fg-error"
                          onClick={() => handleCancel(job.id)}
                        >
                          Cancel
                        </Button>
                      </Show>

                      <Show when={job.status === "paused"}>
                        <Button
                          variant="contrast"
                          class="text-[11px] h-7 px-2.5"
                          onClick={() => handleResume(job.id)}
                        >
                          Resume
                        </Button>
                        <Button
                          variant="outline"
                          class="text-[11px] h-7 px-2.5 text-v2-state-fg-error"
                          onClick={() => handleCancel(job.id)}
                        >
                          Cancel
                        </Button>
                      </Show>

                      <Show when={job.status === "failed"}>
                        <Button
                          variant="contrast"
                          class="text-[11px] h-7 px-2.5"
                          onClick={() => handleRetry(job.id)}
                        >
                          Retry
                        </Button>
                        <Button
                          variant="outline"
                          class="text-[11px] h-7 px-2.5"
                          onClick={() => handleCancel(job.id)}
                        >
                          Dismiss
                        </Button>
                      </Show>

                      <Show when={job.status === "completed"}>
                        <Button
                          variant="contrast"
                          class="text-[11px] h-7 px-3"
                          onClick={() => handleImport(job)}
                        >
                          Import into CodeForge
                        </Button>
                      </Show>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div class="space-y-1.5">
                    <div class="w-full h-2 rounded-full bg-v2-background-bg-base overflow-hidden border border-v2-border-border-muted">
                      <div
                        class={`h-full transition-all duration-300 ${
                          job.status === "completed"
                            ? "bg-v2-state-fg-success"
                            : job.status === "failed"
                            ? "bg-v2-state-fg-error"
                            : "bg-v2-background-bg-accent"
                        }`}
                        style={{ width: `${progress()}%` }}
                      />
                    </div>

                    <div class="flex items-center justify-between text-[11px] text-v2-text-text-muted">
                      <div>
                        {formatBytes(job.downloadedBytes)}
                        {job.totalBytes > 0 ? ` of ${formatBytes(job.totalBytes)}` : ""} ({progress()}%)
                      </div>

                      <div class="flex items-center gap-2">
                        <Show when={job.status === "downloading" && job.speedBytesPerSec > 0}>
                          <span>{formatSpeed(job.speedBytesPerSec)}</span>
                          <Show when={job.estimatedRemainingSeconds > 0}>
                            <span>• {formatEta(job.estimatedRemainingSeconds)}</span>
                          </Show>
                        </Show>
                        <Show when={job.status === "completed" && job.actualSha256}>
                          <span
                            class="font-mono text-[10px] text-v2-state-fg-success"
                            title={`SHA-256: ${job.actualSha256}`}
                          >
                            SHA-256 Verified ✓
                          </span>
                        </Show>
                      </div>
                    </div>
                  </div>

                  {/* Error Message if failed */}
                  <Show when={job.status === "failed" && job.errorMessage}>
                    <div class="p-2 rounded bg-v2-state-bg-error border border-v2-state-border-error text-v2-state-fg-error text-[11px]">
                      {job.errorMessage}
                    </div>
                  </Show>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </div>
  )
}
