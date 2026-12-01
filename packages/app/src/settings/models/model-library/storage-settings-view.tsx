import {
  type Component,
  createSignal,
  onMount,
  Show,
} from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { Button } from "@opencode/ui/button"
import { useServerSDK } from "@/runtime/server/client"
import { showToast } from "@/shell/notifications/toast"
import type { StorageSettingsRecord } from "@opencode/schema/model-library"

export const StorageSettingsView: Component = () => {
  const serverSdk = useServerSDK()

  const [storage, setStorage] = createSignal<StorageSettingsRecord | null>(null)
  const [loading, setLoading] = createSignal(true)
  const [customPathInput, setCustomPathInput] = createSignal("")
  const [editing, setEditing] = createSignal(false)

  const loadStorage = async () => {
    setLoading(true)
    try {
      const metrics = await serverSdk.api.modelLibrary.storage()
      setStorage(metrics)
      setCustomPathInput(metrics.storagePath)
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void loadStorage()
  })

  const handleSelectDirectory = () => {
    setEditing(true)
  }

  const handleSaveDirectory = async (newPath: string) => {
    if (!newPath.trim()) return
    try {
      const updated = await serverSdk.api.modelLibrary.updateStorage({ path: newPath.trim() })
      setStorage(updated)
      setEditing(false)
      showToast({
        variant: "success",
        title: "Storage directory updated",
      })
    } catch (e: any) {
      showToast({
        variant: "error",
        title: "Failed to update storage directory",
        description: e?.message ?? String(e),
      })
    }
  }

  const formatGb = (bytes: number) => {
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  }

  const usedPercent = () => {
    if (!storage() || storage()!.totalSpaceBytes <= 0) return 0
    return Math.min(100, Math.round((storage()!.usedSpaceBytes / storage()!.totalSpaceBytes) * 100))
  }

  const hostUsedPercent = () => {
    if (!storage() || storage()!.totalSpaceBytes <= 0) return 0
    const total = storage()!.totalSpaceBytes
    const free = storage()!.freeSpaceBytes
    return Math.min(100, Math.round(((total - free) / total) * 100))
  }

  return (
    <div class="space-y-6">
      <div class="pb-2 border-b border-v2-border-border-muted">
        <h4 class="text-[14px] font-semibold text-v2-text-text-base">Download Storage & Disk Settings</h4>
        <p class="text-[12px] text-v2-text-text-muted">
          Configure the storage directory where downloaded GGUF files and streaming temporary buffers are stored.
        </p>
      </div>

      <Show when={!loading() && storage()}>
        {/* Storage Location Card */}
        <div class="p-4 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 space-y-3">
          <div class="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div class="text-[11px] text-v2-text-text-muted font-medium">Model Storage Directory</div>
              <Show
                when={editing()}
                fallback={
                  <div class="font-mono text-[13px] font-semibold text-v2-text-text-base mt-1 select-all">
                    {storage()!.storagePath}
                  </div>
                }
              >
                <div class="flex items-center gap-2 mt-1">
                  <input
                    type="text"
                    aria-label="Model storage directory path"
                    value={customPathInput()}
                    onInput={(e) => setCustomPathInput(e.currentTarget.value)}
                    class="px-3 py-1 font-mono text-[12px] rounded border border-v2-border-border-base bg-v2-background-bg-base text-v2-text-text-base focus:outline-none focus:border-v2-border-border-accent w-full max-w-lg"
                  />
                  <Button variant="contrast" class="text-[11px] h-7 px-3" onClick={() => handleSaveDirectory(customPathInput())}>
                    Save
                  </Button>
                  <Button variant="outline" class="text-[11px] h-7 px-2" onClick={() => setEditing(false)}>
                    Cancel
                  </Button>
                </div>
              </Show>
            </div>

            <Show when={!editing()}>
              <Button variant="outline" class="text-[11px] h-7 px-3 shrink-0" onClick={handleSelectDirectory}>
                Change Folder
              </Button>
            </Show>
          </div>

          <p class="text-[11px] text-v2-text-text-muted italic">
            Models stored here are preserved across restarts and can be imported directly into the CodeForge registry.
          </p>
        </div>

        {/* Disk Space & Capacity Widget */}
        <div class="p-4 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 space-y-4">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <Icon name="folder" class="w-4 h-4 text-v2-icon-icon-accent" />
              <span class="text-[13px] font-semibold text-v2-text-text-base">Disk Capacity & Usage</span>
            </div>
            <span class="text-[11px] font-mono text-v2-text-text-muted">
              {storage()!.modelCount} files ({formatGb(storage()!.usedSpaceBytes)})
            </span>
          </div>

          {/* Dual bar: Host disk usage + CodeForge portion */}
          <div class="space-y-1.5">
            <div class="w-full h-3 rounded-full bg-v2-background-bg-base overflow-hidden border border-v2-border-border-muted flex">
              <div
                class="h-full bg-v2-background-bg-accent transition-all duration-300"
                style={{ width: `${Math.max(1, usedPercent())}%` }}
                title={`CodeForge Models: ${formatGb(storage()!.usedSpaceBytes)}`}
              />
              <div
                class="h-full bg-v2-border-border-base opacity-40 transition-all duration-300"
                style={{ width: `${Math.max(0, hostUsedPercent() - usedPercent())}%` }}
                title="Other Files on Volume"
              />
            </div>

            <div class="flex items-center justify-between flex-wrap gap-2 text-[11px] text-v2-text-text-muted">
              <div class="flex items-center gap-3">
                <span class="flex items-center gap-1">
                  <span class="w-2 h-2 rounded-full bg-v2-background-bg-accent" />
                  CodeForge Models ({formatGb(storage()!.usedSpaceBytes)})
                </span>
                <span class="flex items-center gap-1">
                  <span class="w-2 h-2 rounded-full bg-v2-border-border-base opacity-40" />
                  Other Disk Usage
                </span>
              </div>
              <div>
                <span class="font-semibold text-v2-text-text-base">{formatGb(storage()!.freeSpaceBytes)}</span> free of{" "}
                {formatGb(storage()!.totalSpaceBytes)}
              </div>
            </div>
          </div>
        </div>
      </Show>
    </div>
  )
}
