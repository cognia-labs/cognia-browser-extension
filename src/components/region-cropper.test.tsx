/** @jest-environment <rootDir>/testing/jsdom-environment.cjs */
import { fireEvent, render, screen } from "@testing-library/react"

import type { BrowserApi } from "@ext/src/lib/browser-api"

import { RegionCropper } from "./region-cropper"

const api = { message: (key: string) => key } as unknown as BrowserApi

function sized(element: HTMLElement, width: number, height: number) {
  element.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
}

function setup() {
  const onConfirm = jest.fn()
  const onCancel = jest.fn()
  render(
    <RegionCropper
      api={api}
      src="data:image/png;base64,AA=="
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
  const surface = screen.getByTestId("region-surface")
  sized(surface, 200, 100)
  const image = surface.querySelector("img")!
  Object.defineProperty(image, "naturalWidth", { value: 800 })
  Object.defineProperty(image, "naturalHeight", { value: 400 })
  Object.defineProperty(image, "clientWidth", { value: 200 })
  Object.defineProperty(image, "clientHeight", { value: 100 })
  return { surface, onConfirm, onCancel }
}

describe("RegionCropper", () => {
  it("maps a drag on the preview to the capture's pixels", () => {
    const { surface, onConfirm } = setup()
    fireEvent.pointerDown(surface, { clientX: 20, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(surface, { clientX: 120, clientY: 60, pointerId: 1 })
    fireEvent.pointerUp(surface, { pointerId: 1 })
    expect(screen.getByTestId("region-box")).toHaveStyle({
      left: "20px",
      top: "10px",
      width: "100px",
      height: "50px",
    })
    fireEvent.click(screen.getByTestId("region-confirm"))
    expect(onConfirm).toHaveBeenCalledWith({
      x: 80,
      y: 40,
      width: 400,
      height: 200,
    })
  })

  it("takes the whole capture when nothing was dragged, and cancels", () => {
    const { onConfirm, onCancel } = setup()
    fireEvent.click(screen.getByTestId("region-confirm"))
    expect(onConfirm).toHaveBeenCalledWith({
      x: 0,
      y: 0,
      width: 800,
      height: 400,
    })
    fireEvent.click(screen.getByTestId("region-cancel"))
    expect(onCancel).toHaveBeenCalled()
  })

  it("supports keyboard-only cropping via arrow keys, numeric bounds, and whole-image button (U15)", () => {
    const { surface, onConfirm } = setup()
    // Arrow keys move/resize from centered 50%x50% box, Enter confirms exact pixel rect.
    fireEvent.keyDown(surface, { key: "ArrowRight" }) // left: 30, top: 25, w: 50, h: 50
    fireEvent.keyDown(surface, { key: "ArrowDown", shiftKey: true }) // h: 55
    fireEvent.keyDown(surface, { key: "Enter" })
    expect(onConfirm).toHaveBeenLastCalledWith({
      x: 240,
      y: 100,
      width: 400,
      height: 220,
    })

    // Numeric percentage inputs define exact bounds without a pointer.
    fireEvent.change(screen.getByTestId("region-x"), { target: { value: "10" } })
    fireEvent.change(screen.getByTestId("region-y"), { target: { value: "25" } })
    fireEvent.change(screen.getByTestId("region-w"), { target: { value: "50" } })
    fireEvent.change(screen.getByTestId("region-h"), { target: { value: "50" } })
    fireEvent.click(screen.getByTestId("region-confirm"))
    expect(onConfirm).toHaveBeenLastCalledWith({
      x: 80,
      y: 100,
      width: 400,
      height: 200,
    })

    // Explicit whole-image button selects full capture regardless of prior crop.
    fireEvent.click(screen.getByTestId("region-whole"))
    expect(onConfirm).toHaveBeenLastCalledWith({
      x: 0,
      y: 0,
      width: 800,
      height: 400,
    })
  })

  it("handles clearing numeric bounds, stray pointer clicks, and small images without NaN or overflow (U15)", () => {
    const { surface, onConfirm } = setup()
    // Stray 0px click must not lock arrow keys at 100% bounds.
    fireEvent.pointerDown(surface, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerUp(surface, { pointerId: 1 })
    fireEvent.keyDown(surface, { key: "ArrowRight" })
    fireEvent.keyDown(surface, { key: "Enter" })
    expect(onConfirm).toHaveBeenLastCalledWith({ x: 240, y: 100, width: 400, height: 200 })

    // Clearing width input temporarily leaves "" without snapping to 1 or emitting NaN.
    const wInput = screen.getByTestId("region-w")
    fireEvent.change(wInput, { target: { value: "" } })
    expect(wInput).toHaveValue(null)
    fireEvent.change(wInput, { target: { value: "40" } })
    fireEvent.blur(wInput)
    fireEvent.click(screen.getByTestId("region-confirm"))
    const last = onConfirm.mock.calls.at(-1)![0] as {
      x: number
      y: number
      width: number
      height: number
    }
    expect(Number.isFinite(last.x) && Number.isFinite(last.width)).toBe(true)
    expect(last.width).toBe(320)
  })
})
