export * as ExternalLocalProviderRegistry from "./service.js"
export {
  Service as ExternalLocalProviderService,
  layer as externalLocalProviderLayer,
  node as externalLocalProviderNode,
  projectExternalModelToModelInfo,
} from "./service.js"
export * from "./types.js"
export * from "./security.js"
export { OllamaAdapter } from "./adapters/ollama.js"
export { LMStudioAdapter } from "./adapters/lmstudio.js"
export { GenericOpenAIAdapter } from "./adapters/generic.js"
