export * as ComputerControl from "./computer-control.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import { PermissionPolicy } from "@opencode/schema/permission-policy"
import { Context, Effect, Layer, Schema } from "effect"
import { Permission } from "../permission.js"
import type { SessionErrors } from "../session/error.js"
import type { Tool } from "../tool.js"

export const Status = PermissionPolicy.ComputerControlStatus
export type Status = PermissionPolicy.ComputerControlStatus

export type MouseAction =
  | { readonly type: "move"; readonly x: number; readonly y: number }
  | { readonly type: "click"; readonly x: number; readonly y: number; readonly button?: "left" | "right" | "middle" }
  | { readonly type: "scroll"; readonly dx: number; readonly dy: number }

export type KeyboardAction =
  | { readonly type: "type"; readonly text: string }
  | { readonly type: "hotkey"; readonly keys: readonly string[] }

export interface Driver {
  readonly status: () => Effect.Effect<Status>
  readonly mouse: (action: MouseAction) => Effect.Effect<void, UnavailableError>
  readonly keyboard: (action: KeyboardAction) => Effect.Effect<void, UnavailableError>
  readonly captureScreen: () => Effect.Effect<{ readonly mime: string; readonly dataBase64: string }, UnavailableError>
}

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("ComputerControl.UnavailableError", {
  message: Schema.String,
}) {}

export interface Interface {
  readonly status: () => Effect.Effect<Status>
  readonly executeMouse: (
    action: MouseAction,
    context: Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">,
  ) => Effect.Effect<void, UnavailableError | Permission.Error | SessionErrors.NotFoundError>
  readonly executeKeyboard: (
    action: KeyboardAction,
    context: Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">,
  ) => Effect.Effect<void, UnavailableError | Permission.Error | SessionErrors.NotFoundError>
  readonly captureScreen: (
    context: Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">,
  ) => Effect.Effect<{ readonly mime: string; readonly dataBase64: string }, UnavailableError | Permission.Error | SessionErrors.NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ComputerControl") {}

const defaultDriver: Driver = {
  status: () =>
    Effect.succeed({
      supported: process.platform === "darwin" || process.platform === "win32" || process.platform === "linux",
      driverAvailable: false,
      platform: process.platform,
      reason:
        "No native OS input/screen automation driver is attached in this runtime. Permissions and emergency controls are enforced, and a native driver can be plugged into ComputerControl.Driver.",
    }),
  mouse: () =>
    Effect.fail(
      new UnavailableError({
        message: "Native mouse automation driver is not available in this runtime.",
      }),
    ),
  keyboard: () =>
    Effect.fail(
      new UnavailableError({
        message: "Native keyboard automation driver is not available in this runtime.",
      }),
    ),
  captureScreen: () =>
    Effect.fail(
      new UnavailableError({
        message: "Native screen capture driver is not available in this runtime.",
      }),
    ),
}

export function makeLayer(driver: Driver = defaultDriver) {
  return Layer.effect(
    Service,
    Effect.gen(function* () {
      const permission = yield* Permission.Service

      const executeMouse = Effect.fn("ComputerControl.executeMouse")(function* (
        action: MouseAction,
        context: Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">,
      ) {
        yield* permission.assert({
          action: `computer.mouse.${action.type}`,
          resources: ["type" in action && "x" in action ? `${action.x},${action.y}` : "*"],
          metadata: { action },
          ...Permission.invocation(context),
        })
        return yield* driver.mouse(action)
      })

      const executeKeyboard = Effect.fn("ComputerControl.executeKeyboard")(function* (
        action: KeyboardAction,
        context: Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">,
      ) {
        yield* permission.assert({
          action: `computer.keyboard.${action.type}`,
          resources: [action.type === "hotkey" ? action.keys.join("+") : "[text]"],
          metadata: { type: action.type },
          ...Permission.invocation(context),
        })
        return yield* driver.keyboard(action)
      })

      const captureScreen = Effect.fn("ComputerControl.captureScreen")(function* (
        context: Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">,
      ) {
        yield* permission.assert({
          action: "computer.screen.capture",
          resources: ["display"],
          ...Permission.invocation(context),
        })
        return yield* driver.captureScreen()
      })

      return Service.of({
        status: driver.status,
        executeMouse,
        executeKeyboard,
        captureScreen,
      })
    }),
  )
}

export const node = makeLocationNode({
  service: Service,
  layer: makeLayer(),
  deps: [Permission.node],
})

