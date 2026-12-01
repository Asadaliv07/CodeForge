import type { ExternalLocalProvider } from "@opencode/schema/external-local-provider"

export type ProviderType = ExternalLocalProvider.ProviderType
export type HealthStatus = ExternalLocalProvider.HealthStatus
export type CapabilityEvidence = ExternalLocalProvider.CapabilityEvidence
export type NormalizedCapabilities = ExternalLocalProvider.NormalizedCapabilities
export type ExternalModel = ExternalLocalProvider.ExternalModel
export type ProviderRecord = ExternalLocalProvider.ProviderRecord
export type ConfigureInput = ExternalLocalProvider.ConfigureInput
export type TestConnectionInput = ExternalLocalProvider.TestConnectionInput
export type TestConnectionResult = ExternalLocalProvider.TestConnectionResult

export interface ExternalProviderAdapter {
  readonly type: ProviderType
  readonly defaultEndpoint: string
  probeAndDiscover(
    endpoint: string,
    apiKey?: string,
    customModelIds?: readonly string[],
  ): Promise<{ models: readonly ExternalModel[]; error?: string }>
  testConnection(endpoint: string, apiKey?: string): Promise<TestConnectionResult>
}
