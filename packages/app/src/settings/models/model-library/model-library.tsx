import {
  type Component,
  createSignal,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { useServerSDK } from "@/runtime/server/client"
import { DiscoverView } from "./discover"
import { DownloadsView } from "./downloads-view"
import { MyModelsView } from "./my-models-view"
import { StorageSettingsView } from "./storage-settings-view"
import { ExternalLocalProvidersSection } from "../external-local-providers"

export type ModelLibrarySubtab = "discover" | "my-models" | "downloads" | "providers" | "storage"

export const ModelLibrarySection: Component = () => {
  const serverSdk = useServerSDK()
  const [activeTab, setActiveTab] = createSignal<ModelLibrarySubtab>("discover")
  const [activeDownloadCount, setActiveDownloadCount] = createSignal(0)
  let pollInterval: any

  const checkDownloadCount = async () => {
    try {
      const list = await serverSdk.api.modelLibrary.listDownloads()
      const running = list.filter((j) => j.status === "downloading" || j.status === "pending").length
      setActiveDownloadCount(running)
    } catch {
      // ignore
    }
  }

  onMount(() => {
    void checkDownloadCount()
    pollInterval = setInterval(checkDownloadCount, 2500)
  })

  onCleanup(() => {
    if (pollInterval) clearInterval(pollInterval)
  })

  return (
    <div class="space-y-4">
      {/* Model Library Section Navigation Header */}
      <div class="flex items-center justify-between gap-3 flex-wrap pb-3 border-b border-v2-border-border-muted">
        <div class="flex items-center gap-2.5">
          <Icon name="cube" class="w-5 h-5 text-v2-icon-icon-accent" />
          <div>
            <h3 class="text-[15px] font-semibold text-v2-text-text-base">Model Library</h3>
            <span class="text-[11px] text-v2-text-text-muted">
              Discover, download, verify, and run AI models with CodeForge
            </span>
          </div>
        </div>

        {/* Subtab Navigation Pills */}
        <div
          role="tablist"
          aria-label="Model library sections"
          class="flex items-center p-1 rounded-lg bg-v2-background-bg-layer-01 border border-v2-border-border-base"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab() === "discover"}
            class={`px-3 py-1 rounded text-[11px] font-medium transition-colors ${
              activeTab() === "discover"
                ? "bg-v2-background-bg-layer-02 text-v2-text-text-base shadow-sm font-semibold"
                : "text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => setActiveTab("discover")}
          >
            Discover
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab() === "my-models"}
            class={`px-3 py-1 rounded text-[11px] font-medium transition-colors ${
              activeTab() === "my-models"
                ? "bg-v2-background-bg-layer-02 text-v2-text-text-base shadow-sm font-semibold"
                : "text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => setActiveTab("my-models")}
          >
            My Models
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab() === "downloads"}
            class={`px-3 py-1 rounded text-[11px] font-medium transition-colors flex items-center gap-1.5 ${
              activeTab() === "downloads"
                ? "bg-v2-background-bg-layer-02 text-v2-text-text-base shadow-sm font-semibold"
                : "text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => setActiveTab("downloads")}
          >
            <span>Downloads</span>
            <Show when={activeDownloadCount() > 0}>
              <span class="w-4 h-4 rounded-full bg-v2-background-bg-accent text-v2-text-text-accent-inverted text-[9px] font-bold flex items-center justify-center animate-pulse motion-reduce:animate-none">
                {activeDownloadCount()}
              </span>
            </Show>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab() === "providers"}
            class={`px-3 py-1 rounded text-[11px] font-medium transition-colors ${
              activeTab() === "providers"
                ? "bg-v2-background-bg-layer-02 text-v2-text-text-base shadow-sm font-semibold"
                : "text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => setActiveTab("providers")}
          >
            External Providers
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab() === "storage"}
            class={`px-3 py-1 rounded text-[11px] font-medium transition-colors ${
              activeTab() === "storage"
                ? "bg-v2-background-bg-layer-02 text-v2-text-text-base shadow-sm font-semibold"
                : "text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => setActiveTab("storage")}
          >
            Storage
          </button>
        </div>
      </div>

      {/* Tab Panels */}
      <div>
        <Show when={activeTab() === "discover"}>
          <DiscoverView onDownloadStarted={() => setActiveTab("downloads")} />
        </Show>

        <Show when={activeTab() === "my-models"}>
          <MyModelsView />
        </Show>

        <Show when={activeTab() === "downloads"}>
          <DownloadsView onImportSuccess={() => setActiveTab("my-models")} />
        </Show>

        <Show when={activeTab() === "providers"}>
          <ExternalLocalProvidersSection />
        </Show>

        <Show when={activeTab() === "storage"}>
          <StorageSettingsView />
        </Show>
      </div>
    </div>
  )
}

