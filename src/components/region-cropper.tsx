import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { Button, Input, Label } from "@cognia/plugin-ui"

import type { BrowserApi } from "@ext/src/lib/browser-api"
import { regionInImagePixels } from "@ext/src/lib/panel/screenshots"

export interface RegionCropperProps {
  api: BrowserApi
  /** The visible-area capture, as a data URL. */
  src: string
  onCancel: () => void
  /** The chosen rectangle, in the capture's own pixels. */
  onConfirm: (rect: { x: number; y: number; width: number; height: number }) => void
}

type Drag = { x: number; y: number; width: number; height: number }
/** Normalized percentage bounds (0..100) for keyboard/numeric editing (U15). */
type PctRect = { left: number; top: number; width: number; height: number }

const clampPct = (value: number, min: number, max: number) => {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

type FieldKey = keyof PctRect

/**
 * Pick a region of a visible-area screenshot by dragging over it or using the
 * keyboard (ADR-0228 §3, U15).
 *
 * The drag is measured on the scaled-down preview and mapped to the capture's
 * own pixels, so the crop is exact at any panel width and device pixel ratio.
 * Keyboard users can adjust bounds with arrow keys / Shift+arrows on the
 * preview, type exact percentages, or choose the explicit whole-image button.
 */
export function RegionCropper({ api, src, onCancel, onConfirm }: RegionCropperProps) {
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [pct, setPct] = useState<PctRect | null>(null)
  /** Raw text draft while editing a numeric bound so Backspace never snaps mid-edit (U15). */
  const [editingField, setEditingField] = useState<{ key: FieldKey; raw: string } | null>(null)
  const [dragging, setDragging] = useState(false)

  const dimensions = () => {
    const image = imageRef.current
    const natural = {
      width: image?.naturalWidth || 1,
      height: image?.naturalHeight || 1,
    }
    const shown = {
      width: image?.clientWidth || natural.width,
      height: image?.clientHeight || natural.height,
    }
    return { natural, shown }
  }

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(Math.max(0, event.clientX - bounds.left), bounds.width),
      y: Math.min(Math.max(0, event.clientY - bounds.top), bounds.height),
    }
  }

  const confirmWhole = () => {
    const image = imageRef.current
    if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) return
    onConfirm({ x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight })
  }

  const confirm = () => {
    const image = imageRef.current
    if (!image) return
    const { natural, shown } = dimensions()
    if (pct) {
      const x = Math.min(
        natural.width - 1,
        Math.max(0, Math.round((pct.left / 100) * natural.width))
      )
      const y = Math.min(
        natural.height - 1,
        Math.max(0, Math.round((pct.top / 100) * natural.height))
      )
      const width = Math.max(
        1,
        Math.min(natural.width - x, Math.round((pct.width / 100) * natural.width))
      )
      const height = Math.max(
        1,
        Math.min(natural.height - y, Math.round((pct.height / 100) * natural.height))
      )
      onConfirm({ x, y, width, height })
      return
    }
    const chosen = drag && Math.abs(drag.width) >= 4 && Math.abs(drag.height) >= 4 ? drag : null
    onConfirm(
      chosen
        ? regionInImagePixels(chosen, shown, natural)
        : { x: 0, y: 0, width: natural.width, height: natural.height }
    )
  }

  const hasMeaningfulDrag = drag !== null && Math.abs(drag.width) >= 4 && Math.abs(drag.height) >= 4

  const currentPct = (): PctRect => {
    if (pct) return pct
    if (hasMeaningfulDrag && drag) {
      const { shown } = dimensions()
      const left = clampPct(
        (Math.min(drag.x, drag.x + drag.width) / (shown.width || 1)) * 100,
        0,
        99
      )
      const top = clampPct(
        (Math.min(drag.y, drag.y + drag.height) / (shown.height || 1)) * 100,
        0,
        99
      )
      const width = clampPct((Math.abs(drag.width) / (shown.width || 1)) * 100, 1, 100 - left)
      const height = clampPct((Math.abs(drag.height) / (shown.height || 1)) * 100, 1, 100 - top)
      return { left, top, width, height }
    }
    return { left: 0, top: 0, width: 100, height: 100 }
  }

  const updatePct = (patch: Partial<PctRect>) => {
    const base = currentPct()
    const left = clampPct(patch.left ?? base.left, 0, 99)
    const top = clampPct(patch.top ?? base.top, 0, 99)
    const width = clampPct(patch.width ?? base.width, 1, 100 - left)
    const height = clampPct(patch.height ?? base.height, 1, 100 - top)
    setDrag(null)
    setPct({ left, top, width, height })
  }

  const onFieldChange = (key: FieldKey, raw: string) => {
    setEditingField({ key, raw })
    const trimmed = raw.trim()
    if (trimmed === "") return
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) return
    updatePct({ [key]: parsed })
  }

  const onFieldBlur = (key: FieldKey) => {
    if (!editingField || editingField.key !== key) return
    const trimmed = editingField.raw.trim()
    setEditingField(null)
    if (trimmed === "") return
    const parsed = Number(trimmed)
    if (Number.isFinite(parsed)) updatePct({ [key]: parsed })
  }

  const onSurfaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter") {
      event.preventDefault()
      confirm()
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      onCancel()
      return
    }
    const step = event.altKey ? 1 : 5
    const delta: readonly [number, number] | null =
      event.key === "ArrowLeft"
        ? [-step, 0]
        : event.key === "ArrowRight"
          ? [step, 0]
          : event.key === "ArrowUp"
            ? [0, -step]
            : event.key === "ArrowDown"
              ? [0, step]
              : null
    if (!delta) return
    event.preventDefault()
    const [dx, dy] = delta
    // First keyboard arrow starts from a visible centered 50%×50% crop box even
    // after a stray <4px pointer click so moving immediately adjusts a sub-region.
    const base =
      pct ?? (hasMeaningfulDrag ? currentPct() : { left: 25, top: 25, width: 50, height: 50 })
    setEditingField(null)
    if (event.shiftKey) {
      updatePct({
        left: base.left,
        top: base.top,
        width: base.width + dx,
        height: base.height + dy,
      })
    } else {
      const nextLeft = clampPct(base.left + dx, 0, 100 - base.width)
      const nextTop = clampPct(base.top + dy, 0, 100 - base.height)
      updatePct({ left: nextLeft, top: nextTop, width: base.width, height: base.height })
    }
  }

  const dragBox = drag
    ? {
        left: Math.min(drag.x, drag.x + drag.width),
        top: Math.min(drag.y, drag.y + drag.height),
        width: Math.abs(drag.width),
        height: Math.abs(drag.height),
      }
    : null
  const fields = currentPct()
  const fieldValue = (key: FieldKey) =>
    editingField?.key === key ? editingField.raw : String(fields[key])

  return (
    <div className="space-y-2" data-testid="region-cropper">
      <p className="text-[11px] text-muted-foreground">{api.message("attachRegionHint")}</p>
      <div
        role="application"
        tabIndex={0}
        aria-label={api.message("attachRegionSurface")}
        className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-control border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onKeyDown={onSurfaceKeyDown}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture?.(event.pointerId)
          const start = point(event)
          setPct(null)
          setDrag({ ...start, width: 0, height: 0 })
          setDragging(true)
        }}
        onPointerMove={(event) => {
          if (!dragging) return
          const current = point(event)
          setDrag((previous) =>
            previous
              ? {
                  ...previous,
                  width: current.x - previous.x,
                  height: current.y - previous.y,
                }
              : previous
          )
        }}
        onPointerUp={() => setDragging(false)}
        data-testid="region-surface"
      >
        <img
          ref={imageRef}
          src={src}
          alt={api.message("attachRegionAlt")}
          className="block w-full"
          draggable={false}
        />
        {pct ? (
          <div
            className="pointer-events-none absolute border-2 border-primary bg-primary/10"
            style={{
              left: `${pct.left}%`,
              top: `${pct.top}%`,
              width: `${pct.width}%`,
              height: `${pct.height}%`,
            }}
            data-testid="region-box"
          />
        ) : dragBox ? (
          <div
            className="pointer-events-none absolute border-2 border-primary bg-primary/10"
            style={{
              left: dragBox.left,
              top: dragBox.top,
              width: dragBox.width,
              height: dragBox.height,
            }}
            data-testid="region-box"
          />
        ) : null}
      </div>
      <div className="grid grid-cols-4 gap-1.5" data-testid="region-bounds">
        <div className="space-y-0.5">
          <Label htmlFor="cognia-region-x" className="text-[10px] text-muted-foreground">
            {api.message("attachRegionLeft")}
          </Label>
          <Input
            id="cognia-region-x"
            type="number"
            min={0}
            max={99}
            value={fieldValue("left")}
            onChange={(event) => onFieldChange("left", event.target.value)}
            onBlur={() => onFieldBlur("left")}
            className="h-6 px-1.5 text-[11px]"
            data-testid="region-x"
          />
        </div>
        <div className="space-y-0.5">
          <Label htmlFor="cognia-region-y" className="text-[10px] text-muted-foreground">
            {api.message("attachRegionTop")}
          </Label>
          <Input
            id="cognia-region-y"
            type="number"
            min={0}
            max={99}
            value={fieldValue("top")}
            onChange={(event) => onFieldChange("top", event.target.value)}
            onBlur={() => onFieldBlur("top")}
            className="h-6 px-1.5 text-[11px]"
            data-testid="region-y"
          />
        </div>
        <div className="space-y-0.5">
          <Label htmlFor="cognia-region-w" className="text-[10px] text-muted-foreground">
            {api.message("attachRegionWidth")}
          </Label>
          <Input
            id="cognia-region-w"
            type="number"
            min={1}
            max={100 - fields.left}
            value={fieldValue("width")}
            onChange={(event) => onFieldChange("width", event.target.value)}
            onBlur={() => onFieldBlur("width")}
            className="h-6 px-1.5 text-[11px]"
            data-testid="region-w"
          />
        </div>
        <div className="space-y-0.5">
          <Label htmlFor="cognia-region-h" className="text-[10px] text-muted-foreground">
            {api.message("attachRegionHeight")}
          </Label>
          <Input
            id="cognia-region-h"
            type="number"
            min={1}
            max={100 - fields.top}
            value={fieldValue("height")}
            onChange={(event) => onFieldChange("height", event.target.value)}
            onBlur={() => onFieldBlur("height")}
            className="h-6 px-1.5 text-[11px]"
            data-testid="region-h"
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={confirm} data-testid="region-confirm">
          {api.message("attachRegionConfirm")}
        </Button>
        <Button size="sm" variant="outline" onClick={confirmWhole} data-testid="region-whole">
          {api.message("attachRegionWhole")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} data-testid="region-cancel">
          {api.message("cancel")}
        </Button>
      </div>
    </div>
  )
}
