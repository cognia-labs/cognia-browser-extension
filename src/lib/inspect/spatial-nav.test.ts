/** @jest-environment <rootDir>/testing/jsdom-environment.cjs */
import { findSpatialNeighbor } from "./spatial-nav"

function layOut(boxes: Record<string, [number, number, number, number]>) {
  for (const [selector, [x, y, width, height]] of Object.entries(boxes)) {
    for (const element of document.querySelectorAll(selector)) {
      element.getBoundingClientRect = () =>
        ({ left: x, top: y, width, height, right: x + width, bottom: y + height }) as DOMRect
    }
  }
}

const acceptAll = () => true

describe("findSpatialNeighbor", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1000, configurable: true })
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true })
  })

  it("moves across tight 2px rows, across wrapper columns, and vertically into the next card", () => {
    document.body.innerHTML = `
      <section id="top-card">
        <div id="col-1">
          <button id="a">A</button>
          <button id="b"><span id="b-span">B</span></button>
        </div>
        <div id="col-2">
          <button id="c">C</button>
        </div>
      </section>
      <section id="bottom-card">
        <h2 id="next-heading">Next</h2>
        <button id="next-btn">Go</button>
      </section>`
    layOut({
      "*": [0, 0, 0, 0],
      "#top-card": [10, 10, 400, 60],
      "#col-1": [12, 12, 110, 30],
      "#a": [12, 12, 50, 24],
      "#b": [64, 12, 50, 24],
      "#b-span": [70, 14, 20, 18],
      "#col-2": [140, 12, 60, 30],
      "#c": [140, 12, 50, 24],
      "#bottom-card": [10, 100, 400, 100],
      "#next-heading": [20, 110, 120, 24],
      "#next-btn": [20, 144, 80, 28],
    })

    const a = document.getElementById("a")!
    const b = document.getElementById("b")!
    const c = document.getElementById("c")!
    const heading = document.getElementById("next-heading")!

    // Tight 2px gap right: A -> B (not B's inner span!).
    expect(findSpatialNeighbor(window, document, a, "right", acceptAll)).toBe(b)
    // Across separate wrapper divs: B -> C.
    expect(findSpatialNeighbor(window, document, b, "right", acceptAll)).toBe(c)
    // Left back to A.
    expect(findSpatialNeighbor(window, document, b, "left", acceptAll)).toBe(a)
    // Down from leaf button A crosses into the card below!
    expect(findSpatialNeighbor(window, document, a, "down", acceptAll)).toBe(heading)
    // Up from next-heading (centerX=80) lands on B (centerX=89), directly above its center!
    expect(findSpatialNeighbor(window, document, heading, "up", acceptAll)).toBe(b)
  })

  it("jumps from section to section when starting from a container block", () => {
    document.body.innerHTML = `
      <section id="s1"><h2>One</h2><button id="b1">B1</button></section>
      <section id="s2"><h2>Two</h2><button id="b2">B2</button></section>`
    layOut({
      "*": [0, 0, 0, 0],
      "#s1": [10, 10, 300, 80],
      "#s1 h2": [20, 20, 100, 20],
      "#b1": [20, 50, 60, 24],
      "#s2": [10, 110, 300, 80],
      "#s2 h2": [20, 120, 100, 20],
      "#b2": [20, 150, 60, 24],
    })

    const s1 = document.getElementById("s1")!
    const s2 = document.getElementById("s2")!
    expect(findSpatialNeighbor(window, document, s1, "down", acceptAll)).toBe(s2)
    expect(findSpatialNeighbor(window, document, s2, "up", acceptAll)).toBe(s1)
  })
})
