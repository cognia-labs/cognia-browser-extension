import { useState, type KeyboardEvent, type PointerEvent } from "react"
import { Button, Input } from "@cognia/plugin-ui"
import { ArrowUpRightIcon, CircleDotIcon, PencilIcon, SquareIcon, Undo2Icon } from "lucide-react"

import type { BrowserApi } from "@ext/src/lib/browser-api"
import {
  ANNOTATION_COLORS,
  ANNOTATION_TOOLS,
  MAX_MARKER_NOTE,
  MAX_SHAPES,
  arrowHead,
  clamp01,
  isMarker,
  isMeaningful,
  nextMarker,
  renumber,
  strokeWidth,
  thinStroke,
  type AnnotationColor,
  type AnnotationTool,
  type Point,
  type Shape,
} from "@ext/src/lib/panel/annotations"

export interface ImageAnnotatorProps {
  api: BrowserApi
  /** The screenshot as taken, as a data URL; marks are drawn over it. */
  src: string
  /** Marks from an earlier pass, to carry on from. */
  initial: readonly Shape[]
  /** While the marks are being burned into the image. */
  saving: boolean
  onCancel: () => void
  onConfirm: (shapes: Shape[]) => void
}

/** A `switch` with literal keys, so the locale coverage test can see them. */
function toolLabel(tool: AnnotationTool, message: (key: string) => string): string {
  switch (tool) {
    case "box":
      return message("annotateToolBox")
    case "arrow":
      return message("annotateToolArrow")
    case "pen":
      return message("annotateToolPen")
    case "marker":
      return message("annotateToolMarker")
  }
}

const TOOL_ICONS = {
  box: SquareIcon,
  arrow: ArrowUpRightIcon,
  pen: PencilIcon,
  marker: CircleDotIcon,
} as const

/** Before the image says its own size; only the aspect of the preview depends on it. */
const FALLBACK_SIZE = { width: 1000, height: 625 }

function ShapeView({
  shape,
  size,
  index,
}: {
  shape: Shape
  size: { width: number; height: number }
  index?: number
}) {
  const line = strokeWidth(size)
  const at = (point: Point) => ({ x: point.x * size.width, y: point.y * size.height })
  const testId = index === undefined ? "annotate-draft" : `annotate-shape-${index}`
  const stroke = {
    stroke: shape.color,
    strokeWidth: line,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  }
  switch (shape.kind) {
    case "box": {
      const a = at(shape.from)
      const b = at(shape.to)
      return (
        <rect
          x={Math.min(a.x, b.x)}
          y={Math.min(a.y, b.y)}
          width={Math.abs(b.x - a.x)}
          height={Math.abs(b.y - a.y)}
          {...stroke}
          data-testid={testId}
        />
      )
    }
    case "arrow": {
      const a = at(shape.from)
      const b = at(shape.to)
      const [left, right] = arrowHead(a, b, line * 4 + 8)
      return (
        <path
          d={`M${a.x} ${a.y}L${b.x} ${b.y}M${left.x} ${left.y}L${b.x} ${b.y}L${right.x} ${right.y}`}
          {...stroke}
          data-testid={testId}
        />
      )
    }
    case "pen":
      return (
        <polyline
          points={shape.points
            .map(at)
            .map((point) => `${point.x},${point.y}`)
            .join(" ")}
          {...stroke}
          data-testid={testId}
        />
      )
    case "marker": {
      const centre = at(shape.at)
      const radius = line * 3.5 + 4
      return (
        <g data-testid={testId}>
          <circle
            cx={centre.x}
            cy={centre.y}
            r={radius}
            fill={shape.color}
            stroke="#ffffff"
            strokeWidth={Math.max(1, line / 2)}
          />
          <text
            x={centre.x}
            y={centre.y + radius * 0.05}
            fill="#ffffff"
            fontSize={Math.round(radius * 1.15)}
            fontWeight={700}
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            {shape.n}
          </text>
        </g>
      )
    }
  }
}

/**
 * Mark up a screenshot before it is sent (Jam): boxes, arrows, freehand and
 * numbered markers, each marker with a note that travels as text.
 *
 * Marks are drawn in the image's own pixels over the preview, so what is seen
 * here is what is burned into the attachment. Undo takes back the last mark;
 * a marker removed from the list renumbers the rest, so the numbers the agent
 * reads always run 1, 2, 3.
 */
function shapeBounds(shape: Shape): { minX: number; maxX: number; minY: number; maxY: number } {
  switch (shape.kind) {
    case "marker":
      return { minX: shape.at.x, maxX: shape.at.x, minY: shape.at.y, maxY: shape.at.y }
    case "box":
    case "arrow":
      return {
        minX: Math.min(shape.from.x, shape.to.x),
        maxX: Math.max(shape.from.x, shape.to.x),
        minY: Math.min(shape.from.y, shape.to.y),
        maxY: Math.max(shape.from.y, shape.to.y),
      }
    case "pen": {
      const xs = shape.points.map((p) => p.x)
      const ys = shape.points.map((p) => p.y)
      return {
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
      }
    }
  }
}

/**
 * Translate a shape by `(dx, dy)` while clamping the group delta against the
 * canvas bounds so hitting an edge slides cleanly without squashing the shape (U15).
 */
function moveShape(shape: Shape, dx: number, dy: number): Shape {
  const b = shapeBounds(shape)
  const clampedDx = Math.min(1 - b.maxX, Math.max(-b.minX, dx))
  const clampedDy = Math.min(1 - b.maxY, Math.max(-b.minY, dy))
  const shift = (p: Point): Point => ({ x: clamp01(p.x + clampedDx), y: clamp01(p.y + clampedDy) })
  switch (shape.kind) {
    case "marker":
      return { ...shape, at: shift(shape.at) }
    case "box":
    case "arrow":
      return { ...shape, from: shift(shape.from), to: shift(shape.to) }
    case "pen":
      return { ...shape, points: shape.points.map(shift) }
  }
}

const MIN_SHAPE_SPAN = 0.02

function resizeShape(shape: Shape, dx: number, dy: number): Shape {
  if (shape.kind === "box") {
    const nextX = clamp01(shape.to.x + dx)
    const nextY = clamp01(shape.to.y + dy)
    return {
      ...shape,
      to: {
        x: Math.abs(nextX - shape.from.x) >= MIN_SHAPE_SPAN ? nextX : shape.to.x,
        y: Math.abs(nextY - shape.from.y) >= MIN_SHAPE_SPAN ? nextY : shape.to.y,
      },
    }
  }
  if (shape.kind === "arrow") {
    const next = { x: clamp01(shape.to.x + dx), y: clamp01(shape.to.y + dy) }
    const dist = Math.hypot(next.x - shape.from.x, next.y - shape.from.y)
    return dist >= MIN_SHAPE_SPAN ? { ...shape, to: next } : shape
  }
  return moveShape(shape, dx, dy)
}

export function ImageAnnotator({
  api,
  src,
  initial,
  saving,
  onCancel,
  onConfirm,
}: ImageAnnotatorProps) {
  const [shapes, setShapes] = useState<Shape[]>(() => [...initial])
  const [tool, setTool] = useState<AnnotationTool>("box")
  const [color, setColor] = useState<AnnotationColor>(ANNOTATION_COLORS[0])
  const [draft, setDraft] = useState<Shape | null>(null)
  const [size, setSize] = useState(FALLBACK_SIZE)
  /** Keyboard reticle and active shape index for pointer-free placement & editing (U15). */
  const [cursor, setCursor] = useState<Point>({ x: 0.5, y: 0.5 })
  const [keyboardMode, setKeyboardMode] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const full = shapes.length >= MAX_SHAPES

  const placeAtCursor = () => {
    if (full || saving) return
    let created: Shape
    if (tool === "marker") {
      created = { kind: "marker", color, at: cursor, n: nextMarker(shapes), note: "" }
    } else if (tool === "box") {
      created = {
        kind: "box",
        color,
        from: { x: clamp01(cursor.x - 0.1), y: clamp01(cursor.y - 0.1) },
        to: { x: clamp01(cursor.x + 0.1), y: clamp01(cursor.y + 0.1) },
      }
    } else if (tool === "arrow") {
      created = {
        kind: "arrow",
        color,
        from: { x: clamp01(cursor.x - 0.08), y: clamp01(cursor.y + 0.06) },
        to: { x: clamp01(cursor.x + 0.08), y: clamp01(cursor.y - 0.06) },
      }
    } else {
      created = {
        kind: "pen",
        color,
        points: [
          { x: clamp01(cursor.x - 0.08), y: cursor.y },
          { x: cursor.x, y: clamp01(cursor.y - 0.04) },
          { x: clamp01(cursor.x + 0.08), y: cursor.y },
        ],
      }
    }
    const nextIndex = shapes.length
    setKeyboardMode(true)
    setShapes((current) => (current.length >= MAX_SHAPES ? current : [...current, created]))
    setSelectedIndex(nextIndex)
  }

  const cycleSelection = (step = 1) => {
    if (shapes.length === 0) {
      setSelectedIndex(null)
      return
    }
    setKeyboardMode(true)
    setSelectedIndex((prev) => {
      if (prev === null) return step > 0 ? 0 : shapes.length - 1
      return (prev + step + shapes.length) % shapes.length
    })
  }

  const onSurfaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (saving) return
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      if (selectedIndex !== null) setSelectedIndex(null)
      else placeAtCursor()
      return
    }
    if (event.key === "[" || event.key === "]") {
      event.preventDefault()
      cycleSelection(event.key === "]" ? 1 : -1)
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      setDraft(null)
      setSelectedIndex(null)
      return
    }
    if (
      event.key === "Backspace" ||
      event.key === "Delete" ||
      ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z")
    ) {
      if (shapes.length === 0) return
      event.preventDefault()
      const removeAt =
        selectedIndex !== null && selectedIndex < shapes.length ? selectedIndex : shapes.length - 1
      const nextLen = shapes.length - 1
      setShapes((current) => renumber(current.filter((_, idx) => idx !== removeAt)))
      setSelectedIndex(
        nextLen <= 0 ? null : selectedIndex === null ? null : Math.min(selectedIndex, nextLen - 1)
      )
      return
    }
    const step = event.altKey ? 0.01 : 0.05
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
    setKeyboardMode(true)
    const [dx, dy] = delta
    if (selectedIndex !== null && selectedIndex < shapes.length) {
      const targetIndex = selectedIndex
      setShapes((current) =>
        current.map((shape, idx) =>
          idx === targetIndex
            ? event.shiftKey
              ? resizeShape(shape, dx, dy)
              : moveShape(shape, dx, dy)
            : shape
        )
      )
    } else {
      setCursor((prev) => ({ x: clamp01(prev.x + dx), y: clamp01(prev.y + dy) }))
    }
  }

  const point = (event: PointerEvent<HTMLDivElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return {
      x: clamp01((event.clientX - bounds.left) / (bounds.width || 1)),
      y: clamp01((event.clientY - bounds.top) / (bounds.height || 1)),
    }
  }

  const onDown = (event: PointerEvent<HTMLDivElement>) => {
    if (full || saving) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const at = point(event)
    if (tool === "marker") {
      setShapes((current) => [
        ...current,
        { kind: "marker", color, at, n: nextMarker(current), note: "" },
      ])
      return
    }
    setDraft(
      tool === "pen"
        ? { kind: "pen", color, points: [at] }
        : { kind: tool, color, from: at, to: at }
    )
  }

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draft) return
    const at = point(event)
    setDraft((current) => {
      if (!current) return current
      if (current.kind === "pen") return { ...current, points: [...current.points, at] }
      if (current.kind === "box" || current.kind === "arrow") return { ...current, to: at }
      return current
    })
  }

  const onUp = () => {
    if (!draft) return
    const done = draft.kind === "pen" ? { ...draft, points: thinStroke(draft.points) } : draft
    setDraft(null)
    if (isMeaningful(done, size)) setShapes((current) => [...current, done])
  }

  const markers = shapes.filter(isMarker)

  return (
    <div className="space-y-2" data-testid="annotator">
      <p className="text-[11px] text-muted-foreground">{api.message("annotateHint")}</p>
      <div className="flex flex-wrap items-center gap-1">
        {ANNOTATION_TOOLS.map((entry) => {
          const Icon = TOOL_ICONS[entry]
          return (
            <Button
              key={entry}
              size="sm"
              variant={tool === entry ? "default" : "outline"}
              className="h-6 w-6 p-0"
              onClick={() => setTool(entry)}
              aria-label={toolLabel(entry, api.message)}
              aria-pressed={tool === entry}
              title={toolLabel(entry, api.message)}
              data-testid={`annotate-tool-${entry}`}
            >
              <Icon className="size-3.5" aria-hidden="true" />
            </Button>
          )
        })}
        <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
        {ANNOTATION_COLORS.map((entry, index) => (
          <button
            key={entry}
            type="button"
            className={`h-5 w-5 rounded-full border-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring ${color === entry ? "border-foreground" : "border-transparent"}`}
            style={{ background: entry }}
            onClick={() => setColor(entry)}
            aria-label={api.message("annotateColor", [entry])}
            aria-pressed={color === entry}
            data-testid={`annotate-color-${index}`}
          />
        ))}
        <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-[11px]"
          disabled={full || saving}
          onClick={placeAtCursor}
          data-testid="annotate-place"
        >
          {api.message("annotatePlace")}
        </Button>
        {shapes.length > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            disabled={saving}
            onClick={() => cycleSelection(1)}
            data-testid="annotate-select-next"
          >
            {api.message("annotateSelectMark")}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          className="h-6 w-6 p-0"
          disabled={shapes.length === 0}
          onClick={() => {
            setShapes((current) => renumber(current.slice(0, -1)))
            setSelectedIndex(null)
          }}
          aria-label={api.message("annotateUndo")}
          title={api.message("annotateUndo")}
          data-testid="annotate-undo"
        >
          <Undo2Icon className="size-3.5" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          disabled={shapes.length === 0}
          onClick={() => {
            setShapes([])
            setSelectedIndex(null)
          }}
          data-testid="annotate-clear"
        >
          {api.message("annotateClear")}
        </Button>
      </div>
      <div
        role="application"
        tabIndex={0}
        aria-label={api.message("annotateSurface")}
        className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-control border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onFocus={() => setKeyboardMode(true)}
        onKeyDown={onSurfaceKeyDown}
        onPointerDown={(event) => {
          setKeyboardMode(false)
          setSelectedIndex(null)
          onDown(event)
        }}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => setDraft(null)}
        data-testid="annotate-surface"
      >
        <img
          src={src}
          alt={api.message("annotateAlt")}
          className="block w-full"
          draggable={false}
          onLoad={(event) => {
            const image = event.currentTarget
            if (image.naturalWidth > 0 && image.naturalHeight > 0)
              setSize({ width: image.naturalWidth, height: image.naturalHeight })
          }}
        />
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={`0 0 ${size.width} ${size.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {shapes.map((shape, index) => (
            <ShapeView key={index} shape={shape} size={size} index={index} />
          ))}
          {draft ? <ShapeView shape={draft} size={size} /> : null}
          {selectedIndex !== null && shapes[selectedIndex]
            ? (() => {
                const b = shapeBounds(shapes[selectedIndex]!)
                const pad = Math.max(6, strokeWidth(size) * 2)
                return (
                  <rect
                    x={Math.max(0, b.minX * size.width - pad)}
                    y={Math.max(0, b.minY * size.height - pad)}
                    width={Math.max(pad * 2, (b.maxX - b.minX) * size.width + pad * 2)}
                    height={Math.max(pad * 2, (b.maxY - b.minY) * size.height + pad * 2)}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth={Math.max(2, strokeWidth(size) * 0.75)}
                    strokeDasharray="6 4"
                    data-testid="annotate-selected"
                  />
                )
              })()
            : null}
          {keyboardMode && selectedIndex === null ? (
            <g data-testid="annotate-cursor">
              <circle
                cx={cursor.x * size.width}
                cy={cursor.y * size.height}
                r={Math.max(8, strokeWidth(size) * 2.5)}
                fill="none"
                stroke="#2563eb"
                strokeWidth={Math.max(2, strokeWidth(size) * 0.75)}
              />
            </g>
          ) : null}
        </svg>
      </div>
      {full ? (
        <p className="text-[11px] text-muted-foreground" data-testid="annotate-full">
          {api.message("annotateFull")}
        </p>
      ) : null}
      {markers.length > 0 ? (
        <ol className="space-y-1" data-testid="annotate-notes">
          {markers.map((marker) => (
            <li key={marker.n} className="flex items-center gap-1.5">
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                style={{ background: marker.color }}
                aria-hidden="true"
              >
                {marker.n}
              </span>
              <Input
                value={marker.note}
                maxLength={MAX_MARKER_NOTE}
                placeholder={api.message("annotateNotePlaceholder")}
                aria-label={api.message("annotateNoteLabel", [String(marker.n)])}
                onChange={(event) => {
                  const note = event.target.value
                  setShapes((current) =>
                    current.map((shape) =>
                      isMarker(shape) && shape.n === marker.n ? { ...shape, note } : shape
                    )
                  )
                }}
                className="h-6 px-1.5 text-[11px]"
                data-testid={`annotate-note-${marker.n}`}
              />
              <Button
                size="sm"
                variant="ghost"
                className="h-6 shrink-0 px-1.5 text-[10px]"
                onClick={() => {
                  setShapes((current) =>
                    renumber(current.filter((shape) => !(isMarker(shape) && shape.n === marker.n)))
                  )
                  setSelectedIndex(null)
                }}
                aria-label={api.message("annotateRemoveMarker", [String(marker.n)])}
                data-testid={`annotate-remove-${marker.n}`}
              >
                {api.message("remove")}
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={saving}
          onClick={() => onConfirm(shapes)}
          data-testid="annotate-confirm"
        >
          {saving ? api.message("annotateSaving") : api.message("annotateConfirm")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={saving}
          onClick={onCancel}
          data-testid="annotate-cancel"
        >
          {api.message("cancel")}
        </Button>
      </div>
    </div>
  )
}
