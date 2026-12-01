import { getAgentIdentity } from "../agent/agent-identity"

export function agentLabel(agent: string | undefined, visible: boolean) {
  if (!visible || !agent) return ""
  return getAgentIdentity(agent).name
}
