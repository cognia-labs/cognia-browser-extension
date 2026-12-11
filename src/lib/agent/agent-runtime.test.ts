import {
  createAgentRuntime,
  isAgentControlMessage,
  isAgentOpenTabMessage,
  type HostCancelOutcome,
} from "./agent-runtime"
import type { AgentBrowser, AgentTab } from "./executor"
import { mainEvaluate, pageActingBar } from "./page-functions"
import { AGENT_SESSIONS_KEY } from "./sessions"
import { PENDING_SITE_QUESTIONS_KEY, SITE_DECISIONS_KEY } from "./site-permissions"
import { memoryStorageArea } from "./storage-area"
import { createNetworkRules } from "../network-rules/controller"
import { fakeNetworkRulesBrowser } from "../network-rules/fake-browser"

function harness() {
  let clock = 1_000
  const tabs = new Map<number, AgentTab>()
  let nextTab = 20
  const bars: { tabId: number; state: unknown }[] = []
  const cancelled: string[] = []
  let cancelOutcome: HostCancelOutcome | Error = "cancelled"
  const grouped: number[][] = []
  const browser = {
    getTab: async (id: number) => tabs.get(id) ?? null,
    createTab: async ({
      url,
      windowId,
      active,
    }: {
      url: string
      windowId?: number
      active: boolean
    }) => {
      const tab: AgentTab = {
        id: ++nextTab,
        windowId: windowId ?? 1,
        url,
        title: "",
        status: "complete",
        active,
        groupId: -1,
      }
      tabs.set(tab.id, tab)
      return tab
    },
    group: async (ids: number[], groupId: number | null) => {
      grouped.push(ids)
      return groupId ?? 4
    },
    styleGroup: async () => undefined,
    updateTab: jest.fn(async () => undefined),
    run: async (tabId: number, _world: string, func: unknown, args: unknown[]) => {
      if (func === pageActingBar) bars.push({ tabId, state: args[0] })
      return true
    },
    message: (key: string) => key,
  } as unknown as AgentBrowser
  const local = memoryStorageArea()
  const session = memoryStorageArea()
  const rulesBrowser = fakeNetworkRulesBrowser()
  let nextRule = 0
  const networkRules = createNetworkRules({
    local,
    session,
    newId: () => `rule-${++nextRule}`,
    browser: rulesBrowser.browser,
    sessions: () => runtime.sessions.all(),
  })
  const runtime = createAgentRuntime({
    networkRules,
    browser,
    local,
    session,
    now: () => clock,
    sleep: async () => undefined,
    newId: () => "q1",
    onQuestion: () => undefined,
    cancelConversation: async (id) => {
      cancelled.push(id)
      if (cancelOutcome instanceof Error) throw cancelOutcome
      return cancelOutcome
    },
  })
  const seed = async (tabIds: number[]) =>
    runtime.sessions.updateSession("s1", 1_000, (s) => ({
      ...s,
      tabIds,
      ownedTabIds: [],
      activeTabId: tabIds[0] ?? null,
      windowId: 1,
      groupId: 4,
    }))
  return {
    runtime,
    browser,
    bars,
    cancelled,
    grouped,
    tabs,
    local,
    session,
    seed,
    networkRules,
    rulesBrowser: rulesBrowser.state,
    advance: (ms: number) => {
      clock += ms
    },
    hostAnswers: (outcome: HostCancelOutcome | Error) => {
      cancelOutcome = outcome
    },
  }
}

describe("message guards", () => {
  it("accept only well-formed messages", () => {
    expect(
      isAgentControlMessage({
        kind: "cognia-agent-control",
        session: "s",
        action: "stop",
      })
    ).toBe(true)
    expect(
      isAgentControlMessage({
        kind: "cognia-agent-control",
        session: "s",
        action: "delete",
      })
    ).toBe(false)
    expect(isAgentControlMessage(null)).toBe(false)
    expect(
      isAgentOpenTabMessage({
        kind: "cognia-agent-open-tab",
        url: "https://a",
      })
    ).toBe(true)
    expect(isAgentOpenTabMessage({ kind: "cognia-agent-open-tab" })).toBe(false)
  })
})

describe("createAgentRuntime", () => {
  it.each(["stop", "takeover"] as const)(
    "applies %s immediately while an older Resume is painting",
    async (action) => {
      const h = harness()
      await h.seed([5])
      await h.runtime.control(
        { kind: "cognia-agent-control", session: "s1", action: "takeover" },
        5
      )
      let release!: () => void
      let entered!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      const waiting = new Promise<void>((resolve) => {
        entered = resolve
      })
      jest.spyOn(h.browser, "run").mockImplementationOnce(async () => {
        entered()
        await held
        return true as never
      })
      const resume = h.runtime.control(
        { kind: "cognia-agent-control", session: "s1", action: "resume" },
        5
      )
      await waiting
      const pause = h.runtime.control({ kind: "cognia-agent-control", session: "s1", action }, 5)
      await new Promise((resolve) => setTimeout(resolve, 0))
      const result = await h.runtime
        .execute("create_page", { session: "s1" }, 5_000)
        .catch((error: unknown) => error)
      release()
      await Promise.all([resume, pause])
      expect(result).toMatchObject({ code: "browser_user_takeover" })
      expect(h.tabs.size).toBe(0)
    }
  )
  it("refuses a new native call when an asynchronous state read exhausts the deadline", async () => {
    const h = harness()
    const get = h.session.get.bind(h.session)
    jest.spyOn(h.session, "get").mockImplementationOnce(async (key) => {
      h.advance(2_000)
      return get(key)
    })
    await expect(h.runtime.execute("create_page", { session: "s1" }, 1_000)).rejects.toMatchObject({
      code: "browser_operation_timeout",
    })
    expect(h.tabs.size).toBe(0)
  })
  it("does not let an in-flight release delete a newer pause", async () => {
    const h = harness()
    await h.seed([5])
    await h.runtime.sessions.updateSession("s1", 1_000, (s) => ({
      ...s,
      ownedTabIds: [5],
    }))
    let release!: () => void
    let entered!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const waiting = new Promise<void>((resolve) => {
      entered = resolve
    })
    jest.spyOn(h.browser, "run").mockImplementationOnce(async () => {
      entered()
      await held
      return true as never
    })
    const result = h.runtime
      .execute("release", { session: "s1" }, 5_000)
      .catch((error: unknown) => error)
    await waiting
    await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "takeover" }, 5)
    release()
    expect(await result).toMatchObject({ code: "browser_user_takeover" })
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      takeover: true,
    })
  })

  it("finishes old Stop cleanup before applying Resume and accepting fresh questions", async () => {
    const h = harness()
    await h.seed([5])
    let release!: () => void
    let entered!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const waiting = new Promise<void>((resolve) => {
      entered = resolve
    })
    jest.spyOn(h.browser, "run").mockImplementationOnce(async () => {
      entered()
      await held
      return true as never
    })
    const stop = h.runtime.control(
      { kind: "cognia-agent-control", session: "s1", action: "stop" },
      5
    )
    await waiting
    const resume = h.runtime.control(
      { kind: "cognia-agent-control", session: "s1", action: "resume" },
      5
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      takeover: true,
    })
    release()
    await Promise.all([stop, resume])
    const pending = h.runtime.permissions.ensureAllowed("s1", "https://new.test", "navigate", 5_000)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(await h.runtime.permissions.questions()).toHaveLength(1)
    await h.runtime.permissions.answer("q1", "once")
    await expect(pending).resolves.toBeUndefined()
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      takeover: false,
    })
  })
  it("honours a control only from a tab the conversation holds", async () => {
    const h = harness()
    await h.seed([5])
    const message = {
      kind: "cognia-agent-control" as const,
      session: "s1",
      action: "takeover" as const,
    }
    await expect(h.runtime.control(message, 6)).resolves.toBe(false)
    await expect(h.runtime.control(message, undefined)).resolves.toBe(false)
    await expect(h.runtime.control({ ...message, session: "other" }, 5)).resolves.toBe(false)
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      takeover: false,
    })
  })

  it("takes over and resumes, repainting the bar and dropping open questions", async () => {
    const h = harness()
    await h.seed([5, 6])
    await h.session.set(PENDING_SITE_QUESTIONS_KEY, [
      {
        id: "q",
        session: "s1",
        origin: "https://a.test",
        operation: "act",
        askedAt: 1,
      },
    ])
    await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "takeover" }, 6)
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      takeover: true,
    })
    expect(await h.session.get(PENDING_SITE_QUESTIONS_KEY)).toEqual([])
    expect(
      h.bars.map((bar) => [bar.tabId, (bar.state as { takenOver: boolean }).takenOver])
    ).toEqual([
      [5, true],
      [6, true],
    ])
    await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "resume" }, 5)
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      takeover: false,
    })
    expect((h.bars.at(-1)?.state as { takenOver: boolean }).takenOver).toBe(false)
  })

  it.each(["takeover", "stop"] as const)(
    "%s leaves the person's pages without the conversation's request rules",
    async (action) => {
      const h = harness()
      await h.seed([5])
      h.tabs.set(5, {
        id: 5,
        windowId: 1,
        url: "https://a.test/",
        title: "",
        status: "complete",
        active: true,
        groupId: 4,
      })
      await h.networkRules.setAgentRules(
        "s1",
        [
          { match: "/a", action: "respond", status: 503 },
          { match: "/b", action: "fail" },
        ],
        [{ id: 5, url: "https://a.test/" }]
      )
      expect(h.rulesBrowser.session).toHaveLength(1)
      await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action }, 5)
      expect(await h.networkRules.agentSets()).toEqual({})
      expect(h.rulesBrowser.session).toEqual([])
      expect(h.rulesBrowser.pages.get(5)).toEqual([])
    }
  )

  it("stops the task and keeps a paused bar so only the person can resume", async () => {
    const h = harness()
    await h.seed([5])
    await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "stop" }, 5)
    expect(h.bars).toEqual([{ tabId: 5, state: expect.objectContaining({ takenOver: true }) }])
    expect(h.cancelled).toEqual(["s1"])
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      tabIds: [5],
      takeover: true,
    })
  })

  it.each(["cancelled", "none"] as const)(
    "says nothing more when the Host answers Stop with %s",
    async (outcome) => {
      const h = harness()
      h.hostAnswers(outcome)
      await h.seed([5])
      await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "stop" }, 5)
      expect(h.bars).toHaveLength(1)
      expect(h.bars[0]!.state).not.toHaveProperty("notice")
    }
  )

  it.each([["failed" as const], [new Error("offline")]])(
    "still pauses, and says Cognia did not confirm, when Stop gets %s from the Host",
    async (outcome) => {
      const h = harness()
      h.hostAnswers(outcome)
      await h.seed([5, 6])
      await expect(
        h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "stop" }, 5)
      ).resolves.toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(await h.runtime.sessions.get("s1")).toMatchObject({ takeover: true })
      expect(h.bars.slice(-2)).toEqual([
        {
          tabId: 5,
          state: expect.objectContaining({
            takenOver: true,
            notice: "agentBarStopUnconfirmed",
          }),
        },
        {
          tabId: 6,
          state: expect.objectContaining({
            takenOver: true,
            notice: "agentBarStopUnconfirmed",
          }),
        },
      ])
      // Resume repaints the bar as it is, without the old notice.
      await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "resume" }, 5)
      expect(h.bars.at(-1)!.state).not.toHaveProperty("notice")
    }
  )

  it("keeps Cognia's answer to Stop on the session until the person resumes", async () => {
    const h = harness()
    h.hostAnswers("failed")
    await h.seed([5])
    await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "stop" }, 5)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect((await h.runtime.sessions.get("s1"))?.hostStop).toEqual({
      outcome: "failed",
      at: expect.any(Number),
    })
    await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "resume" }, 5)
    expect(await h.runtime.sessions.get("s1")).not.toHaveProperty("hostStop")
  })

  it("asks Cognia again from the panel, for a paused conversation only", async () => {
    const h = harness()
    await h.seed([5])
    // Running: a retry would stop the Host behind the person's back.
    expect(await h.runtime.retryHostStop("s1")).toBeNull()
    expect(h.cancelled).toEqual([])
    expect(await h.runtime.retryHostStop("gone")).toBeNull()

    h.hostAnswers("failed")
    await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "stop" }, 5)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.bars.at(-1)!.state).toMatchObject({ notice: "agentBarStopUnconfirmed" })

    // Confirmed this time: the session says so and the bar loses its notice.
    h.hostAnswers("cancelled")
    expect(await h.runtime.retryHostStop("s1")).toBe("cancelled")
    expect(h.cancelled).toEqual(["s1", "s1"])
    expect((await h.runtime.sessions.get("s1"))?.hostStop?.outcome).toBe("cancelled")
    expect(h.bars.at(-1)!.state).toMatchObject({ takenOver: true })
    expect(h.bars.at(-1)!.state).not.toHaveProperty("notice")
  })

  it.each(["stop", "takeover"] as const)(
    "cancels an operation already waiting for site permission on %s",
    async (action) => {
      const h = harness()
      await h.seed([5])
      h.tabs.set(5, {
        id: 5,
        windowId: 1,
        url: "https://a.test",
        title: "",
        status: "complete",
        active: true,
        groupId: 4,
      })
      const run = jest.spyOn(h.browser, "run")
      const pending = h.runtime
        .execute("evaluate", { session: "s1", expression: "effect()" }, 5_000)
        .catch((error: unknown) => error)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(await h.runtime.permissions.questions()).toHaveLength(1)
      await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action }, 5)
      expect(await pending).toMatchObject({
        code: action === "stop" ? "browser_operation_cancelled" : "browser_user_takeover",
      })
      await h.runtime.permissions.answer("q1", "once")
      expect(run.mock.calls.some(([, , func]) => func === mainEvaluate)).toBe(false)
      expect(await h.runtime.permissions.questions()).toEqual([])
    }
  )

  it.each(["stop", "takeover"] as const)(
    "refuses new operations during %s cleanup and until an explicit resume",
    async (action) => {
      const h = harness()
      await h.seed([5])
      h.tabs.set(5, {
        id: 5,
        windowId: 1,
        url: "https://a.test",
        title: "",
        status: "complete",
        active: true,
        groupId: 4,
      })
      await h.runtime.permissions.setDecision("https://a.test", "always")
      let release!: () => void
      let entered!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      const waiting = new Promise<void>((resolve) => {
        entered = resolve
      })
      const original = h.session.set.bind(h.session)
      jest.spyOn(h.session, "set").mockImplementationOnce(async (key, value) => {
        expect(key).toBe(AGENT_SESSIONS_KEY)
        entered()
        await held
        await original(key, value)
      })
      const control = h.runtime.control({ kind: "cognia-agent-control", session: "s1", action }, 5)
      await waiting
      await expect(
        h.runtime.execute("navigate", { session: "s1", url: "https://a.test/next" }, 5_000)
      ).rejects.toMatchObject({ code: "browser_user_takeover" })
      expect(h.browser.updateTab).not.toHaveBeenCalled()
      release()
      await control
      await expect(
        h.runtime.execute("navigate", { session: "s1", url: "https://a.test/next" }, 5_000)
      ).rejects.toMatchObject({ code: "browser_user_takeover" })
      await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "resume" }, 5)
      await expect(
        h.runtime.execute("navigate", { session: "s1", url: "https://a.test/next" }, 5_000)
      ).resolves.toMatchObject({ ok: true })
      expect(h.browser.updateTab).toHaveBeenCalledTimes(1)
    }
  )

  it("opens a page's new-tab link in the background, inside the conversation", async () => {
    const h = harness()
    await h.seed([5])
    await expect(
      h.runtime.openTab({ kind: "cognia-agent-open-tab", url: "https://b.test/x" }, 5)
    ).resolves.toBe(true)
    const opened = [...h.tabs.values()][0]!
    expect(opened).toMatchObject({ url: "https://b.test/x", active: false })
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      tabIds: [5, opened.id],
      ownedTabIds: [opened.id],
      activeTabId: 5,
    })
    expect(h.grouped).toEqual([[opened.id]])
  })

  it("ignores new-tab links from tabs no conversation holds, and non-web addresses", async () => {
    const h = harness()
    await h.seed([5])
    await expect(
      h.runtime.openTab({ kind: "cognia-agent-open-tab", url: "https://b.test" }, 9)
    ).resolves.toBe(false)
    await expect(
      h.runtime.openTab({ kind: "cognia-agent-open-tab", url: "javascript:alert(1)" }, 5)
    ).resolves.toBe(false)
    await expect(
      h.runtime.openTab({ kind: "cognia-agent-open-tab", url: "not a url" }, 5)
    ).resolves.toBe(false)
    expect(h.tabs.size).toBe(0)
  })

  it("forgets a closed tab and reports whether any conversation holds tabs", async () => {
    const h = harness()
    expect(await h.runtime.hasSessions()).toBe(false)
    await h.seed([5, 6])
    await h.runtime.tabRemoved(5)
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      tabIds: [6],
      activeTabId: 6,
    })
    expect(await h.runtime.hasSessions()).toBe(true)
  })

  it("grants once per conversation through the session store", async () => {
    const h = harness()
    await h.seed([5])
    h.tabs.set(5, {
      id: 5,
      windowId: 1,
      url: "https://a.test/",
      title: "",
      status: "complete",
      active: true,
      groupId: 4,
    })
    await h.local.set(SITE_DECISIONS_KEY, {})
    const pending = h.runtime.permissions.ensureAllowed(
      "s1",
      "https://a.test/",
      "act",
      1_000 + 60_000
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    await h.runtime.permissions.answer("q1", "once")
    await expect(pending).resolves.toBeUndefined()
    expect(await h.runtime.sessions.get("s1")).toMatchObject({
      onceOrigins: ["https://a.test"],
    })
  })

  it("allows explicit panel Resume after single-tab takeover and even with 0 tabs (F01)", async () => {
    const h = harness()
    await h.seed([5])
    h.tabs.set(5, {
      id: 5,
      windowId: 1,
      url: "https://a.test/",
      title: "",
      status: "complete",
      active: true,
      groupId: 4,
    })
    await h.runtime.permissions.setDecision("https://a.test", "always")
    await h.runtime.control({ kind: "cognia-agent-control", session: "s1", action: "takeover" }, 5)
    await h.runtime.tabRemoved(5)
    expect(await h.runtime.sessions.get("s1")).toMatchObject({ tabIds: [], takeover: true })
    await expect(
      h.runtime.control(
        { kind: "cognia-agent-control", session: "s1", action: "resume" },
        undefined,
        { fromPanel: true }
      )
    ).resolves.toBe(true)
    expect(await h.runtime.sessions.get("s1")).toMatchObject({ tabIds: [], takeover: false })
    await expect(
      h.runtime.control(
        { kind: "cognia-agent-control", session: "s1", action: "resume" },
        undefined,
        { fromPanel: true }
      )
    ).resolves.toBe(false)
  })

  it("releases pausing latch if tab ownership disappears before stop commits (F01)", async () => {
    const h = harness()
    await h.seed([5])
    await h.runtime.permissions.setDecision("https://a.test", "always")
    // Queue a slow first control so the second `stop` pre-registers `pausing`,
    // then remove tab 5 before the second `stop` executes.
    let releaseFirst!: () => void
    jest.spyOn(h.browser, "run").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = () => resolve(true as never)
        })
    )
    const first = h.runtime.control(
      { kind: "cognia-agent-control", session: "s1", action: "takeover" },
      5
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    const resume = h.runtime.control(
      { kind: "cognia-agent-control", session: "s1", action: "resume" },
      undefined,
      { fromPanel: true }
    )
    // Queue a tab-scoped `stop` from tab 5, then remove tab 5 before `stop` executes.
    const stop = h.runtime.control(
      { kind: "cognia-agent-control", session: "s1", action: "stop" },
      5
    )
    await h.runtime.tabRemoved(5)
    releaseFirst()
    await first
    await expect(resume).resolves.toBe(true)
    await expect(stop).resolves.toBe(false)
    // `pausing` must NOT be permanently stuck!
    await expect(h.runtime.execute("create_page", { session: "s1" }, 5_000)).resolves.toBeDefined()
  })

  it("prevents an older Stop cancel attempt from overwriting a newer retryHostStop outcome (F03)", async () => {
    const h = harness()
    await h.seed([5])
    let finishFirst!: (outcome: HostCancelOutcome) => void
    let call = 0
    const runtime = createAgentRuntime({
      networkRules: h.networkRules,
      browser: h.browser,
      local: h.local,
      session: h.session,
      now: () => 2_000,
      sleep: async () => undefined,
      newId: () => "q1",
      onQuestion: () => undefined,
      cancelConversation: async () => {
        call += 1
        if (call === 1) {
          return new Promise<HostCancelOutcome>((resolve) => {
            finishFirst = resolve
          })
        }
        return "cancelled"
      },
    })
    await runtime.sessions.updateSession("s1", 1_000, (s) => ({ ...s, tabIds: [5] }))
    await runtime.control({ kind: "cognia-agent-control", session: "s1", action: "stop" }, 5)
    // Newer retryHostStop confirms "cancelled" first.
    await expect(runtime.retryHostStop("s1")).resolves.toBe("cancelled")
    expect((await runtime.sessions.get("s1"))?.hostStop?.outcome).toBe("cancelled")
    // Older hung Stop now fails late — must NOT overwrite "cancelled" with "failed".
    finishFirst("failed")
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect((await runtime.sessions.get("s1"))?.hostStop?.outcome).toBe("cancelled")
  })
})
