/**
 * The record the background worker leaves for the side panel.
 *
 * It exists because the two are not alive at the same time. A context-menu
 * click happens in the worker; the panel it opens may be starting from nothing.
 * Passing a message would need a listener that is not there yet, so the worker
 * writes a request and the panel reads it on mount.
 *
 * What crosses is a tab id and a mode — never page content. The panel does the
 * extraction itself, because `activeTab` is granted to the gesture that opened
 * it and because the user reviews the result before anything is sent.
 */

/**
 * Legacy `chrome.storage.local` key cleaned up on worker startup (U14).
 * Active capture handoffs live exclusively in memory-only `chrome.storage.session`
 * under {@link CAPTURE_HANDOFFS_KEY}.
 */
export const CAPTURE_REQUEST_KEY = "cognia.captureRequest.v1"

/** `chrome.storage.session` key holding window-scoped pending capture handoffs (U09, U14). */
export const CAPTURE_HANDOFFS_KEY = "cognia.captureHandoffs.v1"

export const CAPTURE_MENU_IDS = {
  selection: "cognia-capture-selection",
  page: "cognia-capture-page",
  article: "cognia-capture-article",
  link: "cognia-capture-link",
  image: "cognia-capture-image",
  /** Start the element picker on the page (`lib/inspect/`). */
  inspect: "cognia-inspect-element",
  /** Parent of the quick actions submenu; never a request on its own. */
  quick: "cognia-quick",
} as const

/** One-click instructions, offered in the context menu and the panel (ADR-0228 §1). */
export const QUICK_ACTIONS = ["summarize", "explain", "translate"] as const
export type QuickActionId = (typeof QUICK_ACTIONS)[number]

/** Each quick action's label key in `_locales`. */
export const QUICK_ACTION_LABEL_KEYS: Record<QuickActionId, string> = {
  summarize: "quickActionSummarize",
  explain: "quickActionExplain",
  translate: "quickActionTranslate",
}

export function quickActionMenuId(action: QuickActionId): string {
  return `${CAPTURE_MENU_IDS.quick}-${action}`
}

export function isQuickAction(value: unknown): value is QuickActionId {
  return typeof value === "string" && (QUICK_ACTIONS as readonly string[]).includes(value)
}

/** The keyboard commands besides the toolbar's own `_execute_action`. */
export const CAPTURE_COMMANDS = {
  page: "capture-page",
  selection: "capture-selection",
  article: "capture-article",
  /** Declared without a suggested key: Chrome honours four, and those are taken. */
  inspect: "inspect-element",
} as const

/**
 * `auto` means "take the selection if there is one, otherwise the metadata" —
 * the toolbar and shortcut path, where the user has not said which they want.
 * `inspect` captures the same way and then starts the element picker.
 */
export type CaptureRequestMode =
  "auto" | "selection" | "page" | "article" | "link" | "image" | "inspect"

export interface CaptureRequest {
  /** Unique id for this handoff, assigned by the worker on record. */
  requestId?: string
  /** Browser window where the gesture occurred, so only its side panel claims it. */
  windowId?: number
  tabId: number
  /** Tab URL at the moment of the gesture (memory-only; used to detect navigation). */
  pageUrl?: string
  mode: CaptureRequestMode
  requestedAt: number
  /** The link right-clicked, for `link`. http(s) only. */
  linkUrl?: string
  /** The link's own text, when the browser reported a selection over it. */
  linkText?: string
  /** The image right-clicked, for `image`. http(s) only. */
  srcUrl?: string
  /** A quick action chosen from the menu; the panel fills its instruction. */
  quickAction?: QuickActionId
  /** Text typed after the omnibox keyword, as the instruction. */
  instruction?: string
}

export interface CaptureHandoffClaimMessage {
  kind: "cognia-capture-claim"
  windowId?: number
}

export function isCaptureHandoffClaimMessage(value: unknown): value is CaptureHandoffClaimMessage {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (
    record.kind === "cognia-capture-claim" &&
    (record.windowId === undefined || typeof record.windowId === "number")
  )
}

/** Whether a menu entry should be offered for a tab at all. */
export function shouldOfferCaptureMenu(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://")
}

function webUrl(value: string | undefined): string | undefined {
  return value && shouldOfferCaptureMenu(value) ? value : undefined
}

/** What the context-menu listener receives, narrowed to what is used. */
export interface MenuClick {
  menuItemId: string | number
  linkUrl?: string
  srcUrl?: string
  selectionText?: string
}

/** Turn a clicked menu entry into a request, or `null` if it is not one of ours. */
export function captureRequestForMenu(
  click: MenuClick | string,
  tabId: number,
  requestedAt: number
): CaptureRequest | null {
  const info: MenuClick = typeof click === "string" ? { menuItemId: click } : click
  const id = String(info.menuItemId)
  if (id === CAPTURE_MENU_IDS.selection) return { tabId, mode: "selection", requestedAt }
  if (id === CAPTURE_MENU_IDS.page) return { tabId, mode: "page", requestedAt }
  if (id === CAPTURE_MENU_IDS.article) return { tabId, mode: "article", requestedAt }
  if (id === CAPTURE_MENU_IDS.inspect) return { tabId, mode: "inspect", requestedAt }
  if (id === CAPTURE_MENU_IDS.link) {
    const linkUrl = webUrl(info.linkUrl)
    if (!linkUrl) return null
    const linkText = info.selectionText?.trim()
    return {
      tabId,
      mode: "link",
      requestedAt,
      linkUrl,
      ...(linkText ? { linkText } : {}),
    }
  }
  if (id === CAPTURE_MENU_IDS.image) {
    const srcUrl = webUrl(info.srcUrl)
    return srcUrl ? { tabId, mode: "image", requestedAt, srcUrl } : null
  }
  for (const action of QUICK_ACTIONS) {
    if (id === quickActionMenuId(action)) {
      // A quick action on a selection acts on the selection; otherwise on the
      // page's main content.
      return {
        tabId,
        mode: info.selectionText?.trim() ? "selection" : "article",
        requestedAt,
        quickAction: action,
      }
    }
  }
  return null
}

/** Turn a keyboard command into a request, or `null` if it is not one of ours. */
export function captureRequestForCommand(
  command: string,
  tabId: number,
  requestedAt: number
): CaptureRequest | null {
  if (command === CAPTURE_COMMANDS.page) return { tabId, mode: "auto", requestedAt }
  if (command === CAPTURE_COMMANDS.selection) return { tabId, mode: "selection", requestedAt }
  if (command === CAPTURE_COMMANDS.article) return { tabId, mode: "article", requestedAt }
  if (command === CAPTURE_COMMANDS.inspect) return { tabId, mode: "inspect", requestedAt }
  return null
}

/** The omnibox keyword's text, as a request on the tab in front. */
export const MAX_OMNIBOX_INSTRUCTION = 2_000

export function captureRequestForOmnibox(
  text: string,
  tabId: number,
  requestedAt: number
): CaptureRequest | null {
  const instruction = text.trim().slice(0, MAX_OMNIBOX_INSTRUCTION)
  return instruction ? { tabId, mode: "auto", requestedAt, instruction } : null
}

/** Read back a stored request, dropping anything malformed or not ours. */
export function parseCaptureRequest(value: unknown): CaptureRequest | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  const modes: readonly string[] = [
    "auto",
    "selection",
    "page",
    "article",
    "link",
    "image",
    "inspect",
  ]
  if (
    typeof record.tabId !== "number" ||
    typeof record.requestedAt !== "number" ||
    typeof record.mode !== "string" ||
    !modes.includes(record.mode)
  ) {
    return null
  }
  const request: CaptureRequest = {
    tabId: record.tabId,
    mode: record.mode as CaptureRequestMode,
    requestedAt: record.requestedAt,
  }
  if (typeof record.requestId === "string" && record.requestId) {
    request.requestId = record.requestId
  }
  if (typeof record.windowId === "number" && Number.isInteger(record.windowId)) {
    request.windowId = record.windowId
  }
  const pageUrl = webUrl(typeof record.pageUrl === "string" ? record.pageUrl : undefined)
  if (pageUrl) request.pageUrl = pageUrl
  const linkUrl = webUrl(typeof record.linkUrl === "string" ? record.linkUrl : undefined)
  const srcUrl = webUrl(typeof record.srcUrl === "string" ? record.srcUrl : undefined)
  if (request.mode === "link" && !linkUrl) return null
  if (request.mode === "image" && !srcUrl) return null
  if (linkUrl) request.linkUrl = linkUrl
  if (typeof record.linkText === "string" && record.linkText) request.linkText = record.linkText
  if (srcUrl) request.srcUrl = srcUrl
  if (isQuickAction(record.quickAction)) request.quickAction = record.quickAction
  if (typeof record.instruction === "string" && record.instruction.trim()) {
    request.instruction = record.instruction.slice(0, MAX_OMNIBOX_INSTRUCTION)
  }
  return request
}

/**
 * Whether a stored request is recent enough to act on.
 *
 * A request older than this is one the browser held while the panel was shut,
 * possibly across a restart. Acting on it would capture whatever tab now has
 * that id, which is not what the user asked for and may not even be the same
 * page.
 */
export const CAPTURE_REQUEST_TTL_MS = 60_000

export function isFreshCaptureRequest(request: CaptureRequest, now: number): boolean {
  return now - request.requestedAt < CAPTURE_REQUEST_TTL_MS && now >= request.requestedAt
}

/** Parse session-stored capture handoffs, dropping malformed and expired entries. */
export function parseCaptureHandoffs(value: unknown, now: number): CaptureRequest[] {
  if (!Array.isArray(value)) return []
  return value
    .map(parseCaptureRequest)
    .filter((entry): entry is CaptureRequest => entry !== null && isFreshCaptureRequest(entry, now))
}

/**
 * Add a capture handoff while pruning expired ones. Replaces any older
 * unconsumed handoff for the same window, while leaving other windows intact.
 */
export function addCaptureHandoff(
  existing: readonly CaptureRequest[],
  next: CaptureRequest,
  now: number
): CaptureRequest[] {
  const fresh = existing.filter((entry) => isFreshCaptureRequest(entry, now))
  if (!isFreshCaptureRequest(next, now)) return fresh
  const filtered =
    next.windowId !== undefined
      ? fresh.filter((entry) => entry.windowId !== next.windowId)
      : fresh.filter((entry) => entry.windowId !== undefined)
  return [...filtered, next]
}

/**
 * Claim at most one fresh handoff for `windowId`, removing it atomically so no
 * second panel or duplicate listener can consume the same handoff twice.
 */
export function claimCaptureHandoff(
  existing: readonly CaptureRequest[],
  windowId: number | undefined,
  now: number
): { claimed: CaptureRequest | null; remaining: CaptureRequest[] } {
  const fresh = existing.filter((entry) => isFreshCaptureRequest(entry, now))
  // Always prefer an exact window match over an unscoped fallback (U09).
  let index = windowId !== undefined ? fresh.findIndex((entry) => entry.windowId === windowId) : -1
  if (index < 0) index = fresh.findIndex((entry) => entry.windowId === undefined)
  if (index < 0) return { claimed: null, remaining: fresh }
  const claimed = fresh[index]!
  const remaining = [...fresh.slice(0, index), ...fresh.slice(index + 1)]
  return { claimed, remaining }
}
