export function cliChannel(version: string | undefined): string | undefined {
  if (!version) return undefined
  const match = version.match(/^0\.0\.0-([a-zA-Z0-9._-]+)-\d+/)
  return match ? match[1] : undefined
}

export function serviceRegistrationFilename(channel: string = "dev") {
  if (channel === "local") return "service-local.json"
  if (channel === "latest" || channel === "dev" || channel === "beta" || channel === "next") {
    return "service.json"
  }
  return `service-${channel.replace(/[^a-zA-Z0-9._-]/g, "-")}.json`
}
