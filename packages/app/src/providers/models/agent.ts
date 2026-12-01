import { isCodeForgeAgent } from "@opencode/session-ui/agent"

export function hasCustomAgent(items: Array<{ native?: boolean; name?: string }>) {
  return items.some((item) => item.native === false || isCodeForgeAgent(item.name))
}

export function resolveAgent<T extends { name: string }>(items: T[], name?: string) {
  return items.find((item) => item.name === name) ?? items.find((item) => item.name === "build") ?? items[0]
}
