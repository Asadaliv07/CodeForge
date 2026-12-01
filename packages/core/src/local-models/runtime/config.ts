export const RUNTIME_CONFIG = {
  LOOPBACK_HOST: "127.0.0.1",
  DEFAULT_IDLE_TIMEOUT_MINUTES: 10,
  STARTUP_TIMEOUT_MS: 60_000,
  HEALTH_POLL_INTERVAL_MS: 250,
  SHUTDOWN_TIMEOUT_MS: 3_000,
  DEFAULT_CONTEXT_LENGTH: 4096,
  MAX_RESTARTS: 2,
  RESTART_WINDOW_MS: 60_000,
  LOG_BUFFER_MAX_LINES: 100,
} as const

/**
 * Redacts an authentication token or secret from log messages and diagnostic outputs.
 */
export function redactSecret(text: string, secret?: string): string {
  if (!secret || secret.length === 0) return text
  return text.replaceAll(secret, "[REDACTED_TOKEN]")
}
