export * as SessionLifecyclePipeline from "./pipeline.js"

import { Effect } from "effect"
import { PreStepDecision, RequestErrorDecision, type PreStepPayload, type RequestErrorPayload, type TurnStoppingPayload } from "./types.js"
import { WaterfallPipeline } from "./waterfall.js"

export class PreStepPipeline extends WaterfallPipeline<PreStepPayload, PreStepDecision> {
  run(payload: PreStepPayload): Effect.Effect<PreStepDecision> {
    return this.execute(payload, (input) =>
      Effect.succeed(PreStepDecision.Enter({ messages: input.messages })),
    )
  }
}

export class RequestErrorPipeline extends WaterfallPipeline<RequestErrorPayload, RequestErrorDecision> {
  run(payload: RequestErrorPayload): Effect.Effect<RequestErrorDecision> {
    return this.execute(payload, (input) =>
      Effect.succeed(RequestErrorDecision.Retry({ delayMillis: input.defaultDelay })),
    )
  }
}

export class TurnStoppingPipeline extends WaterfallPipeline<TurnStoppingPayload, void> {
  run(payload: TurnStoppingPayload): Effect.Effect<void> {
    return this.execute(payload, () => Effect.void)
  }
}

export class SessionLifecyclePipelines {
  readonly preStep = new PreStepPipeline()
  readonly requestError = new RequestErrorPipeline()
  readonly turnStopping = new TurnStoppingPipeline()
}

