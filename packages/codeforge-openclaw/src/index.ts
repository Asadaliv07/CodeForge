import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { OpenClawAgentBridge } from "./agent-bridge/agent-bridge.js"
import { OpenClawAutomationBridge } from "./automation-bridge/automation-bridge.js"
import { OpenClawChannelBridge } from "./channel-bridge/channel-bridge.js"
import { OpenClawDeviceBridge } from "./device-bridge/device-bridge.js"
import { OpenClawGatewayManager } from "./gateway/gateway-manager.js"
import { OpenClawMemoryBridge } from "./memory-bridge/memory-bridge.js"
import { CrossEnginePermissionBroker } from "./permission-bridge/permission-broker.js"
import { OpenClawPluginBridge } from "./plugin-bridge/plugin-bridge.js"
import { OpenClawProviderBridge } from "./provider-bridge/provider-bridge.js"
import { OpenClawSessionBridge } from "./session-bridge/session-bridge.js"
import { OpenClawSkillBridge } from "./skill-bridge/skill-bridge.js"
import { OpenClawToolBridge } from "./tool-bridge/tool-bridge.js"
import { OpenClawBackupManager } from "./backup/backup-manager.js"
import { OpenClawRuntimeDetector } from "./runtime/detector.js"
import { OpenClawInstallationManager } from "./runtime/installer.js"
import { OpenClawUpstreamManager } from "./upstream/update-manager.js"
import type { OpenClawGatewayConfig } from "./types.js"
import { UnifiedModeOrchestrator } from "./unified-orchestrator.js"

export * from "./types.js"
export * from "./lifecycle/process-supervisor.js"
export * from "./gateway/gateway-client.js"
export * from "./gateway/gateway-manager.js"
export * from "./permission-bridge/permission-broker.js"
export * from "./agent-bridge/agent-bridge.js"
export * from "./channel-bridge/channel-bridge.js"
export * from "./memory-bridge/memory-bridge.js"
export * from "./skill-bridge/skill-bridge.js"
export * from "./plugin-bridge/plugin-bridge.js"
export * from "./automation-bridge/automation-bridge.js"
export * from "./tool-bridge/tool-bridge.js"
export * from "./device-bridge/device-bridge.js"
export * from "./provider-bridge/provider-bridge.js"
export * from "./provider-bridge/provider-validator.js"
export * from "./session-bridge/session-bridge.js"
export * from "./unified-orchestrator.js"
export * from "./runtime/detector.js"
export * from "./runtime/installer.js"
export * from "./backup/backup-manager.js"
export * from "./upstream/update-manager.js"

export function resolveDefaultUpstreamRoot(startDir = process.cwd()): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const candidates = [
    process.env.CODEFORGE_OPENCLAW_ROOT,
    resourcesPath ? join(resourcesPath, "openclaw") : undefined,
    resolve(import.meta.dirname, "../../../upstream/openclaw"),
    resolve(startDir, "upstream/openclaw"),
    resolve(startDir, "../../upstream/openclaw"),
  ].filter((x): x is string => Boolean(x))

  for (const candidate of candidates) {
    if (existsSync(join(candidate, "openclaw.mjs"))) {
      return candidate
    }
  }
  return candidates[0] ?? resolve(startDir, "upstream/openclaw")
}

export class CodeForgeOpenClawBridge {
  readonly gateway: OpenClawGatewayManager
  readonly permissions: CrossEnginePermissionBroker
  readonly agents: OpenClawAgentBridge
  readonly channels: OpenClawChannelBridge
  readonly memory: OpenClawMemoryBridge
  readonly skills: OpenClawSkillBridge
  readonly plugins: OpenClawPluginBridge
  readonly automation: OpenClawAutomationBridge
  readonly tools: OpenClawToolBridge
  readonly devices: OpenClawDeviceBridge
  readonly providers: OpenClawProviderBridge
  readonly sessions: OpenClawSessionBridge
  readonly unified: UnifiedModeOrchestrator
  readonly runtime: OpenClawRuntimeDetector
  readonly installer: OpenClawInstallationManager
  readonly backup: OpenClawBackupManager
  readonly upstream: OpenClawUpstreamManager

  constructor(config?: Partial<OpenClawGatewayConfig>) {
    const upstreamRoot = config?.upstreamRoot ?? resolveDefaultUpstreamRoot()
    const fullConfig: OpenClawGatewayConfig = {
      upstreamRoot,
      port: config?.port ?? Number(process.env.OPENCLAW_GATEWAY_PORT ?? 18789),
      bind: config?.bind ?? "loopback",
      token: config?.token,
      autoRestart: config?.autoRestart ?? true,
      maxRestarts: config?.maxRestarts ?? 5,
      stateDir: config?.stateDir,
      nodeBin: config?.nodeBin,
    }

    this.gateway = new OpenClawGatewayManager(fullConfig)
    this.permissions = new CrossEnginePermissionBroker()
    this.agents = new OpenClawAgentBridge(this.gateway, this.permissions)
    this.channels = new OpenClawChannelBridge(this.gateway, this.permissions)
    this.memory = new OpenClawMemoryBridge(this.gateway, this.permissions, fullConfig.stateDir)
    this.skills = new OpenClawSkillBridge(this.gateway, this.permissions, upstreamRoot)
    this.plugins = new OpenClawPluginBridge(this.gateway, this.permissions, upstreamRoot)
    this.automation = new OpenClawAutomationBridge(this.gateway, this.permissions)
    this.tools = new OpenClawToolBridge(this.gateway, this.permissions)
    this.devices = new OpenClawDeviceBridge(this.gateway, this.permissions)
    this.providers = new OpenClawProviderBridge(this.gateway)
    this.sessions = new OpenClawSessionBridge(this.gateway, this.permissions)
    this.unified = new UnifiedModeOrchestrator(this.sessions, this.channels, this.permissions)
    this.runtime = new OpenClawRuntimeDetector(upstreamRoot, fullConfig.port, fullConfig.stateDir)
    this.installer = new OpenClawInstallationManager(upstreamRoot, this.runtime, this.gateway, fullConfig.stateDir)
    this.backup = new OpenClawBackupManager()
    this.upstream = new OpenClawUpstreamManager(upstreamRoot)
  }
}

let sharedBridge: CodeForgeOpenClawBridge | null = null

export function getSharedOpenClawBridge(): CodeForgeOpenClawBridge {
  if (!sharedBridge) {
    sharedBridge = new CodeForgeOpenClawBridge()
  }
  return sharedBridge
}
