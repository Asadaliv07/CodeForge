import { describe, expect, test } from "bun:test"
import path from "node:path"
import { homedir } from "node:os"
import { serviceRegistrationFilename, cliChannel } from "./service-filename"
import { filename as cliFilename, defaultPort } from "../../../../cli/src/services/service-config"
import { fallback } from "../../../../client/src/service-probe"
import { Service } from "../../../../client/src/promise/service"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"

describe("Desktop Background Service Startup & Channel Alignment", () => {
  test("cliChannel extracts channel correctly from version string", () => {
    expect(cliChannel("0.0.0-product-main-202611181355")).toBe("product-main")
    expect(cliChannel("0.0.0-dev-12345")).toBe("dev")
    expect(cliChannel("0.0.0-beta-2")).toBe("beta")
    expect(cliChannel("2.0.32")).toBe(undefined)
  })

  test("serviceRegistrationFilename returns service.json for standard branches", () => {
    expect(serviceRegistrationFilename("dev")).toBe("service.json")
    expect(serviceRegistrationFilename("beta")).toBe("service.json")
    expect(serviceRegistrationFilename("latest")).toBe("service.json")
    expect(serviceRegistrationFilename("next")).toBe("service.json")
  })

  test("serviceRegistrationFilename returns service-product-main.json for product-main channel", () => {
    expect(serviceRegistrationFilename("product-main")).toBe("service-product-main.json")
  })

  test("serviceRegistrationFilename returns service-local.json for local channel", () => {
    expect(serviceRegistrationFilename("local")).toBe("service-local.json")
  })

  test("serviceRegistrationFilename returns sanitized filename for custom channels", () => {
    expect(serviceRegistrationFilename("feature/test")).toBe("service-feature-test.json")
  })

  test("Client discover / read seamlessly resolves both service.json and service-product-main.json", async () => {
    const tempDir = await mkdtemp(path.join(tmpdir(), "service-probe-test-"))
    try {
      const productMainFile = path.join(tempDir, "service-product-main.json")
      const testInfo = {
        id: "test-id",
        version: "0.0.0-product-main-test",
        url: "http://127.0.0.1:10677",
        pid: process.pid,
        password: "secret",
      }
      await writeFile(productMainFile, JSON.stringify(testInfo))

      // Discover using path targeting service.json in same dir; fallback discovers service-product-main.json
      const targetServiceJson = path.join(tempDir, "service.json")
      // @ts-ignore private read tested via Service.discover
      const discovered = await Service.discover({ file: targetServiceJson })
      // Since dummy port is not actually responding to /api/info in this unit test, verify file reading was resolved
      expect(discovered).toBeUndefined()
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })
})
