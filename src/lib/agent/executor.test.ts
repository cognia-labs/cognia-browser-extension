import {
  GROUP_TITLE,
  OVERLAY_FILE,
  PAGE_HOOKS_FILE,
  createAgentExecutor,
  type AgentBrowser,
  type AgentTab,
  type CookieRecord,
  type DownloadRecord,
} from "./executor"
import {
  mainEvaluate,
  mainHooksCall,
  mainSetDialogPolicy,
  pageAct,
  pageOverlayAbi,
  pageActingBar,
  pageElementRect,
  pageHas,
  pageScrollMetrics,
  pageScrollTo,
  pageSnapshot,
  pageStorage,
} from "./page-functions"
import { SessionStore } from "./sessions"
import { SITE_DECISIONS_KEY, SitePermissions } from "./site-permissions"
import { memoryStorageArea } from "./storage-area"
import { createNetworkRules } from "../network-rules/controller"
import { fakeNetworkRulesBrowser } from "../network-rules/fake-browser"
import { createRecordings } from "../recordings/controller"

type Handler = (tabId: number, args: unknown[]) => unknown

function harness(
  options: {
    decisions?: Record<string, "always" | "never">
    permissions?: string[]
    signal?: AbortSignal
    networkRules?: boolean
    recordings?: boolean
  } = {}
) {
  let clock = 10_000
  let nextTab = 100
  const tabs = new Map<number, AgentTab>()
  const injected: [number, string, string][] = []
  const removed: number[] = []
  const ungrouped: number[][] = []
  const styled: [number, string][] = []
  const captures: number[] = []
  const handlers = new Map<unknown, Handler>()
  handlers.set(pageOverlayAbi, () => 1)
  const ran: {
    func: unknown
    tabId: number
    world: string
    args: unknown[]
  }[] = []
  const downloads: DownloadRecord[] = []
  const cookies: CookieRecord[] = []
  const removedCookies: string[] = []
  let failInject = false

  const addTab = (tab: Partial<AgentTab> & { url: string }): AgentTab => {
    const full: AgentTab = {
      id: tab.id ?? ++nextTab,
      windowId: tab.windowId ?? 1,
      url: tab.url,
      title: tab.title ?? `title of ${tab.url}`,
      status: tab.status ?? "complete",
      active: tab.active ?? false,
      groupId: tab.groupId ?? -1,
    }
    tabs.set(full.id, full)
    return full
  }

  const browser: AgentBrowser = {
    getTab: async (id) => (tabs.has(id) ? { ...tabs.get(id)! } : null),
    createTab: async ({ url, windowId, active }) =>
      addTab({ url, windowId: windowId ?? 1, active }),
    updateTab: async (id, input) => {
      const tab = tabs.get(id)
      if (!tab) return null
      if (input.url) tab.url = input.url
      if (input.active !== undefined) tab.active = input.active
      return { ...tab }
    },
    removeTab: async (id) => {
      removed.push(id)
      tabs.delete(id)
    },
    goBack: async () => undefined,
    goForward: async () => undefined,
    reload: async () => undefined,
    group: async (ids, groupId) => {
      const id = groupId ?? 7
      for (const tabId of ids) {
        const tab = tabs.get(tabId)
        if (tab) tab.groupId = id
      }
      return id
    },
    styleGroup: async (groupId, title) => {
      styled.push([groupId, title])
    },
    ungroup: async (ids) => {
      ungrouped.push(ids)
    },
    injectFile: async (tabId, file, world) => {
      if (failInject) throw new Error("Cannot access contents of the page")
      injected.push([tabId, file, world])
    },
    run: async (tabId, world, func, args) => {
      ran.push({ func, tabId, world, args })
      const handler = handlers.get(func)
      return (handler ? handler(tabId, args) : undefined) as never
    },
    captureVisible: async () => {
      captures.push(clock)
      return "data:image/png;base64,SHOT"
    },
    setZoom: async () => undefined,
    getZoom: async () => 1.5,
    hasPermission: async (request) =>
      (request.permissions ?? []).every((permission) =>
        (options.permissions ?? []).includes(permission)
      ),
    searchDownloads: async (startedAfter) =>
      downloads.filter((item) => item.startTime >= startedAfter),
    cancelDownload: async (id) => {
      const item = downloads.find((entry) => entry.id === id)
      if (item) {
        item.state = "interrupted"
        item.error = "USER_CANCELED"
      }
    },
    deleteDownload: async () => undefined,
    getCookies: async (domain) => cookies.filter((cookie) => cookie.domain.endsWith(domain)),
    removeCookie: async (cookie) => {
      removedCookies.push(cookie.name)
    },
    image: {
      size: async () => ({ width: 800, height: 600 }),
      crop: async (_url, rect) => `crop:${rect.x},${rect.y},${rect.width},${rect.height}`,
      stitch: async (urls, width, heights) => `stitch:${urls.length}:${width}:${heights.join("+")}`,
    },
    message: (key) => `msg:${key}`,
  }

  const sessionArea = memoryStorageArea()
  const localArea = memoryStorageArea()
  void localArea.set(SITE_DECISIONS_KEY, options.decisions ?? {})
  const sessions = new SessionStore(sessionArea)
  const permissions = new SitePermissions({
    local: localArea,
    session: memoryStorageArea(),
    now: () => clock,
    newId: () => "q1",
    onQuestion: () => undefined,
    hasOnce: async (session, origin) =>
      ((await sessions.get(session))?.onceOrigins ?? []).includes(origin),
    grantOnce: async () => undefined,
  })
  const rulesBrowser = fakeNetworkRulesBrowser()
  let nextRule = 0
  const networkRules = createNetworkRules({
    local: localArea,
    session: memoryStorageArea(),
    newId: () => `rule-${++nextRule}`,
    browser: rulesBrowser.browser,
    sessions: () => sessions.all(),
  })
  const injectedRecorders: number[] = []
  let nextRecording = 0
  const recordings = createRecordings({
    local: localArea,
    session: memoryStorageArea(),
    newId: () => `rec-${++nextRecording}`,
    now: () => clock,
    browser: {
      tabInfo: async (tabId) => {
        const tab = tabs.get(tabId)
        return tab ? { url: tab.url, title: tab.title } : null
      },
      injectRecorder: async (tabId) => {
        injectedRecorders.push(tabId)
      },
      removeRecorder: async () => undefined,
      hasOrigin: async () => true,
      setRecorderScripts: async () => undefined,
    },
  })
  const executor = createAgentExecutor({
    browser,
    sessions,
    permissions,
    ...(options.networkRules ? { networkRules } : {}),
    ...(options.recordings ? { recordings } : {}),
    signal: options.signal,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
  })
  const run = (op: string, args: Record<string, unknown> = {}, deadlineMs = 30_000) =>
    executor.execute(op as never, { session: "s1", ...args }, deadlineMs)

  return {
    run,
    executor,
    tabs,
    addTab,
    injected,
    removed,
    ungrouped,
    styled,
    captures,
    handlers,
    ran,
    downloads,
    cookies,
    removedCookies,
    sessions,
    networkRules,
    rulesBrowser: rulesBrowser.state,
    recordings,
    injectedRecorders,
    failInject: () => {
      failInject = true
    },
    advance: (ms: number) => {
      clock += ms
    },
  }
}

const ALWAYS = { "https://example.com": "always" as const }

describe("createAgentExecutor", () => {
  it.each([null, 2])("refuses overlay ABI %s before executing a page action", async (abi) => {
    const h = harness({ decisions: ALWAYS })
    h.addTab({ id: 5, url: "https://example.com" })
    h.handlers.set(pageOverlayAbi, () => abi)
    await expect(h.run("act", { startTabId: 5, ref: "e1", action: "click" })).rejects.toMatchObject(
      { code: "browser_overlay_incompatible" }
    )
    expect(h.ran.some((entry) => entry.func === pageAct)).toBe(false)
    expect(h.injected.some(([, file]) => file === PAGE_HOOKS_FILE)).toBe(false)
  })

  it("does not continue from an async overlay check after revocation", async () => {
    const controller = new AbortController()
    const h = harness({ decisions: ALWAYS, signal: controller.signal })
    h.addTab({ id: 5, url: "https://example.com" })
    let release!: (abi: number) => void
    const held = new Promise<number>((resolve) => {
      release = resolve
    })
    h.handlers.set(pageOverlayAbi, () => held)
    const pending = h
      .run("act", { startTabId: 5, ref: "e1", action: "click" })
      .catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort()
    release(1)
    expect(await pending).toMatchObject({ name: "AbortError" })
    expect(h.ran.some((entry) => entry.func === pageAct)).toBe(false)
    expect(h.injected.some(([, file]) => file === PAGE_HOOKS_FILE)).toBe(false)
  })

  it("opens the first page in a new, shown tab inside the Cognia group, and prepares it", async () => {
    const h = harness({ decisions: ALWAYS })
    await expect(h.run("navigate", { url: "https://example.com/a" })).resolves.toEqual({
      ok: true,
      error: null,
    })
    const [tab] = [...h.tabs.values()]
    expect(tab).toMatchObject({
      url: "https://example.com/a",
      active: true,
      groupId: 7,
    })
    expect(h.styled).toEqual([[7, GROUP_TITLE]])
    expect(h.injected).toEqual([
      [tab!.id, OVERLAY_FILE, "ISOLATED"],
      [tab!.id, PAGE_HOOKS_FILE, "MAIN"],
    ])
    const bar = h.ran.find((call) => call.func === pageActingBar)
    expect(bar?.args[0]).toMatchObject({ session: "s1", takenOver: false })
    expect((bar?.args[0] as { labels: { stop: string } }).labels.stop).toBe("msg:agentBarStop")
    const stored = await h.sessions.get("s1")
    expect(stored).toMatchObject({
      tabIds: [tab!.id],
      ownedTabIds: [tab!.id],
      activeTabId: tab!.id,
    })
  })

  it("claims the tab the conversation started on without owning it", async () => {
    const h = harness({ decisions: ALWAYS })
    const start = h.addTab({
      id: 5,
      url: "https://example.com/start",
      active: true,
    })
    h.handlers.set(pageSnapshot, () => ({ ok: true, snapshot: { tree: "x" } }))
    await expect(h.run("snapshot", { startTabId: start.id })).resolves.toEqual({
      tree: "x",
    })
    expect(await h.sessions.get("s1")).toMatchObject({
      tabIds: [5],
      ownedTabIds: [],
      activeTabId: 5,
    })
    // finalize closes only what it opened, and lets the claimed tab go.
    await expect(h.run("finalize_tabs")).resolves.toEqual({ closed: 0 })
    expect(h.removed).toEqual([])
    expect(h.ungrouped).toEqual([[5]])
    expect(await h.sessions.get("s1")).toBeNull()
  })

  it("does not claim a start tab that is not a web page", async () => {
    const h = harness({ decisions: ALWAYS })
    h.addTab({ id: 5, url: "chrome://settings" })
    await expect(h.run("get_page", { startTabId: 5 })).rejects.toMatchObject({
      code: "browser_page_not_found",
    })
  })

  it("refuses a site the person blocked, before touching the tab", async () => {
    const h = harness({ decisions: { "https://blocked.test": "never" } })
    await expect(h.run("navigate", { url: "https://blocked.test/" })).rejects.toMatchObject({
      code: "browser_site_blocked",
    })
    expect(h.tabs.size).toBe(0)
  })

  it("refuses non-web addresses", async () => {
    const h = harness()
    await expect(h.run("navigate", { url: "file:///etc/passwd" })).rejects.toMatchObject({
      code: "browser_page_restricted",
    })
  })

  it("waits for a decision until the deadline, then refuses", async () => {
    const h = harness()
    await expect(h.run("navigate", { url: "https://new.test/" }, 1_000)).rejects.toMatchObject({
      code: "browser_site_permission_required",
    })
  })

  it("refuses everything but reads while the person has taken over", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    await h.sessions.updateSession("s1", 0, (s) => ({ ...s, takeover: true }))
    await expect(h.run("act", { ref: "r1", action: "click" })).rejects.toMatchObject({
      code: "browser_user_takeover",
    })
    await expect(h.run("get_page")).resolves.toMatchObject({
      url: "https://example.com/",
    })
  })

  it.each(["release", "finalize_tabs"])(
    "refuses %s while paused so cleanup cannot erase the pause",
    async (operation) => {
      const h = harness({ decisions: ALWAYS })
      await h.run("navigate", { url: "https://example.com/" })
      await h.sessions.updateSession("s1", 0, (s) => ({
        ...s,
        takeover: true,
      }))
      await expect(h.run(operation)).rejects.toMatchObject({
        code: "browser_user_takeover",
      })
      expect(h.removed).toEqual([])
      expect(await h.sessions.get("s1")).toMatchObject({ takeover: true })
      await expect(h.run("navigate", { url: "https://example.com/late" })).rejects.toMatchObject({
        code: "browser_user_takeover",
      })
      await h.sessions.updateSession("s1", 0, (s) => ({
        ...s,
        takeover: false,
      }))
      await expect(h.run(operation)).resolves.toBeDefined()
      expect(await h.sessions.get("s1")).toBeNull()
    }
  )

  it("does not claim a new start tab even for reads of a paused session", async () => {
    const h = harness({ decisions: ALWAYS })
    const tab = h.addTab({ id: 5, url: "https://example.com" })
    await h.sessions.updateSession("s1", 0, (s) => ({ ...s, takeover: true }))
    await expect(h.run("list_pages", { startTabId: tab.id })).resolves.toEqual([])
    expect(h.tabs.get(5)?.groupId).toBe(-1)
    expect(await h.sessions.get("s1")).toMatchObject({
      takeover: true,
      tabIds: [],
    })
  })

  it("reports a dialog the action raised, answered without blocking", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    let dialogs = 0
    h.handlers.set(mainHooksCall, (_tab, [method]) =>
      method === "lastDialog"
        ? dialogs === 0
          ? null
          : { type: "confirm", message: "Sure?", at: 1 }
        : null
    )
    h.handlers.set(pageAct, (_tab, args) => {
      dialogs += 1
      return { ok: true, args }
    })
    const outcome = await h.run("act", {
      ref: "r1",
      action: "click",
      args: { modifiers: ["Shift"] },
    })
    expect(outcome).toMatchObject({
      ok: true,
      args: ["r1", "click", '{"modifiers":["Shift"]}'],
      dialogPending: false,
      dialog: { type: "confirm", message: "Sure?", defaultValue: "" },
    })
  })

  it("maps press_key, scroll and handle_dialog onto the page", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    h.handlers.set(pageAct, (_tab, args) => ({ args }))
    await expect(h.run("press_key", { key: "Enter" })).resolves.toEqual({
      args: ["", "key", '{"key":"Enter"}'],
    })
    // The frame's own `session` and `startTabId` are not scroll arguments.
    await expect(h.run("scroll", { reference: "r2", deltaY: 300, startTabId: 1 })).resolves.toEqual(
      {
        args: ["r2", "scroll", '{"deltaY":300}'],
      }
    )
    await h.run("handle_dialog", { accept: true, promptText: "yes" })
    expect(h.ran.find((call) => call.func === mainSetDialogPolicy)?.args).toEqual([
      { accept: true, promptText: "yes" },
    ])
  })

  it("runs evaluate in the page's own world", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    h.handlers.set(mainEvaluate, (_tab, [expression]) => ({
      ok: true,
      value: expression,
    }))
    await expect(h.run("evaluate", { expression: "1+1" })).resolves.toEqual({
      ok: true,
      value: "1+1",
    })
    expect(h.ran.find((call) => call.func === mainEvaluate)?.world).toBe("MAIN")
  })

  it("says why a page cannot be reached", async () => {
    const h = harness({ decisions: ALWAYS })
    h.addTab({ id: 9, url: "https://example.com/" })
    h.failInject()
    await expect(h.run("snapshot", { startTabId: 9 })).rejects.toMatchObject({
      code: "browser_page_unreachable",
    })
  })

  it("lists, activates and closes the conversation's pages, never closing a borrowed tab", async () => {
    const h = harness({ decisions: ALWAYS })
    h.addTab({ id: 5, url: "https://example.com/start" })
    await h.run("get_page", { startTabId: 5 })
    const created = (await h.run("create_page", {
      url: "https://example.com/two",
    })) as {
      id: string
    }
    expect(created).toMatchObject({
      url: "https://example.com/two",
      active: true,
    })
    const pages = (await h.run("list_pages")) as {
      id: string
      active: boolean
    }[]
    expect(pages.map((page) => [page.id, page.active])).toEqual([
      ["5", false],
      [created.id, true],
    ])
    await h.run("activate_page", { pageId: "5" })
    expect(await h.run("get_page")).toMatchObject({
      url: "https://example.com/start",
    })
    await h.run("close_page", { pageId: "5" })
    expect(h.removed).toEqual([])
    expect(h.ungrouped).toContainEqual([5])
    await h.run("close_page", { pageId: created.id })
    expect(h.removed).toEqual([Number(created.id)])
    await expect(h.run("activate_page", { pageId: "999" })).rejects.toMatchObject({
      code: "browser_page_not_found",
    })
  })

  it("waits for text until it appears, and reports a timeout", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    let checks = 0
    h.handlers.set(pageHas, () => ++checks >= 3)
    await expect(
      h.run("wait_for_text", { text: "Done", options: { timeoutMs: 5_000 } })
    ).resolves.toEqual({
      ok: true,
      timedOut: false,
    })
    h.handlers.set(pageHas, () => false)
    await expect(
      h.run("wait_for_text", { text: "Never", options: { timeoutMs: 1_000 } })
    ).resolves.toEqual({
      ok: false,
      timedOut: true,
    })
  })

  it("waits for network quiet across the idle window", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    const states = [
      { pending: 2, completed: 0 },
      { pending: 0, completed: 2 },
      { pending: 0, completed: 2 },
      { pending: 0, completed: 2 },
      { pending: 0, completed: 2 },
    ]
    h.handlers.set(mainHooksCall, () => states.shift() ?? { pending: 0, completed: 2 })
    await expect(
      h.run("wait_for_network_idle", {
        options: { idleMs: 500, timeoutMs: 10_000 },
      })
    ).resolves.toEqual({ ok: true, timedOut: false })
  })

  it("captures the viewport, an element and the whole page", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    await expect(h.run("screenshot")).resolves.toMatchObject({
      bytes: "SHOT",
      width: 800,
      height: 600,
    })

    h.handlers.set(pageElementRect, () => ({
      x: 10,
      y: 20,
      width: 30,
      height: 40,
      dpr: 2,
    }))
    await expect(
      h.run("screenshot", { options: { scope: "element", ref: "r1" } })
    ).resolves.toMatchObject({
      bytes: "crop:20,40,60,80",
      width: 60,
      height: 80,
    })
    h.handlers.set(pageElementRect, () => null)
    await expect(
      h.run("screenshot", { options: { scope: "element", ref: "gone" } })
    ).rejects.toMatchObject({
      code: "browser_stale_ref",
    })

    h.handlers.set(pageScrollMetrics, () => ({
      scrollHeight: 2_500,
      viewportHeight: 1_000,
      viewportWidth: 500,
      scrollY: 40,
      scrollX: 12,
      dpr: 1,
    }))
    // The last segment can only scroll to 1500: the bottom 500 rows are new.
    h.handlers.set(pageScrollTo, (_tab, [y]) => Math.min(Number(y), 1_500))
    const before = h.captures.length
    const full = (await h.run("screenshot", { options: { scope: "fullPage" } })) as Record<
      string,
      unknown
    >
    expect(full).toMatchObject({
      bytes: "stitch:3:500:1000+1000+500",
      width: 500,
      height: 2_500,
    })
    expect(full.truncated).toBeUndefined()
    const spacing = h.captures.slice(before)
    expect(spacing[1]! - spacing[0]!).toBeGreaterThanOrEqual(500)
    const scrolls = h.ran.filter((call) => call.func === pageScrollTo)
    // Segments leave the page where it is sideways…
    expect(scrolls.slice(-4, -1).map((call) => call.args)).toEqual([
      [0, null],
      [1_000, null],
      [2_000, null],
    ])
    // …and both axes go back to where the person left them.
    expect(scrolls.at(-1)?.args).toEqual([40, 12])
  })

  it("stitches a smooth-scrolling page from where each segment landed, or says it was cut", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    h.handlers.set(pageScrollMetrics, () => ({
      scrollHeight: 1_000,
      viewportHeight: 400,
      viewportWidth: 300,
      scrollY: 120,
      scrollX: 300,
      dpr: 1,
    }))
    // A page still animating answers behind each target: 0, then 0, then 400.
    const lagging = [0, 0, 400]
    h.handlers.set(pageScrollTo, () => lagging.shift() ?? 120)
    const full = (await h.run("screenshot", { options: { scope: "fullPage" } })) as Record<
      string,
      unknown
    >
    // Nothing stacked twice: the repeat at 0 adds no rows, the 400 adds 400.
    expect(full).toMatchObject({ bytes: "stitch:3:300:400+0+400", height: 800, truncated: true })
    expect(h.ran.filter((call) => call.func === pageScrollTo).at(-1)?.args).toEqual([120, 300])
  })

  it("puts the scroll back when a segment fails", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    h.handlers.set(pageScrollMetrics, () => ({
      scrollHeight: 2_000,
      viewportHeight: 1_000,
      viewportWidth: 300,
      scrollY: 70,
      scrollX: 5,
      dpr: 1,
    }))
    // The page goes away under the second segment.
    h.handlers.set(pageScrollTo, (_tab, [y]) => {
      if (y === 1_000) throw new Error("the page navigated")
      return Number(y)
    })
    await expect(h.run("screenshot", { options: { scope: "fullPage" } })).rejects.toBeTruthy()
    expect(h.ran.filter((call) => call.func === pageScrollTo).at(-1)?.args).toEqual([70, 5])
  })

  it("keeps cookie values in the browser and needs the cookies permission", async () => {
    const without = harness({ decisions: ALWAYS })
    await without.run("navigate", { url: "https://example.com/" })
    await expect(without.run("list_cookies")).rejects.toMatchObject({
      code: "browser_permission_required",
    })

    const h = harness({ decisions: ALWAYS, permissions: ["cookies"] })
    await h.run("navigate", { url: "https://example.com/" })
    h.cookies.push({
      name: "sid",
      value: "secret",
      domain: ".example.com",
      path: "/",
      secure: true,
      httpOnly: true,
      storeId: "0",
    })
    const listed = (await h.run("list_cookies")) as Record<string, unknown>[]
    expect(listed).toEqual([
      {
        name: "sid",
        domain: ".example.com",
        path: "/",
        expires: null,
        secure: true,
        httpOnly: true,
        size: 9,
      },
    ])
    expect(JSON.stringify(listed)).not.toContain("secret")
    await expect(h.run("clear_cookies")).resolves.toEqual({ removed: 1 })
    expect(h.removedCookies).toEqual(["sid"])
  })

  it("lists and cancels only this conversation's downloads", async () => {
    const h = harness({ decisions: ALWAYS, permissions: ["downloads"] })
    await h.run("navigate", { url: "https://example.com/" })
    const started = (await h.sessions.get("s1"))!.startedAt
    const base = {
      url: "https://example.com/f",
      mime: "application/pdf",
      bytesReceived: 10,
      totalBytes: 100,
      fileSize: 0,
      exists: false,
    }
    h.downloads.push({
      ...base,
      id: 1,
      filename: "/tmp/old.pdf",
      startTime: started - 1,
      state: "complete",
    })
    h.downloads.push({
      ...base,
      id: 2,
      filename: "/tmp/new.pdf",
      startTime: started + 1,
      state: "in_progress",
    })
    const listed = (await h.run("downloads")) as {
      id: string
      filename: string
      state: string
    }[]
    expect(listed.map((item) => [item.id, item.filename, item.state])).toEqual([
      ["2", "new.pdf", "in_progress"],
    ])
    await expect(h.run("cancel_download", { downloadId: "2" })).resolves.toMatchObject({
      state: "cancelled",
    })
    await expect(h.run("cancel_download", { downloadId: "1" })).rejects.toMatchObject({
      code: "browser_download_not_found",
    })
  })

  it("reads and writes page storage", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    h.handlers.set(pageStorage, (_tab, [action]) =>
      action === "get"
        ? {
            ok: true,
            origin: "https://example.com",
            entries: [{ key: "a", value: "1" }],
          }
        : { ok: true }
    )
    await expect(h.run("get_storage", { area: "session" })).resolves.toEqual({
      area: "session",
      origin: "https://example.com",
      entries: [{ key: "a", value: "1" }],
    })
    await expect(h.run("set_storage", { key: "a", value: "2" })).resolves.toEqual({
      ok: true,
      error: null,
    })
  })

  it("clamps zoom and reports what the browser applied", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    await expect(h.run("set_zoom", { zoom: 9 })).resolves.toEqual({
      ok: true,
      error: null,
      zoom: 1.5,
    })
  })

  it("sets, lists and clears the conversation's request rules, and drops them on release", async () => {
    const h = harness({ decisions: ALWAYS, networkRules: true })
    await h.run("navigate", { url: "https://example.com/" })
    const tabId = (await h.sessions.get("s1"))!.activeTabId!
    await expect(
      h.run("set_network_rules", {
        rules: [
          { match: "/api/orders", action: "respond", status: 503 },
          { match: "/track", action: "fail" },
        ],
      })
    ).resolves.toEqual({
      rules: [
        expect.objectContaining({ match: "/api/orders", coverage: "page-requests", hits: 0 }),
        expect.objectContaining({ match: "/track", coverage: "all-requests", hits: 0 }),
      ],
    })
    expect(h.rulesBrowser.pages.get(tabId)).toEqual([
      expect.objectContaining({ match: "/api/orders", status: 503 }),
    ])
    expect(h.rulesBrowser.session[0]!.condition.tabIds).toEqual([tabId])
    await expect(h.run("list_network_rules")).resolves.toMatchObject({
      rules: [{ hits: 0 }, { hits: null }],
    })
    await expect(
      h.run("set_network_rules", { rules: [{ match: "/a", action: "redirect" }] })
    ).rejects.toMatchObject({ code: "malformed", message: expect.stringContaining("rules[0]") })
    await expect(h.run("clear_network_rules")).resolves.toEqual({ rules: [] })
    expect(h.rulesBrowser.session).toEqual([])
    await h.run("set_network_rules", { rules: [{ match: "/track", action: "fail" }] })
    await h.run("release")
    expect(await h.networkRules.agentSets()).toEqual({})
    expect(h.rulesBrowser.session).toEqual([])
  })

  it("sets no request rules on a page whose site the person blocked", async () => {
    const h = harness({ decisions: { "https://blocked.test": "never" }, networkRules: true })
    h.addTab({ id: 5, url: "https://blocked.test/" })
    await expect(
      h.run("set_network_rules", { startTabId: 5, rules: [{ match: "/a", action: "fail" }] })
    ).rejects.toMatchObject({ code: "browser_site_blocked" })
    expect(await h.networkRules.agentSets()).toEqual({})
  })

  it("records in the conversation's tab, and reads only shared recordings", async () => {
    const h = harness({ decisions: ALWAYS, recordings: true })
    await h.run("navigate", { url: "https://example.com/" })
    const tabId = (await h.sessions.get("s1"))!.activeTabId!
    await expect(h.run("start_recording")).resolves.toEqual({
      recording: expect.objectContaining({ id: "rec-1", byAgent: true, stepCount: 0 }),
    })
    expect(h.injectedRecorders).toEqual([tabId])
    await h.recordings.step(tabId, { action: "navigate", url: "https://example.com/", at: 1 })
    await expect(h.run("stop_recording")).resolves.toEqual({
      recording: expect.objectContaining({ id: "rec-1", stepCount: 1 }),
    })
    await expect(h.run("stop_recording")).rejects.toMatchObject({
      code: "browser_recording_not_found",
    })
    await expect(h.run("list_recordings")).resolves.toEqual({
      recordings: [expect.objectContaining({ id: "rec-1" })],
    })
    await expect(h.run("get_recording", { id: "rec-1", format: "playwright" })).resolves.toEqual({
      recording: expect.objectContaining({
        steps: [expect.objectContaining({ action: "navigate" })],
      }),
      playwright: expect.stringContaining('await page.goto("https://example.com/")'),
    })
    await expect(h.run("get_recording", { id: "nope" })).rejects.toMatchObject({
      code: "browser_recording_not_found",
    })
  })

  it("stops the conversation's recording when it releases its tabs", async () => {
    const h = harness({ decisions: ALWAYS, recordings: true })
    await h.run("navigate", { url: "https://example.com/" })
    const tabId = (await h.sessions.get("s1"))!.activeTabId!
    await h.run("start_recording")
    await h.run("release")
    expect(await h.recordings.isRecording(tabId)).toBe(false)
  })

  it("cleans up the leaving session's agent recording and page rules on close_page of a borrowed tab while keeping user state and other tabs (F02)", async () => {
    const h = harness({ decisions: ALWAYS, networkRules: true, recordings: true })
    // User already has a saved site rule on example.com.
    await h.networkRules.command({
      op: "add-group",
      name: "Saved",
      sites: ["example.com"],
      rules: [{ match: "/saved", action: "respond", status: 202 }],
    })
    // Borrowed tab 5 (not owned by the agent) + agent-created tab.
    h.addTab({ id: 5, url: "https://example.com/" })
    await h.run("bind", { startTabId: 5 })
    const created = (await h.run("create_page", { url: "https://example.com/other" })) as {
      id: string
    }
    const ownedTabId = Number(created.id)
    // Apply agent rules across both tabs and start agent recording on borrowed tab 5.
    await h.run("activate_page", { pageId: 5 })
    await h.run("set_network_rules", {
      rules: [
        { match: "/agent-mock", action: "respond", status: 503 },
        { match: "/agent-fail", action: "fail" },
      ],
    })
    await h.run("start_recording")
    expect(await h.recordings.isRecording(5)).toBe(true)
    expect(h.rulesBrowser.pages.get(5)).toEqual([
      expect.objectContaining({ match: "/agent-mock", status: 503 }),
      expect.objectContaining({ match: "/saved", status: 202 }),
    ])
    expect(h.rulesBrowser.session[0]!.condition.tabIds).toEqual([5, ownedTabId])

    // Release borrowed tab 5 via close_page: tab stays open, agent recording stops,
    // agent page rules are removed (saved site rule stays), and ownedTabId keeps agent rules.
    await h.run("close_page", { pageId: 5 })
    expect(h.tabs.has(5)).toBe(true)
    expect(await h.recordings.isRecording(5)).toBe(false)
    expect(h.rulesBrowser.pages.get(5)).toEqual([
      expect.objectContaining({ match: "/saved", status: 202 }),
    ])
    expect(h.rulesBrowser.session[0]!.condition.tabIds).toEqual([ownedTabId])
    // A late navigation complete on the released tab also stays clean of agent rules.
    await h.networkRules.tabUpdated(5, "https://example.com/next", true)
    expect(h.rulesBrowser.pages.get(5)).toEqual([
      expect.objectContaining({ match: "/saved", status: 202 }),
    ])
    // Repeated close_page fails cleanly without leaving active state.
    await expect(h.run("close_page", { pageId: 5 })).rejects.toMatchObject({
      code: "browser_page_not_found",
    })
  })

  it("preserves a user recording on a borrowed tab when close_page releases it (F02)", async () => {
    const h = harness({ decisions: ALWAYS, recordings: true })
    h.addTab({ id: 5, url: "https://example.com/" })
    await h.recordings.start(5, { byAgent: false })
    await h.run("bind", { startTabId: 5 })
    await h.run("close_page", { pageId: 5 })
    expect(await h.recordings.isRecording(5)).toBe(true)
  })

  it("answers request rules as unknown in a build without them", async () => {
    const h = harness({ decisions: ALWAYS })
    await h.run("navigate", { url: "https://example.com/" })
    await expect(h.run("list_network_rules")).rejects.toMatchObject({
      code: "browser_operation_unknown",
    })
  })

  it("refuses a malformed frame and an operation it does not implement", async () => {
    const h = harness()
    await expect(h.executor.execute("get_page", {}, 1_000)).rejects.toMatchObject({
      code: "malformed",
    })
    await expect(h.run("__unknown__")).rejects.toMatchObject({
      code: "browser_operation_unknown",
    })
  })
})
