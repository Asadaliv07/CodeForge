import { createSignal, For, onMount, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { openclawApi } from "./api"

const STEPS = [
  "Welcome",
  "Runtime Detection",
  "Runtime Verification",
  "Provider Readiness",
  "Gateway Initialization",
  "Permission Setup",
  "Final Verification",
] as const

export function OpenClawSetupWizard(props: { onComplete: () => void }) {
  const [step, setStep] = createSignal(0)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [runtime, setRuntime] = createSignal<Awaited<ReturnType<typeof openclawApi.detectRuntime>> | null>(null)
  const [gatewayState, setGatewayState] = createSignal<string>("unknown")
  const [policyProfile, setPolicyProfile] = createSignal<"strict" | "balanced" | "autonomous">("balanced")
  const [verified, setVerified] = createSignal(false)

  async function runDetect() {
    setBusy(true)
    setError(null)
    try {
      const res = await openclawApi.detectRuntime()
      setRuntime(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function startAndVerifyGateway() {
    setBusy(true)
    setError(null)
    try {
      const st = await openclawApi.startGateway()
      setGatewayState(`${st.state} (${st.connected ? "WS v4 connected" : "connecting"})`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function applyPolicy() {
    setBusy(true)
    setError(null)
    try {
      await openclawApi.setPolicy({ profile: policyProfile() })
      const st = await openclawApi.getStatus()
      setVerified(st.state === "running" && st.connected)
      setStep(6)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  onMount(() => {
    void runDetect()
  })

  return (
    <div class="rounded-lg border border-v2-border-border-muted p-5 flex flex-col gap-4">
      <div class="flex items-center justify-between">
        <div>
          <div class="text-16-medium text-text-strong">OpenClaw Initialization Wizard</div>
          <div class="text-12-regular text-text-weak">Step {step() + 1} of {STEPS.length}: {STEPS[step()]}</div>
        </div>
        <div class="flex gap-1">
          <For each={STEPS}>
            {(_, idx) => (
              <span class={`h-1.5 w-6 rounded-full ${idx() <= step() ? "bg-text-strong" : "bg-surface-base-hover"}`} />
            )}
          </For>
        </div>
      </div>

      <Show when={error()}>
        <div class="rounded-md border border-border-critical-base bg-surface-critical-base/10 px-3 py-2 text-12-regular text-text-critical-base">
          {error()}
        </div>
      </Show>

      <Show when={step() === 0}>
        <div class="text-13-regular text-text-base flex flex-col gap-2">
          <p><strong>CodeForge</strong> provides local coding agents, LSP, terminal, and file editing.</p>
          <p><strong>OpenClaw</strong> adds the Gateway, messaging channels, memory, skills, plugins, and automation.</p>
          <p>Both engines run independently and coordinate through CodeForge's authoritative Permission Broker.</p>
        </div>
      </Show>

      <Show when={step() === 1 || step() === 2}>
        <div class="text-13-regular flex flex-col gap-1.5">
          <div>Upstream Source: {runtime()?.upstreamPresent ? "Present" : "Missing"} ({runtime()?.upstreamVersion ?? "unknown"})</div>
          <div>Upstream Build: {runtime()?.upstreamBuilt ? "Built" : "Not built"}</div>
          <div>Node.js: {runtime()?.nodeVersion ?? "unknown"} ({runtime()?.nodeCompatible ? "Compatible" : "Incompatible"})</div>
          <div>Port {runtime()?.port ?? 18789}: {runtime()?.portAvailable ? "Available" : "In use"}</div>
          <Button size="small" variant="outline" disabled={busy()} onClick={() => void runDetect()}>Re-check Runtime</Button>
        </div>
      </Show>

      <Show when={step() === 3}>
        <div class="text-13-regular flex flex-col gap-2">
          <div>Detected Environment Providers: {runtime()?.envProvidersConfigured.length ? runtime()!.envProvidersConfigured.join(", ") : "None detected in env (configure in Settings -> Providers)"}</div>
        </div>
      </Show>

      <Show when={step() === 4}>
        <div class="text-13-regular flex flex-col gap-2">
          <div>Gateway Status: {gatewayState()}</div>
          <Button size="small" variant="contrast" disabled={busy()} onClick={() => void startAndVerifyGateway()}>Start & Verify Gateway</Button>
        </div>
      </Show>

      <Show when={step() === 5}>
        <div class="flex flex-col gap-2">
          <div class="text-13-regular">Select default cross-engine permission policy:</div>
          <div class="flex gap-2">
            <For each={["strict", "balanced", "autonomous"] as const}>
              {(p) => (
                <Button size="small" variant={policyProfile() === p ? "contrast" : "outline"} onClick={() => setPolicyProfile(p)}>
                  {p}
                </Button>
              )}
            </For>
          </div>
          <Button size="small" variant="contrast" disabled={busy()} onClick={() => void applyPolicy()}>Save Policy & Verify</Button>
        </div>
      </Show>

      <Show when={step() === 6}>
        <div class="text-13-regular flex flex-col gap-2">
          <div>Setup Verification: <strong>{verified() ? "Verified & Connected" : "Gateway Offline (can be started anytime)"}</strong></div>
          <Button size="small" variant="contrast" onClick={props.onComplete}>Finish & Open Dashboard</Button>
        </div>
      </Show>

      <div class="flex justify-between pt-2 border-t border-v2-border-border-muted">
        <Button size="small" variant="ghost" disabled={step() === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>Back</Button>
        <Show when={step() < 6}>
          <Button size="small" variant="outline" onClick={() => setStep((s) => Math.min(6, s + 1))}>Next</Button>
        </Show>
      </div>
    </div>
  )
}

