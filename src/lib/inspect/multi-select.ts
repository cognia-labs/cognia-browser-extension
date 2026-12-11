/**
 * Choosing several elements at once (VisBug, Figma): everything worth
 * picking inside a box dragged over the page, and every element that looks
 * like one already chosen.
 *
 * "Worth picking" is what a person points at — a control, a heading, a
 * paragraph, an image, a run of words — not the wrappers around them, and
 * never the inside of something already chosen: a box over a button takes
 * the button, not its label and icon besides.
 */
import type { ElementBox } from "./element-context"

const MEANINGFUL = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "label",
  "summary",
  "[role=button]",
  "[role=link]",
  "[role=tab]",
  "[role=checkbox]",
  "[role=switch]",
  "[role=menuitem]",
  "img",
  "svg",
  "video",
  "canvas",
  "picture",
  "iframe",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "li",
  "td",
  "th",
  "blockquote",
  "pre",
  "figcaption",
].join(",")

/** Interactive or atomic controls whose inner spans/icons belong to the control. */
const ATOMIC_CONTROL = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[role=button]",
  "[role=link]",
  "[role=tab]",
  "[role=checkbox]",
  "[role=switch]",
  "[role=menuitem]",
  "img",
  "svg",
  "video",
  "canvas",
  "picture",
  "iframe",
].join(",")

/** Subpixel rounding tolerance for marquee edges (kept tight so small gaps do not bleed). */
const SLACK = 1

/** Whether `element` is an interactive or atomic leaf control (button, link, input, svg, img...). */
export function isAtomicControl(element: Element): boolean {
  return element.matches(ATOMIC_CONTROL)
}

/** Whether `element` is an internal drawing primitive inside an `<svg>`. */
export function isSvgChild(element: Element): boolean {
  return element instanceof SVGElement && element.tagName.toLowerCase() !== "svg"
}

/** Promote an SVG internal (`<path>`, `<g>`, etc.) to its enclosing `<svg>`. */
export function promoteSvg(element: Element): Element {
  return isSvgChild(element) ? (element.closest("svg") ?? element) : element
}

/** A control, a heading, a paragraph, an image, or anything with words of its own. */
export function isMeaningful(element: Element): boolean {
  if (element.matches(MEANINGFUL)) return true
  for (const child of element.childNodes)
    if (child.nodeType === 3 && (child.textContent ?? "").trim()) return true
  return false
}

function visibleBox(element: Element): DOMRect | null {
  const rect = element.getBoundingClientRect()
  return rect.width >= 2 && rect.height >= 2 ? rect : null
}

function fitsInBox(rect: DOMRect, box: ElementBox, slack: number): boolean {
  return (
    rect.left >= box.x - slack &&
    rect.top >= box.y - slack &&
    rect.right <= box.x + box.width + slack &&
    rect.bottom <= box.y + box.height + slack
  )
}

/**
 * Everything worth picking that lies wholly inside `box` (viewport CSS
 * pixels), outermost first in document order; `accept` leaves out what may
 * not be picked, such as the extension's own chrome.
 *
 * Tight containers (`padding <= SLACK`, e.g., `<li>`, `<td>`, `<label>`, or a
 * wrapper with text separators like `A / B`) do not swallow their tightly
 * spaced child controls via slack or wrapper-level containment.
 */
export function elementsInBox(
  doc: Document,
  box: ElementBox,
  accept: (element: Element) => boolean,
  limit = Infinity
): Element[] {
  if (!doc.body || box.width < 1 || box.height < 1) return []
  const candidates: { element: Element; rect: DOMRect; strict: boolean; atomic: boolean }[] = []
  for (const element of doc.body.querySelectorAll("*")) {
    // Parts of a drawing are the drawing.
    if (isSvgChild(element)) continue
    if (!accept(element) || !isMeaningful(element)) continue
    const rect = visibleBox(element)
    if (!rect) continue
    const strict = fitsInBox(rect, box, 0)
    if (!strict && !fitsInBox(rect, box, SLACK)) continue
    candidates.push({ element, rect, strict, atomic: element.matches(ATOMIC_CONTROL) })
  }

  const inside: Element[] = []
  for (let i = 0; i < candidates.length; i++) {
    if (inside.length >= limit) break
    const current = candidates[i]!
    // Inside something already taken: that is what was meant.
    if (inside.some((outer) => outer.contains(current.element))) continue
    // A non-atomic wrapper (e.g. `<li>`, `<td>`, `<label>`, or text-separator
    // `<div>`) must not swallow inner meaningful children when it only matched
    // via edge SLACK, or when it wraps multiple distinct controls / an input.
    if (!current.atomic) {
      let strictChildren = 0
      let controlChildren = 0
      for (let j = i + 1; j < candidates.length; j++) {
        const child = candidates[j]!
        if (!current.element.contains(child.element)) continue
        if (child.strict) strictChildren++
        if (child.atomic) controlChildren++
      }
      if (!current.strict && strictChildren > 0) continue
      if (controlChildren >= 2) continue
      if (current.element.tagName.toLowerCase() === "label" && controlChildren >= 1) continue
    }
    inside.push(current.element)
  }
  return inside
}

function classSet(element: Element): string {
  return [...element.classList].sort().join(" ")
}

/**
 * The elements that look like `element` — the same tag and the same classes,
 * in any order — itself included, in document order. An element with no
 * class matches others of its tag with none, under the same kind of parent.
 */
export function alikeElements(
  doc: Document,
  element: Element,
  accept: (element: Element) => boolean,
  limit = Infinity
): Element[] {
  const base = promoteSvg(element)
  const classes = classSet(base)
  const parentTag = base.parentElement?.tagName
  const alike: Element[] = []
  for (const candidate of doc.querySelectorAll(base.tagName)) {
    if (alike.length >= limit) break
    if (candidate !== base) {
      if (isSvgChild(candidate)) continue
      if (classSet(candidate) !== classes) continue
      if (!classes && candidate.parentElement?.tagName !== parentTag) continue
      if (!accept(candidate) || !visibleBox(candidate)) continue
    }
    alike.push(candidate)
  }
  return alike
}
