import { type Component, createSignal, For, onMount, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Spinner } from "@opencode/ui/spinner"
import { useServerSDK } from "@/runtime/server/client"
import { showToast } from "@/shell/notifications/toast"
import { CapabilityBadge } from "./capability-badge"

export const ExternalLocalProvidersSection: Component = () => {
  const serverSdk = useServerSDK()

  const [providers, setProviders] = createSignal<any[]>([])
  const [loading, setLoading] = createSignal(true)
  const [testingId, setTestingId] = createSignal<string | null>(null)
  const [testResult, setTestResult] = createSignal<Record<string, { success: boolean; message: string }>>({})
  const [editingId, setEditingId] = createSignal<string | null>(null)
  const [editEndpoint, setEditEndpoint] = createSignal("")
  const [editApiKey, setEditApiKey] = createSignal("")

  const loadProviders = async () => {
    setLoading(true)
    try {
      const list = await (serverSdk.api as any).externalLocalProvider.list()
      setProviders([...list])
    } catch {
      // Ignore background fetch error
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void loadProviders()
  })

  const handleTest = async (provider: any) => {
    setTestingId(provider.id)
    try {
      const result = await (serverSdk.api as any).externalLocalProvider.test({
        type: provider.type,
        endpoint: provider.endpoint,
      })
      setTestResult((prev) => ({
        ...prev,
        [provider.id]: {
          success: result.success,
          message: result.message,
        },
      }))
    } catch (e: any) {
      setTestResult((prev) => ({
        ...prev,
        [provider.id]: {
          success: false,
          message: e?.message ?? "Connection test failed",
        },
      }))
    } finally {
      setTestingId(null)
    }
  }

  const handleRefresh = async (providerId: string) => {
    try {
      const updated = await (serverSdk.api as any).externalLocalProvider.refresh({ id: providerId })
      setProviders([...updated])
    } catch (e: any) {
      showToast({
        variant: "error",
        title: "Refresh failed",
        description: e?.message ?? String(e),
      })
    }
  }

  const handleToggle = async (provider: any) => {
    try {
      await (serverSdk.api as any).externalLocalProvider.configure({
        id: provider.id,
        enabled: !provider.enabled,
      })
      await loadProviders()
    } catch (e: any) {
      showToast({
        variant: "error",
        title: "Failed to update provider",
        description: e?.message ?? String(e),
      })
    }
  }

  const handleSaveEdit = async (providerId: string) => {
    try {
      await (serverSdk.api as any).externalLocalProvider.configure({
        id: providerId,
        endpoint: editEndpoint(),
        apiKey: editApiKey(),
      })
      setEditingId(null)
      await loadProviders()
      showToast({
        variant: "success",
        title: "Configuration saved",
      })
    } catch (e: any) {
      showToast({
        variant: "error",
        title: "Failed to save configuration",
        description: e?.message ?? String(e),
      })
    }
  }

  const startEdit = (provider: any) => {
    setEditingId(provider.id)
    setEditEndpoint(provider.endpoint)
    setEditApiKey("")
  }

  return (
    <div class="mb-6 p-4 rounded-lg bg-v2-background-bg-layer-01 border border-v2-border-border-base">
      <div class="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <div class="flex items-center gap-2">
          <Icon name="server" size="small" class="text-v2-icon-icon-accent" />
          <h3 class="m-0 text-[14px] font-semibold text-v2-text-text-base">
            Connected Local AI Services (Ollama, LM Studio & Custom)
          </h3>
        </div>
        <Button variant="neutral" size="small" onClick={loadProviders} disabled={loading()} class="gap-1.5">
          <Show when={loading()} fallback={<Icon name="refresh" size="small" />}>
            <Spinner />
          </Show>
          <span>Check Services</span>
        </Button>
      </div>

      <p class="m-0 mb-4 text-[12px] text-v2-text-text-muted">
        Auto-discover or connect to local inference engines running on your machine. Discovered models appear directly
        in the model selector.
      </p>

      <div class="flex flex-col gap-3">
        <For each={providers()}>
          {(p) => {
            const isEditing = () => editingId() === p.id
            const result = () => testResult()[p.id]

            const badgeClasses = () => {
              if (p.health === "connected") {
                return "bg-v2-state-bg-success text-v2-state-fg-success border-v2-state-border-success"
              }
              if (p.health === "degraded") {
                return "bg-v2-state-bg-warning text-v2-state-fg-warning border-v2-state-border-warning"
              }
              if (p.health === "error") {
                return "bg-v2-state-bg-error text-v2-state-fg-error border-v2-state-border-error"
              }
              return "bg-v2-background-bg-layer-02 text-v2-text-text-muted border-v2-border-border-muted"
            }

            return (
              <div class="p-3.5 rounded-md bg-v2-background-bg-base border border-v2-border-border-muted hover:border-v2-border-border-base transition-colors">
                <div class="flex items-center justify-between gap-3 mb-2 flex-wrap">
                  <div class="flex items-center gap-2">
                    <span class="font-semibold text-[13px] text-v2-text-text-base">{p.name}</span>
                    <span
                      class={`px-2 py-0.5 rounded-full text-[11px] font-medium border capitalize ${badgeClasses()}`}
                    >
                      {p.health}
                    </span>
                    <Show when={p.models && p.models.length > 0}>
                      <span class="text-[12px] text-v2-text-text-muted">
                        ({p.models.length} model{p.models.length === 1 ? "" : "s"})
                      </span>
                    </Show>
                  </div>

                  <div class="flex items-center gap-1.5 flex-wrap">
                    <Button variant="ghost" size="small" onClick={() => handleTest(p)} disabled={testingId() === p.id}>
                      <Show when={testingId() === p.id} fallback="Test Connection">
                        <Spinner />
                      </Show>
                    </Button>
                    <Button variant="ghost" size="small" onClick={() => handleRefresh(p.id)}>
                      Refresh
                    </Button>
                    <Button variant="ghost" size="small" onClick={() => startEdit(p)}>
                      Configure
                    </Button>
                    <Button variant={p.enabled ? "neutral" : "submit"} size="small" onClick={() => handleToggle(p)}>
                      {p.enabled ? "Disable" : "Enable"}
                    </Button>
                  </div>
                </div>

                <div class="text-[12px] text-v2-text-text-muted mb-1.5">
                  Endpoint:{" "}
                  <code class="font-mono text-v2-text-text-base bg-v2-background-bg-layer-01 px-1.5 py-0.5 rounded border border-v2-border-border-muted">
                    {p.endpoint}
                  </code>
                </div>

                <Show when={result()}>
                  <div
                    class={`px-2.5 py-1.5 rounded text-[12px] mb-2 border ${
                      result()!.success
                        ? "bg-v2-state-bg-success text-v2-state-fg-success border-v2-state-border-success"
                        : "bg-v2-state-bg-error text-v2-state-fg-error border-v2-state-border-error"
                    }`}
                  >
                    {result()!.message}
                  </div>
                </Show>

                <Show when={isEditing()}>
                  <div class="p-3 my-2 rounded-md bg-v2-background-bg-layer-01 border border-v2-border-border-base flex flex-col gap-2.5">
                    <div>
                      <label class="text-[11px] font-medium text-v2-text-text-muted block mb-1">
                        Custom Endpoint URL
                      </label>
                      <input
                        type="text"
                        value={editEndpoint()}
                        onInput={(e) => setEditEndpoint(e.currentTarget.value)}
                        class="w-full px-2.5 py-1.5 text-[12px] rounded bg-v2-background-bg-base text-v2-text-text-base border border-v2-border-border-base focus:outline-none focus:border-v2-border-border-accent"
                      />
                    </div>
                    <div>
                      <label class="text-[11px] font-medium text-v2-text-text-muted block mb-1">
                        Optional API Key (will be masked)
                      </label>
                      <input
                        type="password"
                        placeholder="Leave blank if unauthenticated"
                        value={editApiKey()}
                        onInput={(e) => setEditApiKey(e.currentTarget.value)}
                        class="w-full px-2.5 py-1.5 text-[12px] rounded bg-v2-background-bg-base text-v2-text-text-base border border-v2-border-border-base focus:outline-none focus:border-v2-border-border-accent"
                      />
                    </div>
                    <div class="flex gap-2 justify-end">
                      <Button variant="ghost" size="small" onClick={() => setEditingId(null)}>
                        Cancel
                      </Button>
                      <Button variant="submit" size="small" onClick={() => handleSaveEdit(p.id)}>
                        Save
                      </Button>
                    </div>
                  </div>
                </Show>

                <Show when={p.models && p.models.length > 0}>
                  <div class="flex flex-wrap gap-1.5 mt-2">
                    <For each={p.models}>
                      {(m) => (
                        <div class="px-2 py-1 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-muted text-[11px] flex items-center gap-1.5">
                          <span class="font-medium text-v2-text-text-base">{m.name}</span>
                          <Show when={m.capabilities.tools}>
                            <CapabilityBadge type="tools" status="detected" />
                          </Show>
                          <Show when={m.capabilities.vision}>
                            <CapabilityBadge type="vision" status="detected" />
                          </Show>
                          <Show when={m.capabilities.reasoning}>
                            <CapabilityBadge type="reasoning" status="detected" />
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )
          }}
        </For>
      </div>
    </div>
  )
}
