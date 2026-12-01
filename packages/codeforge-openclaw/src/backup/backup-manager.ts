import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import type { OpenClawSessionLink, PermissionGrant } from "../types.js"
import type { PermissionPolicySnapshot } from "../permission-bridge/permission-broker.js"

export interface OpenClawBackupPayload {
  readonly schemaVersion: 1
  readonly id: string
  readonly createdAt: number
  readonly includesSecrets: boolean
  readonly policy: PermissionPolicySnapshot
  readonly grants: readonly PermissionGrant[]
  readonly sessionLinks: readonly OpenClawSessionLink[]
  readonly encryptedSecrets?: {
    readonly alg: "aes-256-gcm"
    readonly salt: string
    readonly iv: string
    readonly tag: string
    readonly ciphertext: string
  }
}

export interface OpenClawBackupEnvelope {
  readonly sha256: string
  readonly payload: OpenClawBackupPayload
}

export interface OpenClawBackupSummary {
  readonly id: string
  readonly filePath: string
  readonly createdAt: number
  readonly sizeBytes: number
  readonly sha256: string
  readonly includesSecrets: boolean
  readonly grantCount: number
  readonly sessionLinkCount: number
  readonly valid: boolean
}

function computeChecksum(payload: OpenClawBackupPayload): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex")
}

function sanitizeBackupId(id: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(id) || id.includes("..")) {
    throw new Error(`Invalid backup ID: ${id}`)
  }
  return id
}

function encryptSecrets(secrets: Record<string, string>, password: string) {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = scryptSync(password, salt, 32)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(secrets), "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    alg: "aes-256-gcm" as const,
    salt: salt.toString("hex"),
    iv: iv.toString("hex"),
    tag: tag.toString("hex"),
    ciphertext: ciphertext.toString("hex"),
  }
}

export function decryptBackupSecrets(
  encrypted: NonNullable<OpenClawBackupPayload["encryptedSecrets"]>,
  password: string,
): Record<string, string> {
  const key = scryptSync(password, Buffer.from(encrypted.salt, "hex"), 32)
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(encrypted.iv, "hex"))
  decipher.setAuthTag(Buffer.from(encrypted.tag, "hex"))
  const plain = Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext, "hex")),
    decipher.final(),
  ]).toString("utf8")
  return JSON.parse(plain) as Record<string, string>
}

export class OpenClawBackupManager {
  private readonly backupDir: string

  constructor(backupDir?: string) {
    this.backupDir = backupDir ?? join(homedir(), ".codeforge", "openclaw-backups")
  }

  private resolveSafePath(id: string): string {
    const safeId = sanitizeBackupId(id)
    const target = resolve(this.backupDir, `${safeId}.json`)
    if (!target.startsWith(resolve(this.backupDir))) {
      throw new Error("Backup path traversal rejected")
    }
    return target
  }

  createBackup(input: {
    policy: PermissionPolicySnapshot
    grants: readonly PermissionGrant[]
    sessionLinks: readonly OpenClawSessionLink[]
    secrets?: Record<string, string>
    encryptionPassword?: string
  }): OpenClawBackupSummary {
    mkdirSync(this.backupDir, { recursive: true, mode: 0o700 })
    const now = Date.now()
    const id = `oc-backup-${now}-${randomUUID().slice(0, 6)}`
    const includesSecrets = Boolean(input.secrets && input.encryptionPassword)
    const payload: OpenClawBackupPayload = {
      schemaVersion: 1,
      id,
      createdAt: now,
      includesSecrets,
      policy: input.policy,
      grants: input.grants.filter((g) => g.expiresAt === undefined || g.expiresAt > now),
      sessionLinks: input.sessionLinks,
      ...(includesSecrets && input.secrets && input.encryptionPassword
        ? { encryptedSecrets: encryptSecrets(input.secrets, input.encryptionPassword) }
        : {}),
    }
    const sha256 = computeChecksum(payload)
    const envelope: OpenClawBackupEnvelope = { sha256, payload }
    const filePath = this.resolveSafePath(id)
    const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
    try {
      writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), { encoding: "utf8", mode: 0o600 })
      renameSync(tmpPath, filePath)
      if (process.platform !== "win32") {
        chmodSync(filePath, 0o600)
      }
    } catch (err) {
      rmSync(tmpPath, { force: true })
      throw err
    }
    const sizeBytes = statSync(filePath).size
    return {
      id,
      filePath,
      createdAt: now,
      sizeBytes,
      sha256,
      includesSecrets,
      grantCount: payload.grants.length,
      sessionLinkCount: payload.sessionLinks.length,
      valid: true,
    }
  }

  listBackups(): readonly OpenClawBackupSummary[] {
    if (!existsSync(this.backupDir)) return []
    const items: OpenClawBackupSummary[] = []
    for (const file of readdirSync(this.backupDir)) {
      if (!file.endsWith(".json")) continue
      const filePath = join(this.backupDir, file)
      try {
        const env = JSON.parse(readFileSync(filePath, "utf8")) as OpenClawBackupEnvelope
        const valid = env?.payload?.schemaVersion === 1 && env.sha256 === computeChecksum(env.payload)
        items.push({
          id: env.payload.id,
          filePath,
          createdAt: env.payload.createdAt,
          sizeBytes: statSync(filePath).size,
          sha256: env.sha256,
          includesSecrets: Boolean(env.payload.includesSecrets),
          grantCount: env.payload.grants.length,
          sessionLinkCount: env.payload.sessionLinks.length,
          valid,
        })
      } catch {
        // skip unreadable backup
      }
    }
    return items.sort((a, b) => b.createdAt - a.createdAt)
  }

  verifyAndLoadBackup(id: string): OpenClawBackupPayload {
    const filePath = this.resolveSafePath(id)
    if (!existsSync(filePath)) {
      throw new Error(`Backup not found: ${id}`)
    }
    const env = JSON.parse(readFileSync(filePath, "utf8")) as OpenClawBackupEnvelope
    if (!env?.payload || env.payload.schemaVersion !== 1) {
      throw new Error(`Unsupported backup schema version in ${id}`)
    }
    if (env.sha256 !== computeChecksum(env.payload)) {
      throw new Error(`Backup integrity check failed (sha256 mismatch) for ${id}`)
    }
    return env.payload
  }

  previewBackup(id: string): {
    id: string
    createdAt: number
    schemaVersion: number
    includesSecrets: boolean
    policy: PermissionPolicySnapshot
    activeGrantCount: number
    expiredGrantsFiltered: number
    sessionLinkCount: number
  } {
    const payload = this.verifyAndLoadBackup(id)
    const now = Date.now()
    const activeGrants = payload.grants.filter((g) => g.expiresAt === undefined || g.expiresAt > now)
    return {
      id: payload.id,
      createdAt: payload.createdAt,
      schemaVersion: payload.schemaVersion,
      includesSecrets: payload.includesSecrets,
      policy: payload.policy,
      activeGrantCount: activeGrants.length,
      expiredGrantsFiltered: payload.grants.length - activeGrants.length,
      sessionLinkCount: payload.sessionLinks.length,
    }
  }

  deleteBackup(id: string): boolean {
    const filePath = this.resolveSafePath(id)
    if (!existsSync(filePath)) return false
    rmSync(filePath, { force: true })
    return true
  }
}
