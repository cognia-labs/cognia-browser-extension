/**
 * 2D spatial element navigation for keyboard-assisted picking (`↑ ↓ ← →`).
 *
 * Moves across the rendered page by screen geometry rather than DOM sibling
 * chains, so pressing `↓` on a leaf button jumps cleanly to the next row or
 * card below, and pressing `→` crosses wrapper boundaries between closely
 * spaced columns. Hierarchy stepping (parent / child / stacked layers) stays
 * on dedicated keys (`Tab`, `[` / `]`).
 */
import { isAtomicControl, isMeaningful, isSvgChild } from "./multi-select"

export type SpatialDirection = "up" | "down" | "left" | "right"

interface Rect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

const EDGE_EPS = 2

function isVisible(win: Window, element: Element, rect: Rect): boolean {
  if (rect.width < 2 || rect.height < 2) return false
  if (
    rect.bottom < -win.innerHeight ||
    rect.top > win.innerHeight * 2 ||
    rect.right < -win.innerWidth ||
    rect.left > win.innerWidth * 2
  ) {
    return false
  }
  const style = win.getComputedStyle?.(element)
  if (style) {
    if (style.display === "none" || style.visibility === "hidden") return false
    if (Number.parseFloat(style.opacity) === 0) return false
  }
  return true
}

/**
 * Score `to` as a spatial target in `dir` from `from`; lower is better,
 * `null` means `to` does not lie in that direction.
 */
function directionalScore(from: Rect, to: Rect, dir: SpatialDirection): number | null {
  const fromCx = from.left + from.width / 2
  const fromCy = from.top + from.height / 2
  const toCx = to.left + to.width / 2
  const toCy = to.top + to.height / 2

  let primaryGap: number
  let crossGap: number
  let crossCenterDelta: number
  let overlapPenalty = 0

  if (dir === "right" || dir === "left") {
    const strictlyAhead =
      dir === "right" ? to.left >= from.right - EDGE_EPS : to.right <= from.left + EDGE_EPS
    const centerAdvance = dir === "right" ? toCx - fromCx : fromCx - toCx
    const leadingAdvance = dir === "right" ? to.left - from.left : from.right - to.right
    if (!strictlyAhead) {
      if (centerAdvance <= EDGE_EPS || leadingAdvance <= EDGE_EPS) return null
      overlapPenalty = 40
    }
    primaryGap =
      dir === "right" ? Math.max(0, to.left - from.right) : Math.max(0, from.left - to.right)
    const overlapY = Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top)
    crossGap =
      overlapY > 0
        ? 0
        : to.top >= from.bottom
          ? to.top - from.bottom
          : Math.max(0, from.top - to.bottom)
    crossCenterDelta = Math.abs(toCy - fromCy)
  } else {
    const strictlyAhead =
      dir === "down" ? to.top >= from.bottom - EDGE_EPS : to.bottom <= from.top + EDGE_EPS
    const centerAdvance = dir === "down" ? toCy - fromCy : fromCy - toCy
    const leadingAdvance = dir === "down" ? to.top - from.top : from.bottom - to.bottom
    if (!strictlyAhead) {
      if (centerAdvance <= EDGE_EPS || leadingAdvance <= EDGE_EPS) return null
      overlapPenalty = 40
    }
    primaryGap =
      dir === "down" ? Math.max(0, to.top - from.bottom) : Math.max(0, from.top - to.bottom)
    const overlapX = Math.min(from.right, to.right) - Math.max(from.left, to.left)
    crossGap =
      overlapX > 0
        ? 0
        : to.left >= from.right
          ? to.left - from.right
          : Math.max(0, from.left - to.right)
    crossCenterDelta = Math.abs(toCx - fromCx)
  }

  // Strongly favor candidates aligned on the cross axis (same row/column)
  // while still letting arrows cross cleanly into an offset region below/above.
  return primaryGap + crossGap * 2.5 + crossCenterDelta * 0.15 + overlapPenalty
}

/** Whether `element` is inside a different atomic control (e.g. an icon inside another button). */
function insideOtherAtomic(element: Element, current: Element): boolean {
  let node = element.parentElement
  while (node && node !== element.ownerDocument.body) {
    if (node === current || node.contains(current)) return false
    if (isAtomicControl(node)) return true
    node = node.parentElement
  }
  return false
}

const CONTAINER_TAGS = new Set([
  "SECTION",
  "ARTICLE",
  "ASIDE",
  "HEADER",
  "FOOTER",
  "NAV",
  "MAIN",
  "FORM",
  "UL",
  "OL",
  "LI",
  "DIV",
  "FIELDSET",
  "TABLE",
  "TR",
  "TD",
  "TH",
])

/**
 * Find the nearest pickable element in `dir` from `current` on screen.
 *
 * - Excludes `current`, its descendants, and its ancestors (those belong to
 *   hierarchy keys `[` / `]` / `Tab`).
 * - When starting from a control/leaf, navigates across meaningful controls,
 *   headings, copy, and list/table items without stopping on empty wrappers or
 *   sub-elements inside another button.
 * - When starting from a container block (e.g. a `<section>` or card `<div>`
 *   selected via `Tab` / `[`), also considers comparable disjoint container
 *   blocks so pressing `↓`/`→` moves smoothly from section to section.
 */
export function findSpatialNeighbor(
  win: Window,
  doc: Document,
  current: Element,
  dir: SpatialDirection,
  accept: (element: Element) => boolean
): Element | null {
  if (!doc.body) return null
  const from = current.getBoundingClientRect()
  if (from.width <= 0 || from.height <= 0) return null

  const currentIsContainer =
    current.children.length > 0 && !isAtomicControl(current) && !isMeaningful(current)
  const currentTag = current.tagName

  let best: Element | null = null
  let bestScore = Infinity

  for (const candidate of doc.body.querySelectorAll("*")) {
    if (candidate === current) continue
    if (isSvgChild(candidate)) continue
    if (current.contains(candidate) || candidate.contains(current)) continue
    if (!accept(candidate)) continue

    const meaningful = isMeaningful(candidate)
    const atomic = isAtomicControl(candidate)
    const isContainerBlock =
      currentIsContainer && candidate.children.length > 0 && CONTAINER_TAGS.has(candidate.tagName)

    if (!meaningful && !isContainerBlock) continue
    // Never land on a span/icon inside another button when jumping laterally;
    // the button itself is the spatial stop (and `]`/`Shift+Tab` drills inside).
    if (!currentIsContainer && insideOtherAtomic(candidate, current)) continue

    const rect = candidate.getBoundingClientRect()
    if (!isVisible(win, candidate, rect)) continue

    let score = directionalScore(from, rect, dir)
    if (score === null) continue

    // Small granularity bias so container-mode stays on sibling sections/cards
    // and leaf-mode prefers atomic controls/leaves over multi-control wrappers.
    if (currentIsContainer) {
      if (isContainerBlock && candidate.tagName === currentTag) score -= 14
      else if (isContainerBlock) score -= 8
    } else if (!atomic && candidate.children.length > 0) {
      // Slight penalty on non-atomic containers (e.g. `<li>` wrapping buttons)
      // so arrows land on the controls inside unless no control is equally close.
      score += 6
    }

    if (score < bestScore) {
      bestScore = score
      best = candidate
    }
  }

  return best
}
