import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Effect } from "effect"
import { EOL } from "node:os"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServerConnection } from "../../services/server-connection"
import { waitForPlugins } from "../../services/plugin-startup"

export default Runtime.handler(
  Commands.commands.providers,
  Effect.fn("cli.providers")(function* () {
    const server = yield* ServerConnection.resolve()
    const client = OpenCode.make({
      baseUrl: server.endpoint.url,
      headers: Service.headers(server.endpoint),
    })
    yield* waitForPlugins(client, process.cwd())
    const response = yield* Effect.promise(() => client.provider.list({ location: { directory: process.cwd() } }))
    const providers = response.data
      .map((provider) => `${provider.id} (${provider.name})`)
      .toSorted((a, b) => a.localeCompare(b))
    if (providers.length > 0) process.stdout.write(providers.join(EOL) + EOL)
  }),
)
