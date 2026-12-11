import { registerContextMenus, type ContextMenusLike } from "./context-menus"

describe("registerContextMenus (D02)", () => {
  it("registers every menu item with Chrome 116-122 callback-only removeAll returning undefined", async () => {
    const items = new Map<string, chrome.contextMenus.CreateProperties>()
    const runtime: { lastError?: { message?: string } } = {}
    // Chrome 116-122: removeAll takes a callback and returns void (no Promise).
    const contextMenus: ContextMenusLike = {
      removeAll(callback) {
        items.clear()
        callback()
      },
      create(props, callback) {
        if (!props.id || items.has(props.id)) throw new Error(`Duplicate id: ${props.id}`)
        items.set(props.id, props)
        callback?.()
      },
    }

    await expect(
      registerContextMenus(
        contextMenus,
        () => runtime.lastError,
        (key) => key
      )
    ).resolves.toBe(true)
    expect(items.size).toBe(10)
    expect([...items.keys()]).toEqual(
      expect.arrayContaining([
        "cognia-capture-selection",
        "cognia-capture-page",
        "cognia-capture-article",
        "cognia-capture-link",
        "cognia-capture-image",
        "cognia-inspect-element",
        "cognia-quick",
        "cognia-quick-summarize",
        "cognia-quick-explain",
        "cognia-quick-translate",
      ])
    )

    // Repeated install clears and recreates cleanly with zero duplicate ids.
    await expect(
      registerContextMenus(
        contextMenus,
        () => runtime.lastError,
        (key) => key
      )
    ).resolves.toBe(true)
    expect(items.size).toBe(10)

    // Stops cleanly when runtime.lastError is set during removeAll.
    runtime.lastError = { message: "contextMenus unavailable" }
    await expect(
      registerContextMenus(
        contextMenus,
        () => runtime.lastError,
        (key) => key
      )
    ).resolves.toBe(false)
    expect(items.size).toBe(0)

    // Reports false when a `create` callback observes runtime.lastError.
    runtime.lastError = undefined
    const failingCreate: ContextMenusLike = {
      removeAll(callback) {
        items.clear()
        callback()
      },
      create(props, callback) {
        if (props.id === "cognia-capture-page") runtime.lastError = { message: "duplicate id" }
        callback?.()
        runtime.lastError = undefined
      },
    }
    await expect(
      registerContextMenus(
        failingCreate,
        () => runtime.lastError,
        (key) => key
      )
    ).resolves.toBe(false)
  })
})
