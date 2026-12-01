import { describe, expect, it } from "bun:test"
import dict from "./en"
import { DESKTOP_NATIVE_ENGLISH } from "./desktop-native"

describe("CodeForge Localized Strings & Branding", () => {
  it("uses CodeForge in about description and notices", () => {
    expect(dict["settings.about.description"]).toBe("CodeForge — Build. Understand. Ship.")
    expect(dict["settings.about.trademark"]).toContain("CodeForge is an independent derivative work")
    expect(dict["settings.about.notices.description"]).toBe("CodeForge includes the following open source software.")
  })

  it("uses CodeForge in desktop native menu strings", () => {
    expect(DESKTOP_NATIVE_ENGLISH["desktop.menu.app"]).toBe("CodeForge")
    expect(DESKTOP_NATIVE_ENGLISH["desktop.menu.documentation"]).toBe("CodeForge Documentation")
    expect(DESKTOP_NATIVE_ENGLISH["desktop.recovery.loadFailed"]).toBe("CodeForge failed to load")
  })
})
