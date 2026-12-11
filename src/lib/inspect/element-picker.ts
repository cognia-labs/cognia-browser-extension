/**
 * The element picker, as it runs in a tab's isolated world.
 *
 * Injected per use as `/element-picker.js` — like the capture, no static
 * content script ever runs — and kept for the life of the document, because
 * the picks it hands out are handles to its own elements: the panel later asks
 * it to preview an edit, put an element back the way it was, or find it again
 * for a screenshot.
 *
 * Picking is the person's act in the page. Only trusted pointer and key events
 * move or confirm the highlight, the page sees none of the clicks it takes
 * (they are cancelled in the capture phase), and the overlay lives in a closed
 * shadow root marked `data-cognia-chrome` so neither the page's styles nor the
 * agent's snapshot can reach it. A pick that nobody completes ends by itself.
 */
import {
  describeElement,
  elementLabel,
  uniqueSelector,
  type ElementBox,
  type ElementDescription,
  type ElementEdits,
} from "./element-context"
import { auditDocument, textContrast, type A11yAudit } from "./a11y-audit"
import { collectDesignTokens, type DesignTokens } from "./design-tokens"
import { checkSeo, type SeoReport } from "./seo-check"
import { checkLayout, type LayoutCheck } from "./layout-check"
import { startTextEditing, type TextChange, type TextEditSession } from "./text-edits"
import { PROBE_ATTRIBUTE } from "./framework-source"
import { measureBoxes, measureGuides, type MeasuredElement, type MeasureResult } from "./measure"
import { POINTING_ATTRIBUTE } from "./interaction-recorder"
import { alikeElements, elementsInBox, promoteSvg } from "./multi-select"
import { findSpatialNeighbor, type SpatialDirection } from "./spatial-nav"
import { checkFocusOrder, type FocusCheck } from "./focus-order"
import {
  adjustChanges,
  adjustStatus,
  isNudgeKey,
  nudge,
  resize,
  resizeZone,
  type AdjustSpacing,
  type AdjustState,
  type ResizeZone,
  type Sides,
} from "./adjust"
import { elementMarkup } from "./element-markup"
import { createColorReader } from "./page-colors"
import { sanitizeEdits } from "./style-edits"

export interface PickOptions {
  /** The hint shown at the top of the page, already translated. */
  hint: string
  timeoutMs: number
}

/**
 * A picked element, stamped for the main-world read; `more` when the person
 * held Shift, asking to keep picking.
 */
export type PickResult = (ElementDescription & { probeToken: string; more?: boolean }) | null

export interface PickManyOptions {
  /** The hint shown at the top of the page, already translated. */
  hint: string
  /** Shown once something is chosen; `{n}` is replaced by how many. */
  selectedHint: string
  /** The button that adds what is chosen. */
  doneLabel: string
  timeoutMs: number
  /** How many may be chosen: the room left in the panel's list. */
  max: number
}

export interface MeasureOptions {
  /** Shown until the first element is chosen, already translated. */
  hint: string
  /** Shown once it is, while the person points at the second. */
  anchorHint: string
  timeoutMs: number
  /** Measure from an element this picker holds, as Shift-click asks to keep doing. */
  anchorId?: string
}

export interface AdjustOptions {
  elementId: string
  /** How to adjust, shown at the top of the page, already translated. */
  hint: string
  /** What to call margin and padding in the status line. */
  labels: Record<AdjustSpacing, string>
  timeoutMs: number
}

/** The style edits an adjustment made; `null` when cancelled or the element left. */
export type AdjustResult = Record<string, string> | null

/** A keyboard input forwarded from the extension's side panel into an active pass. */
export interface PickerKeyInput {
  key: string
  code?: string
  shiftKey?: boolean
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  isComposing?: boolean
}

export interface ElementPicker {
  /** Wait for the person to pick an element; `null` when they cancel or time out. */
  pick(options: PickOptions): Promise<PickResult>
  /**
   * Let the person choose one element or several: a click takes one;
   * Shift-, ⌘- or Ctrl-click adds or removes, Alt-click takes every one
   * alike, and a box dragged over the page takes what is inside it — then
   * Enter, the Done button or a plain click adds them. In the order chosen;
   * `null` when they cancel. Running out of time keeps what was chosen.
   */
  pickMany(options: PickManyOptions): Promise<NonNullable<PickResult>[] | null>
  /** End a pick in progress, as if Escape were pressed. */
  cancel(): boolean
  /** Preview edits on a picked element, replacing any previewed before. */
  apply(elementId: string, edits: ElementEdits): boolean
  /** Put a picked element back the way the page had it. */
  revert(elementId: string): boolean
  /** Scroll a picked element into view, flashing it unless it is about to be shot. */
  locate(elementId: string, flash?: boolean): (ElementBox & { dpr: number }) | null
  /** Where held elements are now, in document CSS pixels; the ones that left are skipped. */
  boxes(elementIds: string[]): ElementBox[]
  /** Stamp a picked element for the main-world framework read. */
  probe(elementId: string): string | null
  /** Revert and forget picks; all of them when no ids are given. */
  release(elementIds?: string[]): void
  /** Describe an element this picker already holds (an audit finding), stamped like a pick. */
  describe(elementId: string): PickResult
  /** Run the accessibility checks; findings are held like picks. */
  audit(): Pick<A11yAudit, "issues" | "checked" | "truncated">
  /** Count the design tokens the page uses. */
  tokens(): Omit<DesignTokens, "tabId" | "ranAt">
  /** Read how the page presents itself to search engines and link previews. */
  seo(): Omit<SeoReport, "tabId" | "ranAt">
  /** Look for layout bugs at this viewport; findings are held like picks. */
  layout(): Omit<LayoutCheck, "tabId" | "ranAt">
  /** Check the keyboard's Tab order, and number its stops on the page. */
  focusOrder(): Omit<FocusCheck, "tabId" | "ranAt">
  /** Number the last Tab order checked on the page again, or take the numbers away. */
  showFocusOrder(show: boolean): boolean
  /** Make the page's words editable in place, with `hint` shown at the top; false when already editing. */
  editText(hint: string): boolean
  /** Whether the page's words are being edited. */
  isEditingText(): boolean
  /** Leave text editing, keeping the edits or unwinding them; what changed, when kept. */
  stopEditingText(keep: boolean): TextChange[]
  /**
   * Let the person measure between two elements: the first click anchors,
   * the pointer shows distances, the second click answers. `null` when they
   * cancel or time out.
   */
  measure(options: MeasureOptions): Promise<MeasureResult>
  /**
   * Show a measurement again, measured as the page lays it out now — after a
   * previewed edit, the numbers are the edit's. `null` when either element left.
   */
  showMeasurement(fromId: string, toId: string): MeasureResult
  /**
   * Let the person resize a held element by its edges and nudge its spacing
   * with the arrow keys, live. Enter (or {@link ElementPicker.finishAdjust})
   * answers what changed; Escape, `cancel` or a newer pass puts the element
   * back as it was and answers `null`. Running out of time keeps the work.
   */
  adjust(options: AdjustOptions): Promise<AdjustResult>
  /** Finish an adjustment in progress, keeping what it changed. */
  finishAdjust(): boolean
  /**
   * Forward a keyboard action from the extension's side panel while a pick,
   * measure or adjust pass is active (Chrome keeps focus in the native side
   * panel until the user clicks the page).
   */
  sendKey(input: PickerKeyInput): boolean
}

declare global {
  var __cogniaPicker: ElementPicker | undefined
}

interface Held {
  element: Element
  /** The inline style the page had, before any preview. */
  style: string | null
  /** The text the page had, when the element is a leaf a text edit may replace. */
  text: string | null
  applied: boolean
}

const HOST_ID = "__cognia-element-picker"
const FOCUS_HOST_ID = "__cognia-focus-order"
const OVERLAY_CSS =
  ":host{all:initial;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}" +
  ".layer{position:fixed;inset:0;pointer-events:none;z-index:2147483647}" +
  ".margin,.box,.padding{position:fixed;box-sizing:border-box;pointer-events:none}" +
  ".margin{background:rgba(251,146,60,.14);outline:1px dashed rgba(249,115,22,.42);outline-offset:-1px}" +
  ".box{border:1.5px solid #3b82f6;background:rgba(59,130,246,.08);box-shadow:0 0 0 1px rgba(255,255,255,.68);animation:cg-in .12s ease-out}" +
  ".padding{background:rgba(16,185,129,.16)}" +
  // Refined dark frosted inspector badge (syntax-colored selector + dimensions + optional font/stack).
  ".tag{position:fixed;display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:7px;" +
  "background:rgba(15,23,42,.92);color:#f8fafc;border:1px solid rgba(255,255,255,.14);" +
  "backdrop-filter:blur(10px) saturate(150%);-webkit-backdrop-filter:blur(10px) saturate(150%);" +
  "font:500 11px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:nowrap;" +
  "max-width:min(420px,82vw);box-shadow:0 6px 20px rgba(2,6,23,.28)}" +
  ".tag-name{display:inline-flex;align-items:center;min-width:0;overflow:hidden;text-overflow:ellipsis}" +
  ".tag-el{color:#93c5fd;font-weight:600}.tag-id{color:#6ee7b7;overflow:hidden;text-overflow:ellipsis}" +
  ".tag-sep{width:1px;height:10px;background:rgba(255,255,255,.18);flex:0 0 auto}" +
  ".tag-dim{color:#f1f5f9;font-variant-numeric:tabular-nums;flex:0 0 auto}" +
  ".tag-font{color:#94a3b8;font-size:10.5px;overflow:hidden;text-overflow:ellipsis;max-width:160px}" +
  ".tag-stack{padding:0 4px;border-radius:4px;background:rgba(99,102,241,.28);color:#c7d2fe;font-size:10px;font-weight:600;flex:0 0 auto}" +
  // Floating frosted HUD docked at bottom-center (auto-dodges to top when cursor approaches bottom).
  ".hint{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);display:inline-flex;align-items:center;gap:8px;" +
  "padding:6px 11px;border-radius:12px;background:rgba(15,23,42,.88);color:rgba(241,245,249,.92);" +
  "border:1px solid rgba(255,255,255,.13);backdrop-filter:blur(14px) saturate(160%);-webkit-backdrop-filter:blur(14px) saturate(160%);" +
  "font:500 11.5px/1.4 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;" +
  "box-shadow:0 12px 32px rgba(2,6,23,.3),inset 0 1px 0 rgba(255,255,255,.08);" +
  "max-width:calc(100vw - 24px);white-space:nowrap;animation:cg-hint .18s cubic-bezier(.2,.8,.2,1);transition:top .15s ease,bottom .15s ease}" +
  ".hint.dock-top{bottom:auto;top:14px}" +
  ".hint-dot{width:7px;height:7px;border-radius:999px;background:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,.22);flex:0 0 auto}" +
  ".hint[data-tone='multi'] .hint-dot{background:#a78bfa;box-shadow:0 0 0 3px rgba(167,139,250,.22)}" +
  ".hint[data-tone='measure'] .hint-dot{background:#fb7185;box-shadow:0 0 0 3px rgba(251,113,133,.22)}" +
  ".hint[data-tone='adjust'] .hint-dot{background:#fbbf24;box-shadow:0 0 0 3px rgba(251,191,36,.22)}" +
  ".hint[data-tone='text'] .hint-dot{background:#34d399;box-shadow:0 0 0 3px rgba(52,211,153,.22)}" +
  ".hint-body{display:inline-flex;align-items:center;gap:8px;min-width:0;overflow:hidden}" +
  ".hint-seg{display:inline-flex;align-items:center;gap:4px;color:rgba(226,232,240,.84);min-width:0}" +
  ".hint-seg:first-child{color:#f8fafc;font-weight:600}" +
  ".hint-sep{width:1px;height:12px;background:rgba(255,255,255,.14);flex:0 0 auto}" +
  ".hint kbd{display:inline-flex;align-items:center;justify-content:center;min-width:17px;height:17px;padding:0 4.5px;" +
  "box-sizing:border-box;border-radius:5px;background:rgba(255,255,255,.11);border:1px solid rgba(255,255,255,.17);" +
  "border-bottom-width:1.5px;color:#f8fafc;font:600 10px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}" +
  ".flash .box{border-color:#10b981;background:rgba(16,185,129,.12)}" +
  ".box.anchor{border:1.5px dashed #f43f5e;background:rgba(244,63,94,.06);box-shadow:none}" +
  ".guide{position:fixed;background:#f43f5e}" +
  ".len{position:fixed;transform:translate(-50%,-50%);padding:1px 5px;border-radius:4px;" +
  "background:rgba(225,29,72,.94);color:#fff;font:600 10px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;" +
  "white-space:nowrap;box-shadow:0 2px 6px rgba(225,29,72,.3)}" +
  ".num{position:fixed;transform:translate(-50%,-50%);padding:1px 4px;border-radius:4px;color:#fff;" +
  "font:600 9px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.22)}" +
  ".num.m{background:rgba(234,88,12,.92)}.num.p{background:rgba(5,150,105,.92)}" +
  ".handle{position:fixed;width:9px;height:9px;transform:translate(-50%,-50%);box-sizing:border-box;" +
  "background:#fff;border:2px solid #3b82f6;border-radius:2px;box-shadow:0 1px 3px rgba(0,0,0,.25)}" +
  // Snappy 70ms glide between siblings only; `.tag` and `.num` snap cleanly.
  ".glide .margin,.glide .box,.glide .padding{transition:" +
  "left .07s cubic-bezier(.2,.8,.2,1),top .07s cubic-bezier(.2,.8,.2,1)," +
  "width .07s cubic-bezier(.2,.8,.2,1),height .07s cubic-bezier(.2,.8,.2,1)}" +
  ".picked .margin,.picked .padding,.picked .num{opacity:0;transition:opacity .12s}" +
  ".picked .box{border-color:#10b981;background:rgba(16,185,129,.14);animation:cg-pulse .28s ease-out forwards}" +
  ".picked .tag{background:rgba(6,95,70,.95);border-color:rgba(52,211,153,.45)}" +
  "@keyframes cg-in{from{opacity:0;transform:scale(.985)}}" +
  "@keyframes cg-hint{from{opacity:0;transform:translate(-50%,8px)}}" +
  "@keyframes cg-pulse{from{box-shadow:0 0 0 0 rgba(16,185,129,.55)}to{box-shadow:0 0 0 11px rgba(16,185,129,0)}}" +
  "@keyframes cg-pop{from{opacity:0;transform:translate(-30%,-45%) scale(.4)}}" +
  // Choosing several: each chosen element outlined and numbered, the box
  // being dragged, and what it would take, dashed.
  ".sel-layer{position:fixed;inset:0;pointer-events:none}" +
  ".sel{position:fixed;box-sizing:border-box;border:1.5px solid #8b5cf6;border-radius:4px;" +
  "background:rgba(139,92,246,.09);animation:cg-in .14s ease-out}" +
  ".selnum{position:fixed;min-width:16px;height:16px;padding:0 4px;box-sizing:border-box;border-radius:8px;" +
  "background:#7c3aed;color:#fff;font:700 9.5px/16px ui-monospace,SFMono-Regular,Menlo,monospace;text-align:center;" +
  "box-shadow:0 2px 5px rgba(76,29,149,.35);animation:cg-pop .2s cubic-bezier(.2,.8,.2,1.3)}" +
  ".marquee{position:fixed;box-sizing:border-box;border:1.5px dashed #8b5cf6;border-radius:4px;background:rgba(139,92,246,.08)}" +
  ".cand{position:fixed;box-sizing:border-box;border:1.5px dashed rgba(139,92,246,.85);border-radius:4px;background:rgba(139,92,246,.05)}" +
  ".hint .done{pointer-events:auto;margin-left:2px;height:22px;padding:0 10px;border:1px solid rgba(255,255,255,.16);" +
  "border-radius:7px;background:#6366f1;color:#fff;font:600 11.5px/1 system-ui,-apple-system,sans-serif;cursor:pointer;flex:0 0 auto}" +
  ".hint .done:hover{background:#4f46e5}" +
  ".picked~.sel-layer .sel{border-color:#10b981;background:rgba(16,185,129,.12)}" +
  ".picked~.sel-layer .selnum{background:#059669}" +
  "@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}"

/** How long a pick's confirmation shows before the overlay goes. */
const CONFIRM_MS = 220
/** Brief hold before switching from a child to its ancestor while crossing a small gap. */
const GAP_HOLD_MS = 120
/** Max distance (px) from `current` where stepping onto an ancestor is treated as gap crossing. */
const GAP_RADIUS = 10
/** Minimum band thickness / perpendicular span (px) required to show a `.num` badge without overlap. */
const MIN_NUM_BAND = 14
const MIN_NUM_SPAN = 24
/** Minimum empty-marquee drag length (px) to suppress a click; smaller drags stay clicks. */
const EMPTY_DRAG_MIN = 12
/** Pointer travel (px) required to unlock keyboard-stepped selection back to hover tracking. */
const KEYBOARD_UNLOCK_PX = 4
/** Bottom clearance (px) before the bottom-docked HUD dodges to the top edge. */
const HUD_DODGE_PX = 84

/** Whether the host platform uses Apple modifier conventions (`⌘`, `⌥`, `⇧`). */
export function isMacPlatform(win: Pick<Window, "navigator">): boolean {
  const nav = win.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined
  const platform = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || ""
  return /mac|iphone|ipad|ipod/i.test(platform)
}

/**
 * Split a `·`-separated hint string into segments of plain text and `<kbd>`
 * tokens, normalizing modifier labels for macOS (`⌥`/`⌘`/`⇧`/`↵`/`⌫`) vs
 * Windows/Linux (`Alt`/`Ctrl`/`Shift`/`Enter`/`Del`).
 */
export function formatHintSegments(
  text: string,
  mac: boolean
): Array<Array<{ kind: "text" | "kbd"; value: string }>> {
  const KEY_RE =
    /(Ctrl\/⌘|⌘\/Ctrl|Cmd\/Ctrl|↑↓←→|Shift|Option|Alt|Enter|Backspace|Delete|Tab|Esc|\[|\]|(?<![A-Za-z])[APT](?![A-Za-z]))/g
  const mapKey = (raw: string): string => {
    switch (raw) {
      case "Alt":
      case "Option":
        return mac ? "⌥" : "Alt"
      case "Ctrl/⌘":
      case "⌘/Ctrl":
      case "Cmd/Ctrl":
        return mac ? "⌘" : "Ctrl"
      case "Shift":
        return mac ? "⇧" : "Shift"
      case "Enter":
        return mac ? "↵" : "Enter"
      case "Backspace":
      case "Delete":
        return mac ? "⌫" : "Del"
      default:
        return raw
    }
  }
  return text
    .split(/\s*·\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((segment) => {
      const tokens: Array<{ kind: "text" | "kbd"; value: string }> = []
      let last = 0
      for (const match of segment.matchAll(KEY_RE)) {
        const index = match.index ?? 0
        if (index > last) tokens.push({ kind: "text", value: segment.slice(last, index) })
        tokens.push({ kind: "kbd", value: mapKey(match[0]) })
        last = index + match[0].length
      }
      if (last < segment.length) tokens.push({ kind: "text", value: segment.slice(last) })
      return tokens
    })
}

function compactFontLabel(style: {
  fontFamily: string
  fontSize: string
  lineHeight: string
  fontWeight: string
}): string {
  const raw = (style.fontFamily.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "")
  if (!raw) return ""
  const family = /^(system-ui|-apple-system|BlinkMacSystemFont|Segoe UI)$/i.test(raw)
    ? "System"
    : raw
  const size = style.fontSize || ""
  const weight =
    style.fontWeight && style.fontWeight !== "400" && style.fontWeight !== "normal"
      ? ` ${style.fontWeight}`
      : ""
  return `${family}${size ? ` ${size}` : ""}${weight}`
}

function splitElementLabel(label: string): { tag: string; qualifier: string } {
  const idx = label.search(/[.#[]/)
  if (idx <= 0) return { tag: label, qualifier: "" }
  return { tag: label.slice(0, idx), qualifier: label.slice(idx) }
}

/**
 * The font an element is set in, the way WhatFont says it: the first family
 * the stylesheet names, size over line height, and weight.
 */
export function fontSummary(style: {
  fontFamily: string
  fontSize: string
  lineHeight: string
  fontWeight: string
}): string {
  const family = (style.fontFamily.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "")
  if (!family) return ""
  return `${family} ${style.fontSize}/${style.lineHeight} ${style.fontWeight}`
}

function newId(): string {
  // `randomUUID` is secure-context only, and a dev server on a LAN address is
  // not one; the id only has to be unique within this document.
  const random = globalThis.crypto?.getRandomValues?.(new Uint32Array(2))
  return `e${Date.now().toString(36)}${random ? [...random].map((n) => n.toString(36)).join("") : Math.random().toString(36).slice(2)}`
}

function px(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export interface PickerOptions {
  /**
   * Whether an event is the person's. `isTrusted` in every real page; a test
   * seam only, because jsdom cannot dispatch a trusted event.
   */
  trusted?: (event: Event) => boolean
}

export function installElementPicker(
  win: Window & typeof globalThis,
  { trusted = (event) => event.isTrusted }: PickerOptions = {}
): ElementPicker {
  if (win.__cogniaPicker) return win.__cogniaPicker
  const doc = win.document
  const held = new Map<string, Held>()
  const ids = new WeakMap<Element, string>()
  let active: {
    finish: () => void
    keep?: () => void
    sendKey?: (input: PickerKeyInput) => boolean
  } | null = null
  let editing: { session: TextEditSession; host: HTMLElement } | null = null
  let focusStops: string[] = []
  /** The stops the check found something wrong with, drawn red. */
  let focusFlagged: ReadonlySet<string> = new Set()
  let focusHost: HTMLElement | null = null
  const readColor = createColorReader()

  function overlay(): { host: HTMLElement; root: ShadowRoot; layer: HTMLElement } {
    const host = doc.createElement("div")
    host.id = HOST_ID
    host.setAttribute("data-cognia-chrome", "1")
    host.style.cssText =
      "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;"
    const root = host.attachShadow({ mode: "closed" })
    const style = doc.createElement("style")
    style.textContent = OVERLAY_CSS
    const layer = doc.createElement("div")
    layer.className = "layer"
    root.append(style, layer)
    doc.documentElement.appendChild(host)
    return { host, root, layer }
  }

  const mac = isMacPlatform(win)
  const layerSlots = new WeakMap<HTMLElement, Map<string, HTMLElement>>()

  /** Build the frosted bottom-docked HUD pill with platform-aware `<kbd>` chips. */
  function createHintBar(tone: "pick" | "multi" | "measure" | "adjust" | "text" = "pick") {
    const bar = doc.createElement("div")
    bar.className = "hint"
    bar.setAttribute("role", "status")
    bar.dataset.tone = tone
    const dot = doc.createElement("span")
    dot.className = "hint-dot"
    dot.setAttribute("aria-hidden", "true")
    const body = doc.createElement("span")
    body.className = "hint-body"
    bar.append(dot, body)
    let lastText = ""
    const setText = (text: string, nextTone?: typeof tone) => {
      if (nextTone) bar.dataset.tone = nextTone
      if (text === lastText) return
      lastText = text
      body.textContent = ""
      const segments = formatHintSegments(text, mac)
      segments.forEach((tokens, index) => {
        if (index > 0) {
          const sep = doc.createElement("span")
          sep.className = "hint-sep"
          sep.setAttribute("aria-hidden", "true")
          body.appendChild(sep)
        }
        const seg = doc.createElement("span")
        seg.className = "hint-seg"
        for (const token of tokens) {
          if (token.kind === "kbd") {
            const kbd = doc.createElement("kbd")
            kbd.textContent = token.value
            seg.appendChild(kbd)
          } else if (token.value) {
            seg.appendChild(doc.createTextNode(token.value))
          }
        }
        body.appendChild(seg)
      })
    }
    const dodge = (pointerY: number | undefined) => {
      if (pointerY === undefined || win.innerHeight < 220) return
      bar.classList.toggle("dock-top", pointerY > win.innerHeight - HUD_DODGE_PX)
    }
    return { bar, setText, dodge }
  }

  /**
   * Draw the margin, border and padding boxes of `element` into `layer` —
   * replacing what it showed, unless `keep`. While measuring, the two
   * elements are outlines alone, so the distance lines stay readable: the
   * anchor dashed, the target with its size below it, clear of the gap.
   *
   * Nodes are keyed by semantic role (`box`, `margin`, `m-t`, `p-l`, `tag`,
   * ...) rather than positional index so switching between adjacent elements
   * with different margin/padding sides never destroys `.tag` (re-playing its
   * animation) or teleports a bottom margin pill to a top margin side.
   */
  function draw(
    layer: HTMLElement,
    element: Element | null,
    {
      keep = false,
      outline,
      pointerY,
      stack,
    }: {
      keep?: boolean
      outline?: "anchor" | "target"
      pointerY?: number
      stack?: { index: number; total: number }
    } = {}
  ) {
    const prefix = keep ? `${outline ?? "keep"}:` : ""
    let slots = layerSlots.get(layer)
    if (!slots) {
      slots = new Map()
      layerSlots.set(layer, slots)
    }
    const used = new Set<string>()
    const slot = (key: string, className: string): HTMLElement => {
      const fullKey = `${prefix}${key}`
      used.add(fullKey)
      let node = slots.get(fullKey)
      if (!node || !node.isConnected) {
        node = doc.createElement("div")
        node.className = className
        layer.appendChild(node)
        slots.set(fullKey, node)
      } else {
        if (node.className !== className) node.className = className
        node.style.display = ""
      }
      return node
    }
    const hideUnused = () => {
      if (keep) return
      for (const [key, node] of slots) {
        if (!used.has(key)) node.style.display = "none"
      }
      // Clear any transient measure guides/labels appended outside `slots`.
      for (const extra of [...layer.querySelectorAll(".guide, .len, .handle")]) extra.remove()
    }
    if (!element) {
      hideUnused()
      return
    }
    const rect = element.getBoundingClientRect()
    const style = win.getComputedStyle(element)
    const box = (
      key: string,
      className: string,
      left: number,
      top: number,
      width: number,
      height: number
    ) => {
      const node = slot(key, className)
      node.style.borderRadius = key === "box" ? style.borderRadius : ""
      node.style.left = `${left}px`
      node.style.top = `${top}px`
      node.style.width = `${Math.max(0, width)}px`
      node.style.height = `${Math.max(0, height)}px`
    }
    const margin = {
      top: px(style.marginTop),
      right: px(style.marginRight),
      bottom: px(style.marginBottom),
      left: px(style.marginLeft),
    }
    const border = {
      top: px(style.borderTopWidth),
      right: px(style.borderRightWidth),
      bottom: px(style.borderBottomWidth),
      left: px(style.borderLeftWidth),
    }
    const padding = {
      top: px(style.paddingTop),
      right: px(style.paddingRight),
      bottom: px(style.paddingBottom),
      left: px(style.paddingLeft),
    }
    const label = (top: number) => {
      const tag = slot("tag", "tag")
      let nameEl = tag.querySelector<HTMLElement>(".tag-el")
      let qualEl = tag.querySelector<HTMLElement>(".tag-id")
      let dimEl = tag.querySelector<HTMLElement>(".tag-dim")
      let fontSep = tag.querySelector<HTMLElement>(".tag-sep-font")
      let fontEl = tag.querySelector<HTMLElement>(".tag-font")
      let stackEl = tag.querySelector<HTMLElement>(".tag-stack")
      if (!nameEl || !qualEl || !dimEl || !fontSep || !fontEl || !stackEl) {
        tag.textContent = ""
        const nameWrap = doc.createElement("span")
        nameWrap.className = "tag-name"
        nameEl = doc.createElement("span")
        nameEl.className = "tag-el"
        qualEl = doc.createElement("span")
        qualEl.className = "tag-id"
        nameWrap.append(nameEl, qualEl)
        const dimSep = doc.createElement("span")
        dimSep.className = "tag-sep"
        dimEl = doc.createElement("span")
        dimEl.className = "tag-dim"
        fontSep = doc.createElement("span")
        fontSep.className = "tag-sep tag-sep-font"
        fontEl = doc.createElement("span")
        fontEl.className = "tag-font"
        stackEl = doc.createElement("span")
        stackEl.className = "tag-stack"
        tag.append(nameWrap, dimSep, dimEl, fontSep, fontEl, stackEl)
      }
      const { tag: elName, qualifier } = splitElementLabel(elementLabel(element))
      nameEl.textContent = elName
      qualEl.textContent = qualifier
      qualEl.style.display = qualifier ? "" : "none"
      dimEl.textContent = `${Math.round(rect.width)}×${Math.round(rect.height)}`
      const font = outline ? "" : compactFontLabel(style)
      fontEl.textContent = font
      fontEl.style.display = font ? "" : "none"
      fontSep.style.display = font ? "" : "none"
      const depth = stack && stack.total > 1 ? `${stack.index + 1}/${stack.total}` : ""
      stackEl.textContent = depth
      stackEl.style.display = depth ? "" : "none"
      const measuredWidth =
        tag.offsetWidth > 0
          ? tag.offsetWidth
          : Math.min(
              420,
              Math.max(120, (elName.length + qualifier.length + font.length + 12) * 6.8)
            )
      tag.style.left = `${Math.max(6, Math.min(rect.left, Math.max(6, win.innerWidth - measuredWidth - 6)))}px`
      tag.style.top = `${Math.max(6, Math.min(top, Math.max(6, win.innerHeight - 28)))}px`
    }
    if (outline) {
      box(
        "box",
        outline === "anchor" ? "box anchor" : "box",
        rect.left,
        rect.top,
        rect.width,
        rect.height
      )
      if (outline === "target")
        label(rect.bottom + 26 <= win.innerHeight ? rect.bottom + 4 : Math.max(4, rect.top - 22))
      hideUnused()
      return
    }
    if (margin.top > 0 || margin.right > 0 || margin.bottom > 0 || margin.left > 0) {
      box(
        "margin",
        "margin",
        rect.left - margin.left,
        rect.top - margin.top,
        rect.width + margin.left + margin.right,
        rect.height + margin.top + margin.bottom
      )
    }
    box("box", "box", rect.left, rect.top, rect.width, rect.height)
    const inner = {
      left: rect.left + border.left,
      top: rect.top + border.top,
      width: rect.width - border.left - border.right,
      height: rect.height - border.top - border.bottom,
    }
    // Padding as a frame around the content box: four strips, so the content
    // itself stays readable under the highlight.
    if (padding.top > 0) box("pad-t", "padding", inner.left, inner.top, inner.width, padding.top)
    if (padding.bottom > 0)
      box(
        "pad-b",
        "padding",
        inner.left,
        inner.top + inner.height - padding.bottom,
        inner.width,
        padding.bottom
      )
    if (padding.left > 0)
      box(
        "pad-l",
        "padding",
        inner.left,
        inner.top + padding.top,
        padding.left,
        inner.height - padding.top - padding.bottom
      )
    if (padding.right > 0)
      box(
        "pad-r",
        "padding",
        inner.left + inner.width - padding.right,
        inner.top + padding.top,
        padding.right,
        inner.height - padding.top - padding.bottom
      )
    // Only show numeric pills when the band is wide/tall enough to fit without
    // overflowing onto tightly-spaced neighbors or colliding with each other.
    const num = (
      key: string,
      kind: "m" | "p",
      x: number,
      y: number,
      value: number,
      span: number
    ) => {
      if (value < MIN_NUM_BAND || span < MIN_NUM_SPAN) return
      const node = slot(key, `num ${kind}`)
      node.textContent = String(Math.round(value * 10) / 10)
      node.style.left = `${x}px`
      node.style.top = `${y}px`
    }
    const midX = rect.left + rect.width / 2
    const midY = rect.top + rect.height / 2
    num("m-t", "m", midX, rect.top - margin.top / 2, margin.top, rect.width)
    num("m-r", "m", rect.right + margin.right / 2, midY, margin.right, rect.height)
    num("m-b", "m", midX, rect.bottom + margin.bottom / 2, margin.bottom, rect.width)
    num("m-l", "m", rect.left - margin.left / 2, midY, margin.left, rect.height)
    num("p-t", "p", midX, inner.top + padding.top / 2, padding.top, inner.width)
    num("p-r", "p", inner.left + inner.width - padding.right / 2, midY, padding.right, inner.height)
    num(
      "p-b",
      "p",
      midX,
      inner.top + inner.height - padding.bottom / 2,
      padding.bottom,
      inner.width
    )
    num("p-l", "p", inner.left + padding.left / 2, midY, padding.left, inner.height)
    // Place the tag away from the cursor approach edge when possible so
    // closely-spaced neighbors above remain visible while aiming upward.
    const above = rect.top - margin.top - 30
    const below = rect.bottom + margin.bottom + 8
    const canAbove = above > 6
    const canBelow = below + 26 <= win.innerHeight
    const nearTopEdge =
      pointerY !== undefined &&
      pointerY >= rect.top - 6 &&
      pointerY <= rect.top + Math.min(12, rect.height / 3)
    const tagTop = canAbove && (!nearTopEdge || !canBelow) ? above : canBelow ? below : above
    label(tagTop)
    hideUnused()
  }

  function boxOf(element: Element): ElementBox {
    const rect = element.getBoundingClientRect()
    const round = (value: number) => Math.round(value * 100) / 100
    return {
      x: round(rect.left),
      y: round(rect.top),
      width: round(rect.width),
      height: round(rect.height),
    }
  }

  function measured(element: Element): MeasuredElement {
    return {
      elementId: idFor(element),
      selector: uniqueSelector(element),
      label: elementLabel(element),
      box: boxOf(element),
    }
  }

  function measureBetween(from: Element, to: Element): NonNullable<MeasureResult> {
    const a = measured(from)
    const b = measured(to)
    return { from: a, to: b, measure: measureBoxes(a.box, b.box) }
  }

  /** The anchor, the element under the pointer, and the distances between them. */
  function drawMeasure(layer: HTMLElement, anchor: Element, target: Element | null) {
    draw(layer, anchor, { outline: "anchor" })
    if (!target || target === anchor) return
    draw(layer, target, { keep: true, outline: "target" })
    const from = boxOf(anchor)
    const to = boxOf(target)
    const measuredResult = measureBoxes(from, to)
    const tightInset =
      measuredResult.insets !== undefined &&
      (Math.min(from.width, to.width) < 48 || Math.min(from.height, to.height) < 48)
    for (const guide of measureGuides(from, to, measuredResult)) {
      const line = doc.createElement("div")
      line.className = "guide"
      const zero = guide.x1 === guide.x2 && guide.y1 === guide.y2
      const flat = guide.y1 === guide.y2
      if (zero) {
        // Touching 0px seam: render a short tick marker so the 0px label is anchored.
        const horizontal = measuredResult.horizontal !== undefined
        line.style.left = `${guide.x1 - (horizontal ? 0.5 : 4)}px`
        line.style.top = `${guide.y1 - (horizontal ? 4 : 0.5)}px`
        line.style.width = `${horizontal ? 1 : 8}px`
        line.style.height = `${horizontal ? 8 : 1}px`
      } else {
        line.style.left = `${Math.min(guide.x1, guide.x2) - (flat ? 0 : 0.5)}px`
        line.style.top = `${Math.min(guide.y1, guide.y2) - (flat ? 0.5 : 0)}px`
        line.style.width = `${flat ? Math.abs(guide.x2 - guide.x1) : 1}px`
        line.style.height = `${flat ? 1 : Math.abs(guide.y2 - guide.y1)}px`
      }
      const label = doc.createElement("div")
      label.className = "len"
      label.textContent = guide.label
      let lx = (guide.x1 + guide.x2) / 2
      let ly = (guide.y1 + guide.y2) / 2
      // Spread inset pills slightly outward on tiny elements so top/right/bottom/left
      // labels do not pile on top of each other.
      if (tightInset && !zero) {
        if (flat) lx += guide.x2 >= guide.x1 ? 8 : -8
        else ly += guide.y2 >= guide.y1 ? 8 : -8
      }
      label.style.left = `${lx}px`
      label.style.top = `${ly}px`
      layer.append(line, label)
    }
  }

  function idFor(element: Element): string {
    const known = ids.get(element)
    if (known && held.has(known)) return known
    const id = newId()
    ids.set(element, id)
    const leaf = element.children.length === 0
    held.set(id, {
      element,
      style: element.getAttribute("style"),
      text: leaf ? (element.textContent ?? "") : null,
      applied: false,
    })
    return id
  }

  /**
   * Whether an event is for the extension's other chrome on the page — the
   * floating toolbar — which a pass lets through, so its buttons still work.
   */
  function forOtherChrome(event: Event): boolean {
    const target = event.target
    if (!target || (target as Node).nodeType !== 1) return false
    const chrome = (target as Element).closest("[data-cognia-chrome]")
    return chrome !== null && chrome.id !== HOST_ID
  }

  function pickable(target: EventTarget | null): Element | null {
    if (!target || (target as Node).nodeType !== 1) return null
    const element = target as Element
    // The extension's own chrome — this overlay, the toolbar — is never picked.
    if (element.closest("[data-cognia-chrome]")) return null
    if (element === doc.documentElement) return doc.body
    return promoteSvg(element)
  }

  function hasLayout(element: Element): boolean {
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  function distanceToRect(rect: DOMRect, x: number, y: number): number {
    const dx = Math.max(0, rect.left - x, x - rect.right)
    const dy = Math.max(0, rect.top - y, y - rect.bottom)
    return Math.hypot(dx, dy)
  }

  /** Pickable elements stacked under viewport `(x, y)`, front-to-back, deduplicated. */
  function stackAt(x: number, y: number): Element[] {
    const raw: Element[] =
      typeof doc.elementsFromPoint === "function"
        ? doc.elementsFromPoint(x, y)
        : typeof doc.elementFromPoint === "function"
          ? [doc.elementFromPoint(x, y)].filter((el): el is Element => el !== null)
          : []
    const out: Element[] = []
    for (const node of raw) {
      const picked = pickable(node)
      if (picked && !out.includes(picked)) out.push(picked)
    }
    return out
  }

  function hitAt(x: number, y: number, fallback: EventTarget | null): Element | null {
    return stackAt(x, y)[0] ?? pickable(fallback)
  }

  function firstPickableChild(element: Element | null): Element | null {
    if (!element) return null
    let fallback: Element | null = null
    for (const child of element.children) {
      const picked = pickable(child)
      if (!picked || picked === element) continue
      if (hasLayout(picked)) return picked
      fallback ??= picked
    }
    return fallback
  }

  function adjacentPickableSibling(element: Element | null, step: -1 | 1): Element | null {
    if (!element) return null
    let fallback: Element | null = null
    let cursor = step > 0 ? element.nextElementSibling : element.previousElementSibling
    while (cursor) {
      const picked = pickable(cursor)
      if (picked && picked !== element) {
        if (hasLayout(picked)) return picked
        fallback ??= picked
      }
      cursor = step > 0 ? cursor.nextElementSibling : cursor.previousElementSibling
    }
    return fallback
  }

  /**
   * Shared precision target tracker for `interact` (`pick`/`measure`) and
   * `pickMany`:
   * - Holds a child target briefly while crossing small gaps (`<= GAP_RADIUS`)
   *   so the highlight never balloons onto the parent container between tight siblings.
   * - Locks the target at `pointerdown` so 2–5px micro-drift across a tight
   *   boundary never lets Blink's common-ancestor `click.target` pick the parent.
   * - Supports keyboard precision stepping (`↑/↓` parent/child, `←/→` sibling,
   *   `Tab`/`Shift+Tab` stacked layers at cursor) that persists through clicks.
   */
  function createTargetTracker(onChange: (element: Element | null, instant: boolean) => void) {
    let current: Element | null = null
    let lastPointer: { x: number; y: number } | null = null
    let lastMove: { type: string; x: number; y: number } | null = null
    let keyboardLocked = false
    let lockedAt: { x: number; y: number } | null = null
    let stack: Element[] = []
    let stackIndex = -1
    let gapTimer: number | null = null
    let gapPending: Element | null = null
    let downTarget: Element | null = null

    const clearGap = () => {
      if (gapTimer !== null) {
        win.clearTimeout(gapTimer)
        gapTimer = null
      }
      gapPending = null
    }
    const setCurrent = (next: Element | null, instant: boolean) => {
      clearGap()
      if (next === current) return
      const prev = current
      current = next
      const hierarchical = Boolean(prev && next && (prev.contains(next) || next.contains(prev)))
      onChange(current, instant || hierarchical)
    }

    return {
      get current() {
        return current
      },
      meta(): { pointerY?: number; stack?: { index: number; total: number } } {
        return {
          ...(lastPointer ? { pointerY: lastPointer.y } : {}),
          ...(stack.length > 1 && stackIndex >= 0
            ? { stack: { index: stackIndex, total: stack.length } }
            : {}),
        }
      },
      onMove(event: Event, frozen = false) {
        const pointer = event as MouseEvent
        // Deduplicate synthetic `mousemove` immediately after `pointermove` at the same point.
        if (
          event.type === "mousemove" &&
          lastMove?.type === "pointermove" &&
          lastMove.x === pointer.clientX &&
          lastMove.y === pointer.clientY
        ) {
          return
        }
        lastMove = { type: event.type, x: pointer.clientX, y: pointer.clientY }
        lastPointer = { x: pointer.clientX, y: pointer.clientY }
        if (frozen) return
        if (keyboardLocked) {
          if (
            lockedAt &&
            Math.hypot(pointer.clientX - lockedAt.x, pointer.clientY - lockedAt.y) <
              KEYBOARD_UNLOCK_PX
          ) {
            return
          }
          keyboardLocked = false
          lockedAt = null
          stack = []
          stackIndex = -1
        }
        const hit = hitAt(pointer.clientX, pointer.clientY, event.target)
        if (!hit || hit === current) {
          clearGap()
          return
        }
        // Crossing a narrow gap onto an ancestor: hold the current sibling
        // briefly so moving from A to B across a 2–8px gap never flashes the container.
        if (
          current &&
          current.isConnected &&
          hit.contains(current) &&
          hasLayout(current) &&
          distanceToRect(current.getBoundingClientRect(), pointer.clientX, pointer.clientY) <=
            GAP_RADIUS
        ) {
          gapPending = hit
          if (gapTimer === null) {
            gapTimer = win.setTimeout(() => {
              gapTimer = null
              const next = gapPending
              gapPending = null
              if (next && next.isConnected) setCurrent(next, true)
            }, GAP_HOLD_MS)
          }
          return
        }
        setCurrent(hit, false)
      },
      onDown(event: Event) {
        const pointer = event as MouseEvent
        lastPointer = { x: pointer.clientX, y: pointer.clientY }
        const chosen =
          keyboardLocked && current
            ? current
            : gapTimer !== null && current
              ? current
              : (hitAt(pointer.clientX, pointer.clientY, event.target) ?? current)
        downTarget = chosen
        clearGap()
        if (chosen && chosen !== current) setCurrent(chosen, true)
      },
      clearDown() {
        downTarget = null
      },
      resolveClick(event: Event): Element | null {
        const element =
          downTarget ??
          (keyboardLocked && current ? current : null) ??
          pickable(event.target) ??
          current
        downTarget = null
        clearGap()
        if (element && element !== current) {
          current = element
          onChange(current, true)
        }
        return element
      },
      onKey(event: PickerKeyInput): boolean {
        if (event.isComposing) return false
        // Never hijack OS/browser modifier combos (⌘←/→, Alt+←/→, Ctrl+Tab, Alt+Tab, ⌘+Tab).
        if (event.metaKey || event.ctrlKey || event.altKey) return false

        const dirOfKey: Record<string, SpatialDirection> = {
          ArrowUp: "up",
          ArrowDown: "down",
          ArrowLeft: "left",
          ArrowRight: "right",
        }
        const dir = dirOfKey[event.key]
        if (dir) {
          let next: Element | null = null
          if (!current) {
            next = lastPointer
              ? hitAt(lastPointer.x, lastPointer.y, null)
              : firstPickableChild(doc.body)
          } else if (hasLayout(current)) {
            // 2D spatial navigation on real laid-out pages: arrows move to the
            // visually adjacent control or region in that direction, even across
            // wrapper/card boundaries.
            next = findSpatialNeighbor(win, doc, current, dir, (el) => pickable(el) === el)
          } else if (dir === "up") {
            const parent = current.parentElement
            next = parent && parent !== doc.documentElement ? parent : null
          } else if (dir === "down") {
            next = firstPickableChild(current)
          } else {
            next = adjacentPickableSibling(current, dir === "right" ? 1 : -1)
          }
          if (next) {
            keyboardLocked = true
            lockedAt = lastPointer
            stack = []
            stackIndex = -1
            const rect = next.getBoundingClientRect()
            if (
              rect.width > 0 &&
              rect.height > 0 &&
              (rect.top < 0 ||
                rect.bottom > win.innerHeight ||
                rect.left < 0 ||
                rect.right > win.innerWidth)
            ) {
              next.scrollIntoView?.({ block: "nearest", inline: "nearest" })
            }
            setCurrent(next, false)
          }
          return true
        }

        if (event.code === "BracketLeft" || event.key === "[") {
          const parent = current?.parentElement
          if (parent && parent !== doc.documentElement) {
            keyboardLocked = true
            lockedAt = lastPointer
            stack = []
            stackIndex = -1
            setCurrent(parent, true)
          }
          return true
        }
        if (event.code === "BracketRight" || event.key === "]") {
          const child = current ? firstPickableChild(current) : firstPickableChild(doc.body)
          if (child) {
            keyboardLocked = true
            lockedAt = lastPointer
            stack = []
            stackIndex = -1
            setCurrent(child, true)
          }
          return true
        }
        if (event.key === "Tab") {
          // Sample stacked layers under the pointer, OR at `current`'s own center
          // after spatial arrow navigation moved `current` away from the pointer.
          let probe = lastPointer
          if (
            current &&
            hasLayout(current) &&
            (!probe || distanceToRect(current.getBoundingClientRect(), probe.x, probe.y) > 4)
          ) {
            const rect = current.getBoundingClientRect()
            probe = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          }
          let fresh = probe ? stackAt(probe.x, probe.y) : []
          if (fresh.length <= 1 && current) {
            fresh = []
            for (
              let node: Element | null = current;
              node && node !== doc.documentElement;
              node = node.parentElement
            ) {
              const p = pickable(node)
              if (p && !fresh.includes(p)) fresh.push(p)
            }
          }
          if (fresh.length > 1) {
            const sameStack =
              stack.length === fresh.length && stack.every((el, idx) => el === fresh[idx])
            if (!sameStack) {
              stack = fresh
              stackIndex = current ? Math.max(0, stack.indexOf(current)) : 0
            }
            stackIndex = (stackIndex + (event.shiftKey ? -1 : 1) + stack.length) % stack.length
            keyboardLocked = true
            lockedAt = lastPointer
            const next = stack[stackIndex] ?? null
            if (next) {
              clearGap()
              current = next
              onChange(current, true)
            }
          } else if (!current) {
            const seed = fresh[0] ?? firstPickableChild(doc.body)
            if (seed) {
              keyboardLocked = true
              lockedAt = lastPointer
              setCurrent(seed, true)
            }
          }
          return true
        }
        return false
      },
      dispose() {
        clearGap()
        downTarget = null
      },
    }
  }

  function revert(id: string): boolean {
    const entry = held.get(id)
    if (!entry || !entry.element.isConnected) return false
    if (!entry.applied) return true
    if (entry.style === null) entry.element.removeAttribute("style")
    else entry.element.setAttribute("style", entry.style)
    if (entry.text !== null) entry.element.textContent = entry.text
    entry.applied = false
    return true
  }

  /**
   * The Tab stops, numbered on the page and joined in order (Accessibility
   * Insights). In document coordinates, so it scrolls with the page; read
   * from where the elements are now.
   */
  /**
   * The Tab order drawn over the page, in document coordinates so it scrolls
   * with it: each stop framed and numbered, and a curved arrow from each to
   * the next, drawn in turn. A jump back up the page is red and dashed, and
   * a stop with a finding is red.
   */
  function drawFocusOrder(stopIds: readonly string[], flagged: ReadonlySet<string>) {
    focusHost?.remove()
    focusHost = null
    const stops = stopIds.flatMap((id) => {
      const element = held.get(id)?.element
      if (!element?.isConnected) return []
      const rect = element.getBoundingClientRect()
      return [
        {
          id,
          x: rect.left + win.scrollX,
          y: rect.top + win.scrollY,
          w: rect.width,
          h: rect.height,
        },
      ]
    })
    if (stops.length === 0) return
    const SVG = "http://www.w3.org/2000/svg"
    const RADIUS = 11
    const host = doc.createElement("div")
    host.id = FOCUS_HOST_ID
    host.setAttribute("data-cognia-chrome", "1")
    host.style.cssText =
      "all:initial;position:absolute;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483646;"
    const root = host.attachShadow({ mode: "closed" })
    const style = doc.createElement("style")
    style.textContent =
      ".halo{fill:none;stroke:rgba(255,255,255,.9);stroke-width:5;stroke-linecap:round}" +
      ".seg{fill:none;stroke:#7c3aed;stroke-width:1.75;stroke-linecap:round}" +
      ".seg.back{stroke:#dc2626;stroke-dasharray:5 4}" +
      ".draw{stroke-dasharray:1;stroke-dashoffset:1;animation:cg-draw .35s ease-out forwards}" +
      ".fade{animation:cg-fade .35s ease-out both}" +
      ".frame{fill:rgba(124,58,237,.05);stroke:#7c3aed;stroke-width:1.5}" +
      ".frame.bad{fill:rgba(220,38,38,.07);stroke:#dc2626}" +
      ".badge{transform-box:fill-box;transform-origin:center;animation:cg-pop .26s cubic-bezier(.2,.8,.2,1.3) both}" +
      ".badge circle{fill:#7c3aed;stroke:#fff;stroke-width:2;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}" +
      ".badge.bad circle{fill:#dc2626}" +
      ".badge text{fill:#fff;font:700 10.5px ui-monospace,SFMono-Regular,Menlo,monospace;text-anchor:middle;dominant-baseline:central}" +
      "@keyframes cg-draw{to{stroke-dashoffset:0}}" +
      "@keyframes cg-fade{from{opacity:0}}" +
      "@keyframes cg-pop{from{opacity:0;transform:scale(0)}}" +
      "@media (prefers-reduced-motion:reduce){*{animation:none!important;stroke-dashoffset:0!important}}"
    const width = Math.max(
      doc.documentElement.scrollWidth,
      ...stops.map((stop) => stop.x + stop.w + 20)
    )
    const height = Math.max(
      doc.documentElement.scrollHeight,
      ...stops.map((stop) => stop.y + stop.h + 20)
    )
    const svg = doc.createElementNS(SVG, "svg")
    svg.setAttribute("width", String(width))
    svg.setAttribute("height", String(height))
    svg.setAttribute("style", "position:absolute;left:0;top:0;overflow:visible")
    const make = (name: string, attributes: Record<string, string | number>) => {
      const node = doc.createElementNS(SVG, name)
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value))
      return node
    }
    const defs = make("defs", {})
    for (const [id, color] of [
      ["cg-arrow", "#7c3aed"],
      ["cg-arrow-back", "#dc2626"],
    ] as const) {
      const marker = make("marker", {
        id,
        viewBox: "0 0 10 10",
        refX: 8,
        refY: 5,
        markerWidth: 9,
        markerHeight: 9,
        markerUnits: "userSpaceOnUse",
        orient: "auto",
      })
      marker.appendChild(make("path", { d: "M0,0 L10,5 L0,10 z", fill: color }))
      defs.appendChild(marker)
    }
    svg.appendChild(defs)
    // Each stop's number sits on its top-left corner, kept on the page.
    const badgeAt = (stop: (typeof stops)[number]) => ({
      x: Math.min(width - RADIUS - 2, Math.max(RADIUS + 2, stop.x)),
      y: Math.max(RADIUS + 2, stop.y),
    })
    const delay = (index: number) => `animation-delay:${Math.min(index * 45, 1500)}ms`
    const frames = make("g", {})
    const arrows = make("g", {})
    const badges = make("g", {})
    stops.forEach((stop, index) => {
      const bad = flagged.has(stop.id)
      frames.appendChild(
        make("rect", {
          class: bad ? "frame fade bad" : "frame fade",
          x: stop.x,
          y: stop.y,
          width: Math.max(1, stop.w),
          height: Math.max(1, stop.h),
          rx: 3,
          style: delay(index),
        })
      )
      const next = stops[index + 1]
      if (next) {
        const from = badgeAt(stop)
        const to = badgeAt(next)
        const dx = to.x - from.x
        const dy = to.y - from.y
        const distance = Math.hypot(dx, dy)
        if (distance > RADIUS * 2 + 4) {
          // Bowed to one side, so arrows between neighbours never overlap a row.
          const bow = Math.min(48, distance * 0.2)
          const control = {
            x: (from.x + to.x) / 2 - (dy / distance) * bow,
            y: (from.y + to.y) / 2 + (dx / distance) * bow,
          }
          const toward = (point: { x: number; y: number }, target: typeof control, by: number) => {
            const length = Math.hypot(target.x - point.x, target.y - point.y) || 1
            return {
              x: point.x + ((target.x - point.x) / length) * by,
              y: point.y + ((target.y - point.y) / length) * by,
            }
          }
          const start = toward(from, control, RADIUS + 1)
          const end = toward(to, control, RADIUS + 3)
          const d = `M${start.x},${start.y} Q${control.x},${control.y} ${end.x},${end.y}`
          const back = next.y + next.h <= stop.y - 40
          arrows.appendChild(
            make("path", {
              class: back ? "halo fade" : "halo draw",
              d,
              pathLength: 1,
              style: delay(index),
            })
          )
          arrows.appendChild(
            make("path", {
              class: back ? "seg back fade" : "seg draw",
              d,
              pathLength: 1,
              "marker-end": `url(#${back ? "cg-arrow-back" : "cg-arrow"})`,
              style: delay(index),
            })
          )
        }
      }
      const at = badgeAt(stop)
      const badge = make("g", { class: bad ? "badge bad" : "badge", style: delay(index) })
      badge.appendChild(make("circle", { cx: at.x, cy: at.y, r: RADIUS }))
      const label = make("text", { x: at.x, y: at.y })
      label.textContent = String(index + 1)
      badge.appendChild(label)
      badges.appendChild(badge)
    })
    svg.append(frames, arrows, badges)
    root.append(style, svg)
    doc.documentElement.appendChild(host)
    focusHost = host
  }

  /** Describe a held element and stamp it for the main-world read, which removes the stamp. */
  function describeHeld(elementId: string): PickResult {
    const entry = held.get(elementId)
    if (!entry || !entry.element.isConnected) return null
    const described = describeElement(entry.element, elementId)
    const contrast = described.text ? textContrast(entry.element, win, readColor) : null
    const description = {
      ...described,
      html: elementMarkup(entry.element),
      ...(contrast ? { contrast } : {}),
    }
    const probeToken = newId()
    entry.element.setAttribute(PROBE_ATTRIBUTE, probeToken)
    return { ...description, probeToken }
  }

  /**
   * One pass of pointing at the page: the highlight follows trusted pointer
   * and arrow keys, the page sees none of the clicks, and Escape, a timeout
   * or a newer pass ends it with `null`. `choose` answers what a click or
   * Enter on an element ends the pass with, or `undefined` to keep going.
   */
  function interact<T>({
    hint,
    tone = "pick",
    timeoutMs,
    render,
    choose,
  }: {
    hint: string
    tone?: "pick" | "measure"
    timeoutMs: number
    render: (
      layer: HTMLElement,
      current: Element | null,
      meta?: { pointerY?: number; stack?: { index: number; total: number } }
    ) => void
    choose: (element: Element, shift: boolean, say: (text: string) => void) => T | undefined
  }): Promise<T | null> {
    active?.finish()
    return new Promise<T | null>((resolve) => {
      const { host, root, layer } = overlay()
      // Glides crisply between siblings while pointing.
      layer.classList.add("glide")
      // A bug recording leaves out the clicks the panel's pointing takes.
      host.setAttribute(POINTING_ATTRIBUTE, "1")
      const hud = createHintBar(tone)
      hud.setText(hint)
      root.appendChild(hud.bar)
      const say = (text: string) => hud.setText(text)
      let done = false
      let still = 0
      let pressing = false
      const snapRender = (element: Element | null, instant: boolean) => {
        if (instant) {
          layer.classList.remove("glide")
          render(layer, element, tracker.meta())
          win.clearTimeout(still)
          still = win.setTimeout(() => layer.classList.add("glide"), 90)
        } else {
          render(layer, element, tracker.meta())
        }
      }
      const tracker = createTargetTracker((element, instant) => snapRender(element, instant))
      const swallow = (event: Event) => {
        if (!trusted(event) || forOtherChrome(event)) return
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      const onDown = (event: Event) => {
        if (!trusted(event) || forOtherChrome(event)) return
        swallow(event)
        try {
          win.focus?.()
        } catch {
          // Focus may stay in the side panel, which forwards keys via `sendKey`.
        }
        if ((event as MouseEvent).button === 0) {
          pressing = true
          tracker.onDown(event)
        }
      }
      const onUp = (event: Event) => {
        if (!trusted(event) || forOtherChrome(event)) return
        swallow(event)
        pressing = false
      }
      const onMove = (event: Event) => {
        if (!trusted(event)) return
        hud.dodge((event as MouseEvent).clientY)
        tracker.onMove(event, pressing)
      }
      const decide = (element: Element, shift: boolean) => {
        const result = choose(element, shift, say)
        if (result === undefined) render(layer, tracker.current, tracker.meta())
        else finish(result)
      }
      const onClick = (event: Event) => {
        if (!trusted(event) || forOtherChrome(event)) return
        swallow(event)
        pressing = false
        const element = tracker.resolveClick(event)
        if (element) decide(element, (event as MouseEvent).shiftKey)
      }
      const handleKey = (input: PickerKeyInput): boolean => {
        if (input.isComposing) return false
        if (input.key === "Escape") {
          finish(null)
          return true
        }
        if (
          input.key === "Enter" &&
          !input.metaKey &&
          !input.ctrlKey &&
          !input.altKey &&
          tracker.current
        ) {
          decide(tracker.current, Boolean(input.shiftKey))
          return true
        }
        return tracker.onKey(input)
      }
      const onKey = (event: KeyboardEvent) => {
        if (!trusted(event)) return
        if (handleKey(event)) swallow(event)
      }
      // Scrolling moves the page under the highlight: it follows at once,
      // not a glide behind.
      const onScroll = () => snapRender(tracker.current, true)
      const blocked = ["mousedown", "mouseup", "dblclick", "contextmenu"]
      const listen = (on: boolean) => {
        const method = on ? "addEventListener" : "removeEventListener"
        win[method]("pointerdown", onDown, true)
        win[method]("pointerup", onUp, true)
        win[method]("mousemove", onMove, true)
        win[method]("pointermove", onMove, true)
        win[method]("click", onClick, true)
        win[method]("keydown", onKey as EventListener, true)
        win[method]("scroll", onScroll, true)
        win[method]("resize", onScroll, true)
        for (const type of blocked) win[method](type, swallow, true)
      }
      const timer = win.setTimeout(() => finish(null), timeoutMs)
      function finish(result: T | null) {
        if (done) return
        done = true
        win.clearTimeout(timer)
        win.clearTimeout(still)
        tracker.dispose()
        listen(false)
        host.removeAttribute(POINTING_ATTRIBUTE)
        if (active === handle) active = null
        leaveOverlay({ host, root, layer }, result !== null, () => resolve(result))
      }
      const handle = { finish: () => finish(null), sendKey: handleKey }
      active = handle
      render(layer, null)
      listen(true)
    })
  }

  /**
   * Take a pointing overlay off the page, then answer — two frames after it
   * goes, so the highlight is off the screen before the panel takes the
   * element's screenshot. A pick confirms on the page first (the box turns
   * green and pulses) unless the person asked for less motion.
   */
  function leaveOverlay(
    { host, root, layer }: { host: HTMLElement; root: ShadowRoot; layer: HTMLElement },
    confirm: boolean,
    answer: () => void
  ) {
    const leave = () => {
      host.remove()
      if (typeof win.requestAnimationFrame === "function") {
        const fallback = win.setTimeout(answer, 100)
        win.requestAnimationFrame(() =>
          win.requestAnimationFrame(() => {
            win.clearTimeout(fallback)
            answer()
          })
        )
      } else answer()
    }
    const calm = win.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true
    if (confirm && !calm) {
      layer.classList.remove("glide")
      layer.classList.add("picked")
      root.querySelector(".hint")?.remove()
      win.setTimeout(leave, CONFIRM_MS)
    } else leave()
  }

  function pickMany({
    hint,
    selectedHint,
    doneLabel,
    timeoutMs,
    max,
  }: PickManyOptions): Promise<NonNullable<PickResult>[] | null> {
    active?.finish()
    return new Promise((resolve) => {
      const { host, root, layer } = overlay()
      layer.classList.add("glide")
      host.setAttribute(POINTING_ATTRIBUTE, "1")
      const hud = createHintBar("pick")
      const done = doc.createElement("button")
      done.type = "button"
      done.className = "done"
      done.textContent = doneLabel
      hud.bar.appendChild(done)
      const marks = doc.createElement("div")
      marks.className = "sel-layer"
      root.append(hud.bar, marks)

      const selected: Element[] = []
      /** Each chosen element's outline and number, kept so they animate in once. */
      const drawn = new Map<Element, { frame: HTMLElement; number: HTMLElement }>()
      const candidates: HTMLElement[] = []
      let marquee: { x: number; y: number; width: number; height: number } | null = null
      let down: { x: number; y: number } | null = null
      let suppressClick = false
      let finished = false
      let frame = 0
      let still = 0
      const room = () => Math.max(0, max - selected.length)
      const accept = (element: Element) => pickable(element) === element

      const say = () => {
        hud.setText(
          selected.length > 0 ? selectedHint.replace("{n}", String(selected.length)) : hint,
          selected.length > 0 ? "multi" : "pick"
        )
        done.style.display = selected.length > 0 ? "" : "none"
      }
      const place = (
        node: HTMLElement,
        rect: { left: number; top: number; width: number; height: number }
      ) => {
        node.style.left = `${rect.left}px`
        node.style.top = `${rect.top}px`
        node.style.width = `${Math.max(0, rect.width)}px`
        node.style.height = `${Math.max(0, rect.height)}px`
      }
      const paint = () => {
        frame = 0
        draw(layer, marquee ? null : tracker.current, tracker.meta())
        for (const [element, nodes] of drawn)
          if (!selected.includes(element)) {
            nodes.frame.remove()
            nodes.number.remove()
            drawn.delete(element)
          }
        selected.forEach((element, index) => {
          let nodes = drawn.get(element)
          if (!nodes) {
            const frameNode = doc.createElement("div")
            frameNode.className = "sel"
            const numberNode = doc.createElement("div")
            numberNode.className = "selnum"
            marks.append(frameNode, numberNode)
            nodes = { frame: frameNode, number: numberNode }
            drawn.set(element, nodes)
          }
          const rect = element.getBoundingClientRect()
          place(nodes.frame, rect)
          nodes.number.textContent = String(index + 1)
          const inset = rect.width >= 48 && rect.height >= 24
          nodes.number.style.left = `${Math.max(6, rect.left + (inset ? 2 : 0))}px`
          nodes.number.style.top = `${Math.max(6, rect.top + (inset ? 2 : 0))}px`
          nodes.number.style.transform = inset ? "none" : "translate(-25%,-45%)"
        })
        // What the box being dragged would take.
        const inside = marquee ? elementsInBox(doc, marquee, accept, room()) : []
        const fresh = inside.filter((element) => !selected.includes(element))
        while (candidates.length > fresh.length) candidates.pop()?.remove()
        fresh.forEach((element, index) => {
          let node = candidates[index]
          if (!node) {
            node = doc.createElement("div")
            node.className = "cand"
            marks.appendChild(node)
            candidates.push(node)
          }
          place(node, element.getBoundingClientRect())
        })
        let box = marks.querySelector<HTMLElement>(".marquee")
        if (marquee) {
          if (!box) {
            box = doc.createElement("div")
            box.className = "marquee"
            marks.appendChild(box)
          }
          place(box, {
            left: marquee.x,
            top: marquee.y,
            width: marquee.width,
            height: marquee.height,
          })
        } else box?.remove()
        say()
      }
      const repaint = () => {
        if (frame) return
        frame =
          typeof win.requestAnimationFrame === "function"
            ? win.requestAnimationFrame(paint)
            : (paint(), 0)
      }
      const tracker = createTargetTracker((_element, instant) => {
        if (instant) {
          layer.classList.remove("glide")
          paint()
          win.clearTimeout(still)
          still = win.setTimeout(() => layer.classList.add("glide"), 90)
        } else {
          repaint()
        }
      })
      const toggle = (elements: Element[], on?: boolean) => {
        for (const element of elements) {
          const at = selected.indexOf(element)
          if (at >= 0 && on !== true) selected.splice(at, 1)
          else if (at < 0 && on !== false && room() > 0) selected.push(element)
        }
        paint()
      }

      const swallow = (event: Event) => {
        if (!trusted(event) || forOtherChrome(event)) return
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      const onDown = (event: Event) => {
        // The Done button, in this overlay, answers for itself.
        if (!trusted(event) || forOtherChrome(event) || event.target === host) return
        swallow(event)
        try {
          win.focus?.()
        } catch {
          // Focus may stay in the side panel, which forwards keys via `sendKey`.
        }
        const pointer = event as MouseEvent
        if (pointer.button === 0) {
          down = { x: pointer.clientX, y: pointer.clientY }
          tracker.onDown(event)
        }
      }
      const onMove = (event: Event) => {
        if (!trusted(event)) return
        const pointer = event as MouseEvent
        hud.dodge(pointer.clientY)
        if (down) {
          const width = pointer.clientX - down.x
          const height = pointer.clientY - down.y
          if (marquee || Math.hypot(width, height) > 6) {
            marquee = {
              x: Math.min(down.x, pointer.clientX),
              y: Math.min(down.y, pointer.clientY),
              width: Math.abs(width),
              height: Math.abs(height),
            }
            repaint()
            return
          }
        }
        // Freeze hover target while the primary mouse button is pressed below
        // the marquee threshold so 2–5px click jitter never shifts `current`.
        tracker.onMove(event, down !== null)
      }
      const onUp = (event: Event) => {
        if (!trusted(event) || forOtherChrome(event) || event.target === host) return
        swallow(event)
        if (marquee) {
          const box = marquee
          marquee = null
          const hits = elementsInBox(doc, box, accept, room())
          if (hits.length > 0 || Math.hypot(box.width, box.height) >= EMPTY_DRAG_MIN) {
            // A real drag ends without firing a single-element click.
            suppressClick = true
            tracker.clearDown()
            toggle(hits, true)
          } else {
            // Accidental 7–11px click jitter that enclosed nothing: keep `downTarget`
            // so the ensuing click picks what the user pressed.
            paint()
          }
        }
        down = null
      }
      const onClick = (event: Event) => {
        if (!trusted(event) || forOtherChrome(event) || event.target === host) return
        swallow(event)
        if (suppressClick) {
          suppressClick = false
          tracker.clearDown()
          return
        }
        const element = tracker.resolveClick(event)
        if (!element) return
        const mouse = event as MouseEvent
        if (mouse.altKey) {
          const alike = alikeElements(doc, element, accept, room() + selected.length)
          toggle(alike, !selected.includes(element))
        } else if (mouse.shiftKey || mouse.metaKey || mouse.ctrlKey) toggle([element])
        else {
          if (!selected.includes(element)) toggle([element], true)
          finish(selected)
        }
      }
      const handleKey = (input: PickerKeyInput): boolean => {
        if (input.isComposing) return false
        const bare = !input.metaKey && !input.ctrlKey && !input.altKey
        if (input.key === "Escape") {
          finish(null)
          return true
        }
        if (input.key === "Enter" && bare) {
          if (selected.length === 0 && tracker.current) toggle([tracker.current], true)
          if (selected.length > 0) finish(selected)
          return true
        }
        if ((input.key === "Backspace" || input.key === "Delete") && bare) {
          selected.pop()
          paint()
          return true
        }
        if ((input.code === "Space" || input.key === " ") && bare && tracker.current) {
          // Toggle-select the focused element while stepping with arrows / Tab.
          toggle([tracker.current])
          return true
        }
        if (
          (input.code === "KeyA" || input.key === "a" || input.key === "A") &&
          bare &&
          tracker.current
        ) {
          // Cross-platform WM-safe alternative to Alt/Option-click for selecting all alike.
          const alike = alikeElements(doc, tracker.current, accept, room() + selected.length)
          toggle(alike, !selected.includes(tracker.current))
          return true
        }
        return tracker.onKey(input)
      }
      const onKey = (event: KeyboardEvent) => {
        if (!trusted(event)) return
        if (handleKey(event)) swallow(event)
      }
      done.addEventListener("click", (event) => {
        if (!trusted(event)) return
        event.preventDefault()
        event.stopPropagation()
        if (selected.length > 0) finish(selected)
      })
      const onScroll = () => {
        layer.classList.remove("glide")
        paint()
        win.clearTimeout(still)
        still = win.setTimeout(() => layer.classList.add("glide"), 150)
      }
      const blocked = ["mousedown", "mouseup", "dblclick", "contextmenu"]
      const listen = (on: boolean) => {
        const method = on ? "addEventListener" : "removeEventListener"
        win[method]("pointerdown", onDown, true)
        win[method]("pointerup", onUp, true)
        win[method]("mousemove", onMove, true)
        win[method]("pointermove", onMove, true)
        win[method]("click", onClick, true)
        win[method]("keydown", onKey as EventListener, true)
        win[method]("scroll", onScroll, true)
        win[method]("resize", onScroll, true)
        for (const type of blocked) win[method](type, swallow, true)
      }
      const timer = win.setTimeout(() => finish(selected.length > 0 ? selected : null), timeoutMs)
      function finish(chosen: Element[] | null) {
        if (finished) return
        finished = true
        win.clearTimeout(timer)
        win.clearTimeout(still)
        if (frame && typeof win.cancelAnimationFrame === "function") win.cancelAnimationFrame(frame)
        tracker.dispose()
        listen(false)
        host.removeAttribute(POINTING_ATTRIBUTE)
        if (active === handle) active = null
        const results = chosen
          ? chosen.flatMap((element) => {
              const described = describeHeld(idFor(element))
              return described ? [described] : []
            })
          : null
        const answer = results && results.length > 0 ? results : null
        if (answer) paint()
        leaveOverlay({ host, root, layer }, answer !== null, () => resolve(answer))
      }
      const handle = { finish: () => finish(null), sendKey: handleKey }
      active = handle
      paint()
      listen(true)
    })
  }

  const picker: ElementPicker = {
    pickMany,

    pick({ hint, timeoutMs }) {
      return interact<NonNullable<PickResult>>({
        hint,
        timeoutMs,
        render: (layer, current, meta) => draw(layer, current, meta),
        choose: (element, more) => {
          const described = describeHeld(idFor(element))
          // An element that left the page under the click: keep pointing.
          return (described && more ? { ...described, more } : described) ?? undefined
        },
      })
    },

    measure({ hint, anchorHint, timeoutMs, anchorId }) {
      const preset = anchorId ? held.get(anchorId) : undefined
      let anchor: Element | null = preset?.element.isConnected ? preset.element : null
      return interact<NonNullable<MeasureResult>>({
        hint: anchor ? anchorHint : hint,
        tone: "measure",
        timeoutMs,
        render: (layer, current, meta) =>
          anchor ? drawMeasure(layer, anchor, current) : draw(layer, current, meta),
        choose: (element, more, say) => {
          if (!anchor) {
            anchor = element
            say(anchorHint)
            return undefined
          }
          if (element === anchor) return undefined
          const result = measureBetween(anchor, element)
          return more ? { ...result, more } : result
        },
      })
    },

    adjust({ elementId, hint, labels, timeoutMs }) {
      const entry = held.get(elementId)
      if (!entry || !entry.element.isConnected) return Promise.resolve(null)
      active?.finish()
      const element = entry.element as HTMLElement
      element.scrollIntoView?.({ block: "center", inline: "center" })
      const before = element.getAttribute("style")
      const read = (): AdjustState => {
        const style = win.getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        const sides = (kind: "margin" | "padding"): Sides => [
          px(style.getPropertyValue(`${kind}-top`)),
          px(style.getPropertyValue(`${kind}-right`)),
          px(style.getPropertyValue(`${kind}-bottom`)),
          px(style.getPropertyValue(`${kind}-left`)),
        ]
        // The used width in the element's own box-sizing, so writing it
        // back changes nothing until the person drags.
        return {
          width: px(style.width) || rect.width,
          height: px(style.height) || rect.height,
          margin: sides("margin"),
          padding: sides("padding"),
        }
      }
      const start = read()
      let state = start
      let spacing: AdjustSpacing = "margin"
      let drag: { zone: ResizeZone; x: number; y: number; from: AdjustState } | null = null

      return new Promise<AdjustResult>((resolve) => {
        const { host, root, layer } = overlay()
        host.setAttribute(POINTING_ATTRIBUTE, "1")
        const hud = createHintBar("adjust")
        root.appendChild(hud.bar)
        const render = () => {
          draw(layer, element)
          const rect = element.getBoundingClientRect()
          for (const [x, y] of [
            [rect.right, rect.top + rect.height / 2],
            [rect.left + rect.width / 2, rect.bottom],
            [rect.right, rect.bottom],
          ] as const) {
            const handle = doc.createElement("div")
            handle.className = "handle"
            handle.style.left = `${x}px`
            handle.style.top = `${y}px`
            layer.appendChild(handle)
          }
          hud.setText(`${adjustStatus(state, spacing, labels)} · ${hint}`)
        }
        const show = (next: AdjustState) => {
          state = next
          const changes = adjustChanges(start, state)
          for (const property of ["width", "height", "margin", "padding"]) {
            const value = changes[property]
            if (value) element.style.setProperty(property, value, "important")
          }
          render()
        }
        const swallow = (event: Event) => {
          event.preventDefault()
          event.stopImmediatePropagation()
        }
        const onDown = (event: Event) => {
          if (!trusted(event) || forOtherChrome(event)) return
          swallow(event)
          try {
            win.focus?.()
          } catch {
            // Focus may stay in the side panel, which forwards keys via `sendKey`.
          }
          const pointer = event as PointerEvent
          const zone = resizeZone(element.getBoundingClientRect(), pointer.clientX, pointer.clientY)
          drag = zone ? { zone, x: pointer.clientX, y: pointer.clientY, from: state } : null
        }
        const onMove = (event: Event) => {
          if (!trusted(event)) return
          const pointer = event as PointerEvent
          hud.dodge(pointer.clientY)
          if (!drag) return
          swallow(event)
          show({
            ...state,
            ...resize(drag.from, drag.zone, pointer.clientX - drag.x, pointer.clientY - drag.y),
          })
        }
        const onUp = (event: Event) => {
          if (!trusted(event)) return
          swallow(event)
          drag = null
        }
        const handleKey = (input: PickerKeyInput): boolean => {
          if (input.isComposing) return false
          const noCmd = !input.metaKey && !input.ctrlKey
          if (input.key === "Escape") {
            finish(false)
            return true
          }
          if (input.key === "Enter" && noCmd && !input.altKey) {
            finish(true)
            return true
          }
          if (noCmd && (input.code === "KeyP" || input.key === "p" || input.key === "P")) {
            // `code === "KeyP"` works even under macOS Option+P (`π`) or active IME.
            spacing = spacing === "margin" ? "padding" : "margin"
            render()
            return true
          }
          if (noCmd && isNudgeKey(input.key)) {
            show(
              nudge(state, input.key, {
                spacing,
                shrink: Boolean(input.altKey),
                big: Boolean(input.shiftKey),
              })
            )
            return true
          }
          return false
        }
        const onKey = (event: KeyboardEvent) => {
          if (!trusted(event)) return
          if (handleKey(event)) swallow(event)
        }
        const onScroll = () => render()
        const listeners: [string, EventListener][] = [
          ["pointerdown", onDown],
          ["pointermove", onMove],
          ["pointerup", onUp],
          ["keydown", onKey as EventListener],
          ["scroll", onScroll],
          ["resize", onScroll],
          // The page sees none of the presses that drag its element.
          ...["mousedown", "mouseup", "click", "dblclick", "contextmenu"].map(
            (type): [string, EventListener] => [
              type,
              (event: Event) => {
                if (trusted(event) && !forOtherChrome(event)) swallow(event)
              },
            ]
          ),
        ]
        let done = false
        // Running out of time keeps what was done: nothing was wrong with it.
        const timer = win.setTimeout(() => finish(true), timeoutMs)
        function finish(keep: boolean) {
          if (done) return
          done = true
          win.clearTimeout(timer)
          for (const [type, listener] of listeners) win.removeEventListener(type, listener, true)
          host.remove()
          if (active === handle) active = null
          const changes = keep && element.isConnected ? adjustChanges(start, state) : null
          if (changes && Object.keys(changes).length > 0) {
            // Left showing; the panel previews it again with the pick's other
            // edits, and reverting puts back what the page had before any.
            entry!.applied = true
          } else if (before === null) element.removeAttribute("style")
          else element.setAttribute("style", before)
          resolve(changes)
        }
        const handle = { finish: () => finish(false), keep: () => finish(true), sendKey: handleKey }
        active = handle
        render()
        for (const [type, listener] of listeners) win.addEventListener(type, listener, true)
      })
    },

    finishAdjust() {
      if (!active?.keep) return false
      active.keep()
      return true
    },

    sendKey(input) {
      return active?.sendKey ? active.sendKey(input) : false
    },

    showMeasurement(fromId, toId) {
      const from = held.get(fromId)?.element
      const to = held.get(toId)?.element
      if (!from?.isConnected || !to?.isConnected) return null
      from.scrollIntoView?.({ block: "center", inline: "center" })
      const { host, layer } = overlay()
      drawMeasure(layer, from, to)
      win.setTimeout(() => host.remove(), 2_000)
      return measureBetween(from, to)
    },

    cancel() {
      if (!active) return false
      active.finish()
      return true
    },

    apply(elementId, edits) {
      const entry = held.get(elementId)
      if (!entry || !entry.element.isConnected) return false
      revert(elementId)
      const clean = sanitizeEdits(edits)
      const target = entry.element as HTMLElement
      for (const [property, value] of Object.entries(clean.styles)) {
        target.style?.setProperty(property, value, "important")
      }
      if (clean.text !== undefined && entry.text !== null) target.textContent = clean.text
      entry.applied = Object.keys(clean.styles).length > 0 || clean.text !== undefined
      return true
    },

    revert,

    locate(elementId, flash = true) {
      const entry = held.get(elementId)
      if (!entry || !entry.element.isConnected) return null
      entry.element.scrollIntoView?.({ block: "center", inline: "center" })
      const rect = entry.element.getBoundingClientRect()
      if (flash) {
        const { host, layer } = overlay()
        layer.classList.add("flash")
        draw(layer, entry.element)
        win.setTimeout(() => host.remove(), 1_200)
      }
      return {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        dpr: win.devicePixelRatio || 1,
      }
    },

    boxes(elementIds) {
      const boxes: ElementBox[] = []
      for (const id of elementIds.slice(0, 100)) {
        const entry = held.get(id)
        if (!entry || !entry.element.isConnected) continue
        const rect = entry.element.getBoundingClientRect()
        boxes.push({
          x: rect.left + win.scrollX,
          y: rect.top + win.scrollY,
          width: rect.width,
          height: rect.height,
        })
      }
      return boxes
    },

    probe(elementId) {
      const entry = held.get(elementId)
      if (!entry || !entry.element.isConnected) return null
      const token = newId()
      entry.element.setAttribute(PROBE_ATTRIBUTE, token)
      return token
    },

    describe: describeHeld,

    audit: () => auditDocument(doc, idFor),

    tokens: () => collectDesignTokens(doc),

    seo: () => checkSeo(doc),

    layout: () => checkLayout(doc, idFor),

    focusOrder() {
      const { check, order } = checkFocusOrder(doc, idFor)
      focusStops = order.map((stop) => stop.elementId)
      focusFlagged = new Set(
        check.issues.flatMap((issue) => (issue.elementId ? [issue.elementId] : []))
      )
      drawFocusOrder(focusStops, focusFlagged)
      return check
    },

    showFocusOrder(show) {
      if (!show) {
        focusHost?.remove()
        focusHost = null
        return true
      }
      if (focusStops.length === 0) return false
      drawFocusOrder(focusStops, focusFlagged)
      return focusHost !== null
    },

    editText(hint) {
      if (editing) return false
      active?.finish()
      const { host, root } = overlay()
      // The page becomes editable as a whole; the hint is not part of it.
      host.setAttribute("contenteditable", "false")
      const hud = createHintBar("text")
      hud.setText(hint)
      root.appendChild(hud.bar)
      editing = { session: startTextEditing(doc), host }
      return true
    },

    isEditingText: () => editing !== null,

    stopEditingText(keep) {
      if (!editing) return []
      const { session, host } = editing
      editing = null
      host.remove()
      return session.stop(keep)
    },

    release(elementIds) {
      for (const id of elementIds ?? [...held.keys()]) {
        revert(id)
        const entry = held.get(id)
        entry?.element.removeAttribute(PROBE_ATTRIBUTE)
        held.delete(id)
      }
    },
  }
  win.__cogniaPicker = picker
  return picker
}
