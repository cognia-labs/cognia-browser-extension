/** @jest-environment <rootDir>/testing/jsdom-environment.cjs */
import { alikeElements, elementsInBox, isMeaningful } from "./multi-select"

/** Lay elements out by hand: jsdom lays out nothing. */
function layOut(boxes: Record<string, [number, number, number, number]>) {
  for (const [selector, [x, y, width, height]] of Object.entries(boxes))
    for (const element of document.querySelectorAll(selector))
      element.getBoundingClientRect = () =>
        ({ left: x, top: y, width, height, right: x + width, bottom: y + height }) as DOMRect
}

const everything = () => true

beforeEach(() => {
  document.body.innerHTML = `
    <div id="card">
      <h2 id="title">Pro</h2>
      <button id="buy" class="btn primary"><span id="label">Buy</span></button>
      <button id="later" class="primary btn">Later</button>
      <button id="plain">Plain</button>
      <div id="wrap"><img id="pic" /></div>
    </div>
    <button id="far" class="btn primary">Far</button>`
  layOut({
    "*": [0, 0, 0, 0],
    "#card": [0, 0, 400, 300],
    "#title": [10, 10, 100, 30],
    "#buy": [10, 50, 80, 30],
    "#label": [20, 55, 30, 20],
    "#later": [100, 50, 80, 30],
    "#plain": [200, 50, 80, 30],
    "#wrap": [10, 100, 100, 100],
    "#pic": [10, 100, 100, 100],
    "#far": [10, 900, 80, 30],
  })
})

describe("isMeaningful", () => {
  it("takes controls, headings, images and words, not bare wrappers", () => {
    expect(isMeaningful(document.getElementById("buy")!)).toBe(true)
    expect(isMeaningful(document.getElementById("title")!)).toBe(true)
    expect(isMeaningful(document.getElementById("pic")!)).toBe(true)
    expect(isMeaningful(document.getElementById("label")!)).toBe(true)
    expect(isMeaningful(document.getElementById("wrap")!)).toBe(false)
  })
})

describe("elementsInBox", () => {
  it("takes what lies wholly inside, outermost only, in document order", () => {
    const inside = elementsInBox(document, { x: 0, y: 0, width: 190, height: 90 }, everything)
    // The button, not the label inside it; not the one only half in the box.
    expect(inside.map((element) => element.id)).toEqual(["title", "buy", "later"])
  })

  it("leaves out what may not be picked, and stops at the room left", () => {
    const inside = elementsInBox(
      document,
      { x: 0, y: 0, width: 400, height: 300 },
      (element) => element.id !== "title",
      2
    )
    expect(inside.map((element) => element.id)).toEqual(["buy", "later"])
  })

  it("takes nothing for a box with no size", () => {
    expect(elementsInBox(document, { x: 5, y: 5, width: 0, height: 10 }, everything)).toEqual([])
  })

  it("does not swallow tightly packed children into a tight wrapper or text-separated container", () => {
    document.body.innerHTML = `
      <ul>
        <li id="row">
          <button id="a">A</button>
          <button id="b">B</button>
        </li>
      </ul>
      <div id="crumbs"><a id="home" href="/">Home</a> / <a id="docs" href="/docs">Docs</a></div>
      <label id="lbl">Email <input id="inp" /></label>`
    layOut({
      "*": [0, 0, 0, 0],
      "#row": [8, 8, 108, 28],
      "#a": [10, 10, 50, 24],
      "#b": [62, 10, 50, 24],
      "#crumbs": [10, 50, 120, 20],
      "#home": [10, 50, 50, 20],
      "#docs": [70, 50, 60, 20],
      "#lbl": [10, 90, 140, 26],
      "#inp": [50, 91, 99, 24],
    })
    // Dragging tightly around A and B selects both buttons instead of letting `li` swallow them.
    expect(
      elementsInBox(document, { x: 10, y: 10, width: 102, height: 24 }, everything).map((e) => e.id)
    ).toEqual(["a", "b"])
    // Dragging tightly around B across the 2px gap does not pull in A.
    expect(
      elementsInBox(document, { x: 62, y: 10, width: 50, height: 24 }, everything).map((e) => e.id)
    ).toEqual(["b"])
    // Text-separated inline controls (`Home / Docs`) pick the controls, not the wrapper.
    expect(
      elementsInBox(document, { x: 10, y: 50, width: 120, height: 20 }, everything).map((e) => e.id)
    ).toEqual(["home", "docs"])
    // Dragging around `<label>` containing `<input>` selects `<input>` when tightly matched.
    expect(
      elementsInBox(document, { x: 10, y: 90, width: 140, height: 26 }, everything).map((e) => e.id)
    ).toEqual(["inp"])
  })
})

describe("alikeElements", () => {
  it("finds the same tag with the same classes, in any order, anywhere on the page", () => {
    const alike = alikeElements(document, document.getElementById("buy")!, everything)
    expect(alike.map((element) => element.id)).toEqual(["buy", "later", "far"])
  })

  it("matches classless elements under the same kind of parent", () => {
    const alike = alikeElements(document, document.getElementById("plain")!, everything)
    expect(alike.map((element) => element.id)).toEqual(["plain"])
  })

  it("promotes an SVG child primitive to its enclosing svg instead of matching unrelated paths", () => {
    document.body.innerHTML = `
      <div id="icons">
        <button><svg id="i1" class="ico"><path id="p1" /></svg></button>
        <button><svg id="i2" class="ico"><path id="p2" /></svg></button>
        <div class="chart"><svg id="other"><path id="p3" /></svg></div>
      </div>`
    layOut({
      "*": [0, 0, 0, 0],
      "#i1": [0, 0, 16, 16],
      "#p1": [2, 2, 12, 12],
      "#i2": [20, 0, 16, 16],
      "#p2": [22, 2, 12, 12],
      "#other": [40, 0, 40, 40],
      "#p3": [42, 2, 36, 36],
    })
    const alike = alikeElements(document, document.getElementById("p1")!, everything)
    expect(alike.map((element) => element.id)).toEqual(["i1", "i2"])
  })
})
