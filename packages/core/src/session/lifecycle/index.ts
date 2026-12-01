export * as SessionLifecycle from "./index.js"

export * from "./types.js"
export * from "./waterfall.js"
export * from "./pipeline.js"

import { Context, Effect, Layer } from "effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { SessionLifecyclePipelines } from "./pipeline.js"
import {
  type PreStepPayload,
  type PreStepDecision,
  type RequestErrorPayload,
  type RequestErrorDecision,
  type TurnStoppingPayload,
} from "./types.js"

export interface Interface {
  readonly pipelines: SessionLifecyclePipelines
  readonly onPreStep: (payload: PreStepPayload) => Effect.Effect<PreStepDecision>
  readonly onRequestError: (payload: RequestErrorPayload) => Effect.Effect<RequestErrorDecision>
  readonly onTurnStopping: (payload: TurnStoppingPayload) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionLifecycle") {}

export const layer = Layer.sync(Service, () => {
  const pipelines = new SessionLifecyclePipelines()
  return Service.of({
    pipelines,
    onPreStep: (payload) => pipelines.preStep.run(payload),
    onRequestError: (payload) => pipelines.requestError.run(payload),
    onTurnStopping: (payload) => pipelines.turnStopping.run(payload),
  })
})

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [],
})

