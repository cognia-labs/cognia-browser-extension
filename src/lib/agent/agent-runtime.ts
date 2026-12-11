/**
 * The agent, assembled for the service worker (ADR-0228 §6–7).
 *
 * One place joins the stores, the site decisions and the executor, and owns
 * what arrives from outside an operation frame: the person pressing Stop /
 * Take over / Resume on the in-page bar, a page opening a link in a new tab
 * while the agent acts in it, and the browser closing a tab.
 *
 * Messages are trusted only as far as their sender: a control for a
 * conversation is honoured only from a tab that conversation holds, so one
 * page cannot stop or resume the agent in another.
 */
import { createAgentExecutor, GROUP_TITLE, type AgentBrowser } from "./executor"
import { pageActingBar } from "./page-functions"
import { AgentOperationError, operationBudgetMs, type AgentOperation } from "./protocol"
import {
  SessionStore,
  sessionForTab,
  withTab,
  withoutTab,
  type AgentSession,
  type HostCancelOutcome,
} from "./sessions"
import { SitePermissions, type SiteQuestion } from "./site-permissions"
import type { StorageArea } from "./storage-area"
import type { NetworkRules } from "../network-rules/controller"
import type { Recordings } from "../recordings/controller"

export interface AgentRuntimeDeps {
  browser: AgentBrowser
  /** `chrome.storage.local`: standing site decisions. */
  local: StorageArea
  /** `chrome.storage.session`: conversations and pending questions. */
  session: StorageArea
  now: () => number
  sleep: (ms: number) => Promise<void>
  newId: () => string
  onQuestion: (question: SiteQuestion) => void
  /** Called when pending site questions are removed (answered, timed out, cancelled or dropped). */
  onQuestionsChange?: () => void
  /**
   * Cancel the Host task acting in this conversation (Stop on the bar), and
   * say whether the Host confirmed it. `null` means the connection changed
   * while waiting so the stale outcome should not be applied.
   */
  cancelConversation: (sessionId: string) => Promise<HostCancelOutcome | null>
  /** The request rules; a conversation's own end with it (ADR-0242). */
  networkRules?: NetworkRules
  /** The recordings; a conversation's end with it too. */
  recordings?: Recordings
}

export type { HostCancelOutcome } from "./sessions"

export type AgentControlAction = "stop" | "takeover" | "resume"

export interface AgentControlMessage {
  kind: "cognia-agent-control"
  session: string
  action: AgentControlAction
}

export interface AgentOpenTabMessage {
  kind: "cognia-agent-open-tab"
  url: string
}

export function isAgentControlMessage(value: unknown): value is AgentControlMessage {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (
    record.kind === "cognia-agent-control" &&
    typeof record.session === "string" &&
    (record.action === "stop" || record.action === "takeover" || record.action === "resume")
  )
}

export function isAgentOpenTabMessage(value: unknown): value is AgentOpenTabMessage {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return record.kind === "cognia-agent-open-tab" && typeof record.url === "string"
}

/**
 * The conversations and the site decisions over two storage areas, wired so a
 * once-grant is recorded on the conversation. The worker is the sole writer;
 * the panel sends its permission decisions back to that worker.
 */
export function createAgentStores(deps: {
  local: StorageArea
  session: StorageArea
  now: () => number
  newId: () => string
  onQuestion: (question: SiteQuestion) => void
  onQuestionsChange?: () => void
}) {
  const { now } = deps
  const sessions = new SessionStore(deps.session)
  const permissions = new SitePermissions({
    local: deps.local,
    session: deps.session,
    now,
    newId: deps.newId,
    onQuestion: deps.onQuestion,
    ...(deps.onQuestionsChange ? { onQuestionsChange: deps.onQuestionsChange } : {}),
    hasOnce: async (sessionId, origin) =>
      ((await sessions.get(sessionId))?.onceOrigins ?? []).includes(origin),
    grantOnce: async (sessionId, origin) => {
      await sessions.updateSession(sessionId, now(), (current) => ({
        ...current,
        onceOrigins: current.onceOrigins.includes(origin)
          ? current.onceOrigins
          : [...current.onceOrigins, origin],
      }))
    },
  })
  return { sessions, permissions }
}

export function createAgentRuntime(deps: AgentRuntimeDeps) {
  const { browser, now } = deps
  const { sessions, permissions } = createAgentStores(deps)
  const pending = new Map<AbortController, string>()
  // Close the gap between the control click and its asynchronous storage write.
  const pausing = new Set<string>()
  const controls = new Map<string, Promise<unknown>>()
  const pauseRequests = new Map<string, number>()
  /** Monotonic per-session attempt id so overlapping Stop / retryHostStop cannot regress `hostStop` (F03). */
  const stopAttempts = new Map<string, number>()
  const bumpStopAttempt = (sessionId: string) => {
    const next = (stopAttempts.get(sessionId) ?? 0) + 1
    stopAttempts.set(sessionId, next)
    return next
  }
  function cancelSession(sessionId: string, code: string) {
    for (const [controller, session] of pending) {
      if (session === sessionId)
        controller.abort(new AgentOperationError(code, "The person stopped browser execution"))
    }
  }

  /**
   * The bar for a session as stored: paused after a Stop that Cognia did not
   * confirm, it says so — on every repaint, not only the one after the click.
   */
  function barState(current: AgentSession) {
    const unconfirmed = current.takeover && current.hostStop?.outcome === "failed"
    return {
      session: current.id,
      takenOver: current.takeover,
      ...(unconfirmed ? { notice: browser.message("agentBarStopUnconfirmed") } : {}),
      labels: {
        acting: browser.message("agentBarActing"),
        paused: browser.message("agentBarPaused"),
        stop: browser.message("agentBarStop"),
        takeOver: browser.message("agentBarTakeOver"),
        resume: browser.message("agentBarResume"),
      },
    }
  }

  async function paintBars(current: AgentSession, visible: boolean) {
    for (const tabId of current.tabIds) {
      await browser
        .run(tabId, "ISOLATED", pageActingBar, [visible ? barState(current) : null])
        .catch(() => undefined)
    }
  }

  /**
   * Ask Cognia to stop the conversation's task, and keep its answer on the
   * session — only if the session is still on the same pause version (neither
   * resumed nor re-paused since Stop began) and the Host connection did not
   * switch underneath it. Never fails: no answer is an answer — "failed" —
   * and the browser stays paused either way.
   */
  async function stopHostTask(
    sessionId: string,
    expectedPauseVersion: number,
    expectedAttempt: number
  ): Promise<HostCancelOutcome | null> {
    const outcome = await deps
      .cancelConversation(sessionId)
      .catch((): HostCancelOutcome => "failed")
    if (outcome === null) return null
    if (stopAttempts.get(sessionId) !== expectedAttempt) return null
    const change = await sessions.update((all) => {
      if (stopAttempts.get(sessionId) !== expectedAttempt) return { sessions: all, result: null }
      const current = all[sessionId]
      if (!current || !current.takeover || (current.pauseVersion ?? 0) !== expectedPauseVersion) {
        return { sessions: all, result: null }
      }
      const updated = { ...current, hostStop: { outcome, at: now() } }
      return {
        sessions: { ...all, [sessionId]: updated },
        result: { updated, wasUnconfirmed: current.hostStop?.outcome === "failed" },
      }
    })
    // Repainted only when the bar's notice comes or goes.
    if (change && (outcome === "failed" || change.wasUnconfirmed))
      await paintBars(change.updated, true)
    return outcome
  }

  /** Stop and Take over leave the person's pages without the agent's rules or recorder. */
  async function dropRules(current: AgentSession) {
    await deps.recordings?.stopSession(current.id).catch(() => undefined)
    const rules = deps.networkRules
    if (!rules) return
    try {
      if (!(await rules.agentSets())[current.id]) return
      const tabs = []
      for (const tabId of current.tabIds) {
        const tab = await browser.getTab(tabId).catch(() => null)
        if (tab) tabs.push({ id: tab.id, url: tab.url })
      }
      await rules.clearAgent(current.id, tabs)
    } catch {
      // The pause itself must not fail on the rules; the next sync prunes them.
    }
  }

  /** Whether `tabId` belongs to the conversation the message names. */
  async function owns(
    sessionId: string,
    tabId: number | undefined,
    fromPanel = false
  ): Promise<AgentSession | null> {
    const current = await sessions.get(sessionId)
    if (!current) return null
    if (fromPanel) return current
    if (tabId === undefined) return null
    return current.tabIds.includes(tabId) ? current : null
  }

  return {
    sessions,
    permissions,

    /**
     * The panel asking again for a paused conversation's task to stop in
     * Cognia, after a Stop it did not confirm. Only a paused one: asking for
     * a running conversation would stop the Host behind the person's back.
     */
    async retryHostStop(sessionId: string): Promise<HostCancelOutcome | null> {
      const current = await sessions.get(sessionId)
      if (!current?.takeover) return null
      const attempt = bumpStopAttempt(sessionId)
      return stopHostTask(sessionId, current.pauseVersion ?? 0, attempt)
    },

    async execute(
      operation: AgentOperation,
      args: Record<string, unknown>,
      deadlineMs: number,
      signal?: AbortSignal
    ) {
      signal?.throwIfAborted()
      if (typeof args.session === "string" && pausing.has(args.session)) {
        throw new AgentOperationError(
          "browser_user_takeover",
          "The person paused browser execution"
        )
      }
      const controller = new AbortController()
      const budget = operationBudgetMs(deadlineMs)
      const expiresAt = now() + budget
      const checkActive = () => {
        if (now() >= expiresAt)
          controller.abort(
            new AgentOperationError(
              "browser_operation_timeout",
              "The browser operation deadline expired"
            )
          )
        controller.signal.throwIfAborted()
      }
      const abort = () => controller.abort(signal?.reason)
      signal?.addEventListener("abort", abort, { once: true })
      pending.set(controller, typeof args.session === "string" ? args.session : "")
      try {
        const executor = createAgentExecutor({
          browser,
          sessions,
          permissions,
          now,
          sleep: deps.sleep,
          signal: controller.signal,
          checkActive,
          ...(deps.networkRules ? { networkRules: deps.networkRules } : {}),
          ...(deps.recordings ? { recordings: deps.recordings } : {}),
        })
        const value = await executor.execute(operation, args, budget)
        checkActive()
        return value
      } finally {
        signal?.removeEventListener("abort", abort)
        pending.delete(controller)
      }
    },

    /**
     * The in-page bar's buttons (tab-scoped) or the side panel's explicit
     * controls (`fromPanel: true`). Answers whether the message was honoured.
     */
    control(
      message: AgentControlMessage,
      senderTabId: number | undefined,
      options?: { fromPanel?: boolean }
    ): Promise<boolean> {
      const fromPanel = options?.fromPanel === true
      let registeredPause = false
      const verified = owns(message.session, senderTabId, fromPanel).then((current) => {
        if (current && message.action !== "resume") {
          registeredPause = true
          pauseRequests.set(current.id, (pauseRequests.get(current.id) ?? 0) + 1)
          pausing.add(current.id)
          cancelSession(
            current.id,
            message.action === "stop" ? "browser_operation_cancelled" : "browser_user_takeover"
          )
        }
        return current
      })
      // Preserve click order through storage, bar painting and local Stop
      // cleanup. A newer Resume must not expose work to an older Stop's local
      // cleanup, while the remote Host Stop runs outside this queue so a hung
      // Host never blocks local Stop completion or an explicit Resume.
      const run = (controls.get(message.session) ?? Promise.resolve())
        .then(async () => {
          const initial = await verified
          if (!initial) return false
          const current = await owns(message.session, senderTabId, fromPanel)
          if (!current) return false
          switch (message.action) {
            case "stop": {
              const next = await sessions.update((all) => {
                const live = all[current.id]
                if (!live) return { sessions: all, result: null }
                const { hostStop: _previous, ...rest } = live
                const updated: AgentSession = {
                  ...rest,
                  takeover: true,
                  pauseVersion: (live.pauseVersion ?? 0) + 1,
                  lastActivityAt: now(),
                }
                return { sessions: { ...all, [current.id]: updated }, result: updated }
              })
              if (!next) return false
              const attempt = bumpStopAttempt(current.id)
              // Keep Resume available; delayed Host frames cannot restart a stopped turn.
              await paintBars(next, true)
              await permissions.dropQuestions(current.id)
              await dropRules(next)
              // Ask Cognia to cancel asynchronously without blocking local
              // pause completion or a subsequent Resume; late receipts check
              // `pauseVersion` and `attempt` so they never overwrite newer state.
              void stopHostTask(current.id, next.pauseVersion ?? 0, attempt)
              return true
            }
            case "takeover": {
              const next = await sessions.update((all) => {
                const live = all[current.id]
                if (!live) return { sessions: all, result: null }
                const { hostStop: _previous, ...rest } = live
                const updated: AgentSession = {
                  ...rest,
                  takeover: true,
                  pauseVersion: (live.pauseVersion ?? 0) + 1,
                  lastActivityAt: now(),
                }
                return { sessions: { ...all, [current.id]: updated }, result: updated }
              })
              if (!next) return false
              bumpStopAttempt(current.id)
              // Nothing will act until the person resumes, so nothing should be
              // waiting on their answer either; and the pages are theirs again,
              // without the requests the agent rigged.
              await permissions.dropQuestions(current.id)
              await dropRules(next)
              await paintBars(next, true)
              return true
            }
            case "resume": {
              // Handing control back restores browser permission for future
              // turns and closes what the last Stop was about; it never
              // resurrects a cancelled Host task.
              const next = await sessions.update((all) => {
                const live = all[current.id]
                if (!live || !live.takeover) return { sessions: all, result: null }
                const { hostStop: _answered, ...rest } = live
                const updated: AgentSession = {
                  ...rest,
                  takeover: false,
                  pauseVersion: (live.pauseVersion ?? 0) + 1,
                  lastActivityAt: now(),
                }
                return { sessions: { ...all, [current.id]: updated }, result: updated }
              })
              if (!next) return false
              bumpStopAttempt(current.id)
              if (!pauseRequests.has(current.id)) pausing.delete(current.id)
              await paintBars(next, true)
              return true
            }
          }
        })
        .finally(() => {
          if (!registeredPause) return
          const remaining = (pauseRequests.get(message.session) ?? 1) - 1
          if (remaining > 0) pauseRequests.set(message.session, remaining)
          else {
            pauseRequests.delete(message.session)
            // Always release the transient in-memory pause latch once this
            // control settles: a succeeded pause is enforced by `session.takeover`,
            // while a failed/aborted control must not deadlock future ops (F01).
            pausing.delete(message.session)
          }
        })
      const tail = run.catch(() => undefined)
      controls.set(message.session, tail)
      void tail.then(() => {
        if (controls.get(message.session) === tail) controls.delete(message.session)
      })
      return run
    },

    /**
     * A page the agent is acting in opened a link in a new tab. It opens — it
     * is the person's page, and the link would have opened anyway — in the
     * background, inside the conversation's group, so the agent can find it
     * with `list_pages` without it stealing the person's view.
     */
    async openTab(message: AgentOpenTabMessage, senderTabId: number | undefined): Promise<boolean> {
      if (senderTabId === undefined) return false
      const current = sessionForTab(await sessions.all(), senderTabId)
      if (!current) return false
      let url: URL
      try {
        url = new URL(message.url)
      } catch {
        return false
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") return false
      const tab = await browser.createTab({
        url: url.toString(),
        active: false,
        ...(current.windowId !== null ? { windowId: current.windowId } : {}),
      })
      const keepActive = current.activeTabId
      const next = await sessions.updateSession(current.id, now(), (s) => ({
        ...withTab(s, tab.id, { owned: true, windowId: tab.windowId }),
        // A tab the page opened is not where the agent was working.
        activeTabId: keepActive,
      }))
      try {
        const groupId = await browser.group([tab.id], next.groupId, next.windowId ?? tab.windowId)
        if (next.groupId !== groupId) {
          await browser.styleGroup(groupId, GROUP_TITLE)
          await sessions.updateSession(current.id, now(), (s) => ({
            ...s,
            groupId,
          }))
        }
      } catch {
        // Another window; the tab still belongs to the conversation.
      }
      return true
    },

    /** The browser closed a tab; forget it wherever it was held. */
    async tabRemoved(tabId: number): Promise<void> {
      await sessions.update((all) => {
        let changed = false
        const next = { ...all }
        for (const [id, current] of Object.entries(all)) {
          if (current.tabIds.includes(tabId)) {
            next[id] = withoutTab(current, tabId)
            changed = true
          }
        }
        return { sessions: changed ? next : all, result: undefined }
      })
    },

    /** Whether any conversation is holding tabs — the socket is wanted then. */
    async hasSessions(): Promise<boolean> {
      return Object.keys(await sessions.all()).length > 0
    },
  }
}

export type AgentRuntime = ReturnType<typeof createAgentRuntime>
