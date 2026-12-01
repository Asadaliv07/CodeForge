import { EOL } from "os"
import { Effect } from "effect"
import { Health } from "@opencode/util/health"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"

export default Runtime.handler(
  Commands.commands.debug.commands.doctor,
  Effect.fn("cli.debug.doctor")(function* (input) {
    const report = yield* Health.runDiagnostics()

    if (input.json) {
      process.stdout.write(JSON.stringify(report, null, 2) + EOL)
      return
    }

    const lines: string[] = []
    lines.push("OpenForge Doctor — Production Subsystem Health")
    lines.push("==============================================")
    lines.push(`Overall Status: ${report.status}`)
    lines.push(`Timestamp:      ${report.timestamp}`)
    lines.push("")

    for (const check of report.checks) {
      const badge = check.status === "PASS" ? "[PASS]" : check.status === "WARN" ? "[WARN]" : "[FAIL]"
      lines.push(`${badge.padEnd(8)} ${check.name.padEnd(30)} ${check.message}`)
    }

    lines.push("")
    lines.push(
      `Summary: ${report.summary.total} checks (${report.summary.passed} passed, ${report.summary.warned} warned, ${report.summary.failed} failed)`,
    )

    process.stdout.write(lines.join(EOL) + EOL)
  }),
)
