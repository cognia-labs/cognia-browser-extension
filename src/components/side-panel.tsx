import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type {
  BrowserAttachmentRefV1,
  BrowserCaptureMode,
  BrowserContextLimits,
  BrowserContextSubmissionSummaryV1,
  BrowserImageContextV1,
  BrowserLinkContextV1,
  BrowserPageContextV1,
  BrowserSubmissionStatus,
} from "@cognia/companion-client"
import {
  BROWSER_ATTACHMENT_MEDIA_TYPES,
  BROWSER_CONTEXT_LIMITS,
  companionRetryAfterMs,
  isTerminalBrowserSubmissionStatus,
  resolveBrowserContextLimits,
} from "@cognia/companion-client"
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Textarea,
  cn,
  useCopy,
} from "@cognia/plugin-ui"
import {
  ArchiveIcon,
  CameraIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  HistoryIcon,
  MousePointer2Icon,
  PanelLeftIcon,
  PencilLineIcon,
  RefreshCwIcon,
  RulerIcon,
  ScanLineIcon,
  ScanTextIcon,
  Settings2Icon,
  SendIcon,
  SquareMousePointerIcon,
  Trash2Icon,
} from "lucide-react"

import {
  ActivityStrip,
  CollapsibleCard,
  PanelSection,
  ToolTile,
} from "@ext/src/components/panel-section"
import { applyAppearance, isAppliedAppearance } from "@ext/src/lib/appearance/apply-appearance"
import {
  AttachmentUploadError,
  base64ToBytes,
  uploadAttachment,
} from "@ext/src/lib/attachment-upload"
import {
  SESSION_KEYS,
  STORAGE_KEYS,
  type BrowserApi,
  type PanelPort,
  type TabRef,
} from "@ext/src/lib/browser-api"
import {
  CAPTURE_HANDOFFS_KEY,
  CAPTURE_REQUEST_TTL_MS,
  isFreshCaptureRequest,
  type CaptureRequest,
  type QuickActionId,
} from "@ext/src/lib/capture/capture-request"
import { isYouTubeWatchUrl } from "@ext/src/lib/capture/youtube-transcript"
import { normalizeCaptureUrl } from "@ext/src/lib/capture/normalize-url"
import { clearDeviceKey } from "@ext/src/lib/device-key"
import { DESIGN_OVERLAY_MAX_BYTES, VIEWPORT_PRESETS } from "@ext/src/lib/inspect/design-overlay"
import { buildDevReport, type DevReport } from "@ext/src/lib/inspect/dev-report"
import type {
  ElementBox,
  ElementDescription,
  PickedElement,
} from "@ext/src/lib/inspect/element-context"
import {
  MAX_PICKS,
  inspectionMarkdown,
  promptForClipboard,
  exportFileName,
  exportMarkdown,
  withInspection,
} from "@ext/src/lib/inspect/inspect-markdown"
import type { A11yIssue } from "@ext/src/lib/inspect/a11y-audit"
import type { LayoutIssue } from "@ext/src/lib/inspect/layout-check"
import type { FocusIssue } from "@ext/src/lib/inspect/focus-order"
import type { ToolbarAction, ToolbarState } from "@ext/src/lib/inspect/page-toolbar"
import { designDiffMarkdown, type DesignDiff } from "@ext/src/lib/inspect/design-diff"
import { comparePicks, comparisonMarkdown } from "@ext/src/lib/inspect/pick-compare"
import { PickComparisonCard } from "@ext/src/components/pick-comparison"
import {
  cleanMock,
  mocksMarkdown,
  type MockHits,
  type RequestMock,
} from "@ext/src/lib/inspect/request-mocks"
import {
  NO_INSIGHTS,
  insightSections,
  insightsForTab,
  onPage,
  type InsightKind,
  type PageInsights,
} from "@ext/src/lib/inspect/insights"
import {
  MAX_MEASUREMENTS,
  measurementsMarkdown,
  type Measurement,
  type MeasureResult,
} from "@ext/src/lib/inspect/measure"
import { sanitizeEdits } from "@ext/src/lib/inspect/style-edits"
import { textChangesMarkdown, type TextChange } from "@ext/src/lib/inspect/text-edits"
import { annotationsMarkdown, type Shape } from "@ext/src/lib/panel/annotations"
import {
  captureKeyOf,
  isEmptyDraft,
  mergeDraftWithEdits,
  parseDraft,
  parseDraftEdits,
  type DraftEdits,
  type PanelDraft,
} from "@ext/src/lib/panel/drafts"
import {
  buildPageContext,
  checkPages,
  contextContentBytes,
  editableText,
  toCapturedPage,
  withoutUnsupported,
} from "@ext/src/lib/panel/page-context"
import { evidenceBundle } from "@ext/src/lib/panel/evidence-bundle"
import { quickActionInstruction } from "@ext/src/lib/panel/quick-actions"
import {
  isPendingForOwner,
  pairingOwnerOf,
  parsePendingSubmission,
  serializePendingSubmission,
  submissionDigest,
  type PendingSubmission,
} from "@ext/src/lib/panel/submission-identity"
import {
  captureFullPage,
  captureVisible,
  elementCrop,
  fileNameFromUrl,
  screenshotAttachment,
  sniffMediaType,
  type PendingAttachment,
} from "@ext/src/lib/panel/screenshots"
import { usePanelView } from "@ext/src/lib/panel/panel-view"
import { usePreferences } from "@ext/src/lib/panel/use-stored-value"
import { PANEL_DENSITIES, isBlockedUrl, isPanelDensity } from "@ext/src/lib/preferences"
import {
  createHostClient,
  pairWithHost,
  restoreSigner,
  type HostClient,
  type PairOutcome,
  type PairingRecord,
} from "@ext/src/lib/client"
import {
  APPEARANCE_OVERRIDES,
  LOCAL_CAPTURE_CAPABILITY,
  STALE_CATALOGUE_CODES,
  STATUSES_WITH_A_REASON,
  appearanceOverrideMessage,
  captureModeFor,
  hasFeature,
  initialTargetParams,
  isAppearanceOverride,
  isCompatible,
  panelStateForError,
  pollIntervalFor,
  preferredModeFor,
  selectedTargetId,
  stopFailureMessage,
  submitFailureMessage,
  targetLabel,
  targetParamsSatisfied,
  targetsForWorkspace,
  type AppearanceOverride,
  type CapturedPage,
  type CaptureScope,
  type PanelState,
} from "@ext/src/lib/panel-state"
import { AgentControl } from "./agent-control"
import { AgentSettings } from "./agent-settings"
import { AttachmentsBar, type AttachAction } from "./attachments-bar"
import { CaptureEditor } from "./capture-editor"
import { CapturePreview } from "./capture-preview"
import { ExtensionSettings } from "./extension-settings"
import { PanelShell } from "./panel-shell"
import { SiteAccess } from "./site-access"
import { EvidenceExport } from "./evidence-export"
import { ExtraPages } from "./extra-pages"
import { ImageAnnotator } from "./image-annotator"
import { Measurements } from "./measurements"
import { PageAudit, ruleTitle, type AuditAction } from "./page-audit"
import { layoutRuleTitle } from "./layout-result"
import { focusRuleTitle } from "./focus-result"
import { rulesFromMocks } from "@ext/src/lib/network-rules/rules"
import { NetworkRules } from "./network-rules"
import { Recordings } from "./recordings"
import { RequestMocks } from "./request-mocks"
import { PageTools, type OverlaySettings, type PageToolAction } from "./page-tools"
import { PairScreen } from "./pair-screen"
import { PickedElements, type PickAction } from "./picked-elements"
import { PromptTools } from "./prompt-tools"
import { RecentList } from "./recent-list"
import { RegionCropper } from "./region-cropper"
import { SiteQuestions } from "./site-questions"
import { TextChanges } from "./text-changes"

export interface SidePanelProps {
  api: BrowserApi
  /** Test seam. Defaults to the real network client. */
  makeClient?: typeof createHostClient
  now?: () => number
}

type CaptureFollowUp =
  | { kind: "pick" }
  | { kind: "measure" }
  | { kind: "text" }
  | { kind: "quick-action"; action: QuickActionId }
  | { kind: "instruction"; text: string }
  | { kind: "attach-image"; url: string }

interface CaptureIntent {
  expectedUrl?: string
  followUp?: CaptureFollowUp
  targetView?: "send" | "inspect"
}

type CaptureAccessRequest = {
  scope: CaptureScope
  link?: BrowserLinkContextV1
  image?: BrowserImageContextV1
  followUp?: CaptureFollowUp
  targetView?: "send" | "inspect"
  createdAt: number
} & (
  | { kind: "identify"; tabId?: number; expectedUrl?: string }
  | { kind: "site"; tabId: number; origin: string; expectedUrl: string }
)

/**
 * The default clock, defined once.
 *
 * An inline `() => Date.now()` default is a new function on every render, and
 * `now` is a dependency of the capture callbacks — so every render rebuilt
 * them, and every rebuild re-ran the effect that picks up a recorded capture.
 */
const systemNow = () => Date.now()

/**
 * A submission the Host accepted but could not start, because its runtime was
 * not there to run it (`host_unavailable`).
 *
 * The contract calls that "a real state, not an error": the Host recorded the
 * capture and keeps the row redrivable, so a retry under the SAME submission id
 * finishes the job in the conversation the first attempt created, rather than
 * opening a second one beside it.
 */
interface StalledSubmission {
  submissionId: string
}

/** Which destructive setting is waiting for a second click, if any. */
type PendingConfirmation = "disconnect" | "clear-local" | null

/**
 * The whole side panel.
 *
 * State lives here rather than in the service worker because MV3 reclaims the
 * worker whenever it likes, and a captured page held there would vanish
 * mid-review with no event to notice it. The panel is alive exactly while the
 * user is looking at it, which is also exactly when this state is meaningful.
 *
 * Nothing captured ever reaches storage. The page text, the selection and the
 * instruction live in React state and die with the panel; what persists is the
 * public pairing record, the Host's appearance, and the last workspace choice.
 */
/** A web page's host, to offer as a request-rule site; null for anything else. */
function hostOf(url: string | undefined): string | null {
  try {
    const parsed = new URL(url ?? "")
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.hostname : null
  } catch {
    return null
  }
}

/** Whether two captured-page snapshots represent the same document (ignoring user title/body edits). */
function sameCapturedDocument(a: CapturedPage | null, b: CapturedPage | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.tabId === b.tabId &&
    a.rawUrl === b.rawUrl &&
    (a.documentId ?? a.capturedAt) === (b.documentId ?? b.capturedAt)
  )
}

export function SidePanel({ api, makeClient = createHostClient, now = systemNow }: SidePanelProps) {
  const [state, setState] = useState<PanelState>({ kind: "loading" })
  const captureCapability = state.kind === "ready" ? state.capability : LOCAL_CAPTURE_CAPABILITY
  const [instruction, setInstruction] = useState("")
  const [workspaceId, setWorkspaceId] = useState<string | null>(null)
  const [preferredTargetId, setPreferredTargetId] = useState<string | null>(null)
  const [targetParams, setTargetParams] = useState<Record<string, string>>({})
  const [scope, setScope] = useState<CaptureScope>("auto")
  // Other tabs in the same submission (ADR-0228 §2).
  const [extraPages, setExtraPages] = useState<CapturedPage[]>([])
  // Screenshots and files, uploaded at submit (ADR-0228 §3).
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [attachBusy, setAttachBusy] = useState<AttachAction | null>(null)
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({})
  const [regionSource, setRegionSource] = useState<{
    src: string
    tabId: number
    pageUrl: string
    capture: CapturedPage | null
  } | null>(null)
  // A screenshot being marked up: its id, the clean shot, the marks so far.
  const [annotating, setAnnotating] = useState<{
    id: string
    src: string
    shapes: Shape[]
  } | null>(null)
  const [annotateBusy, setAnnotateBusy] = useState(false)
  /** Choosing the files for an evidence bundle. */
  const [bundling, setBundling] = useState(false)
  // The recent list's search and the pages loaded past the polled first one.
  const [query, setQuery] = useState("")
  const [olderItems, setOlderItems] = useState<BrowserContextSubmissionSummaryV1[]>([])
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined)
  const [loadingMore, setLoadingMore] = useState(false)
  // The captured tab has moved on since; the capture describes a page that
  // is no longer on screen.
  const [staleTab, setStaleTab] = useState(false)
  // A restored draft that had attachments the draft could not keep.
  const [droppedAttachments, setDroppedAttachments] = useState(0)
  const [preferences, updatePreferences] = usePreferences(api)
  /** Latest blocked-hosts list read via ref so preferences hydration never tears down claim effects (U09). */
  const blockedHostsRef = useRef(preferences.blockedHosts)
  useEffect(() => {
    blockedHostsRef.current = preferences.blockedHosts
  }, [preferences.blockedHosts])
  const unmountedRef = useRef(false)
  useEffect(
    () => () => {
      unmountedRef.current = true
    },
    []
  )
  const [view, setView] = usePanelView(api)
  const [includeFullUrl, setIncludeFullUrl] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [captureAccess, setCaptureAccess] = useState<CaptureAccessRequest | null>(null)
  const [grantingCaptureAccess, setGrantingCaptureAccess] = useState(false)
  const captureAccessRef = useRef<CaptureAccessRequest | null>(null)
  const offerCaptureAccess = useCallback((request: CaptureAccessRequest | null) => {
    captureAccessRef.current = request
    setCaptureAccess(request)
  }, [])
  useEffect(
    () => () => {
      captureAccessRef.current = null
    },
    []
  )
  // Assumed absent until proven otherwise. Over-explaining a prompt that does
  // not appear is a smaller failure than a system dialog nobody was warned
  // about.
  const [hasPermission, setHasPermission] = useState(false)
  const [override, setOverride] = useState<AppearanceOverride>("follow-host")
  // Read by the connect path through a ref rather than a dependency. As a
  // dependency, choosing an appearance re-ran the whole connect effect, which
  // replaced the ready state — and with it the page the user had captured and
  // was halfway through describing.
  const overrideRef = useRef<AppearanceOverride>("follow-host")
  const [stalled, setStalled] = useState<StalledSubmission | null>(null)
  const [confirming, setConfirming] = useState<PendingConfirmation>(null)
  const [localCleared, setLocalCleared] = useState(false)
  const [disconnected, setDisconnected] = useState(false)
  const [failureCodes, setFailureCodes] = useState<Record<string, string>>({})
  const [answers, setAnswers] = useState<Record<string, { text?: string; truncated?: boolean }>>({})
  const [expanded, setExpanded] = useState<string[]>([])
  const [stopping, setStopping] = useState<string | null>(null)
  // Elements picked on the captured page, and what the picker is doing.
  const [picks, setPicks] = useState<PickedElement[]>([])
  const [detachedPicks, setDetachedPicks] = useState<string[]>([])
  const [pickingTab, setPickingTab] = useState<number | null>(null)
  // What the pointer on the page is for while `pickingTab` is set.
  const [pointing, setPointing] = useState<"pick" | "measure" | "adjust">("pick")
  // Distances measured between elements on the captured page.
  const [measurements, setMeasurements] = useState<Measurement[]>([])
  const [measureBusy, setMeasureBusy] = useState<string | null>(null)
  const [detachedMeasures, setDetachedMeasures] = useState<string[]>([])
  // Words edited on the page itself (Design Mode): the tab being edited, and
  // what changed once the person was done.
  const [textEditingTab, setTextEditingTab] = useState<number | null>(null)
  const [textChanges, setTextChanges] = useState<{
    tabId: number
    pageUrl?: string
    changes: TextChange[]
  } | null>(null)
  const textEditingTabRef = useRef<number | null>(null)
  /** The page the tab showed when editing began, which the edits belong to. */
  const textEditingUrlRef = useRef<string | null>(null)
  const stoppingTextRef = useRef<Promise<boolean> | null>(null)
  const [pickBusy, setPickBusy] = useState<{ elementId: string; action: PickAction } | null>(null)
  // The console and network report, the recorder behind it, the design mock.
  const [devReport, setDevReport] = useState<DevReport | null>(null)
  const [recording, setRecording] = useState<{ tabId: number; since: number } | null>(null)
  const [overlay, setOverlay] = useState<(OverlaySettings & { tabId: number }) | null>(null)
  const [toolBusy, setToolBusy] = useState<PageToolAction | null>(null)
  const [mocks, setMocks] = useState<MocksState | null>(null)
  const [designDiff, setDesignDiff] = useState<(DesignDiff & { attachmentId?: string }) | null>(
    null
  )
  // Whole-page checks — accessibility, design tokens, stack — and the colours
  // sampled from the screen.
  const [insights, setInsights] = useState<PageInsights>(NO_INSIGHTS)
  const [auditBusy, setAuditBusy] = useState<AuditAction | null>(null)
  const [issueBusy, setIssueBusy] = useState<string | null>(null)
  const [pickedColors, setPickedColors] = useState<string[]>([])
  const { copied: contextCopied, copy: copyText } = useCopy()
  // Read by callbacks that must not be rebuilt on every edit.
  const picksRef = useRef<PickedElement[]>([])
  const measurementsRef = useRef<Measurement[]>([])
  const attachmentsRef = useRef<PendingAttachment[]>([])
  const previewTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const pickingTabRef = useRef<number | null>(null)
  const overlayTabRef = useRef<number | null>(null)
  const mocksTabRef = useRef<number | null>(null)
  const mocksKeptRef = useRef<string | null>(null)
  const [focusNumbers, setFocusNumbers] = useState(false)
  /** Whether how the picks differ goes with the task. */
  const [compareIncluded, setCompareIncluded] = useState(false)
  /** The tab with the floating toolbar on it, while it is shown. */
  const [toolbarTab, setToolbarTab] = useState<number | null>(null)
  const toolbarTabRef = useRef<number | null>(null)
  /** Tab and URL the floating toolbar was opened on, to detect stale toolbar actions (U10). */
  const toolbarDocRef = useRef<{ tabId: number; url: string } | null>(null)
  const toolbarStateRef = useRef<ToolbarState | null>(null)
  const toolbarActionRef = useRef<((action: ToolbarAction, tabId: number) => void) | null>(null)
  /** That tab's browser zoom: the toolbar keeps its size and shows a minimap when zoomed in. */
  const [toolbarZoom, setToolbarZoom] = useState(1)
  /** The tab with Tab stops numbered on it, so they come off when nothing shows them. */
  const focusShownRef = useRef<number | null>(null)
  /** The mock's bytes, kept for comparing: the page holds them, but in a closed shadow root. */
  const overlayImageRef = useRef<string | null>(null)
  const readingMocksRef = useRef(false)
  const startPickRef = useRef<((tabId?: number) => Promise<void>) | null>(null)
  const startMeasureRef = useRef<((tabId?: number) => Promise<void>) | null>(null)
  const startTextEditingRef = useRef<((tabId?: number) => Promise<void>) | null>(null)
  const clientRef = useRef<HostClient | null>(null)
  /** Aborts any in-flight attachment upload or submit request on disconnect/local-mode/re-pair (U02). */
  const submitAbortRef = useRef<AbortController | null>(null)
  /** Active Stop submission ids in flight so overlapping clicks cannot corrupt `stopping` (U08). */
  const stoppingRef = useRef<string | null>(null)
  /** Bumped on every disconnect, local-mode switch, pairing, or client replacement. */
  const connectionEpochRef = useRef(0)
  /** Bumped on explicit disconnect so in-flight writes know the pairing was wiped. */
  const disconnectEpochRef = useRef(0)
  /** Bumped when a disconnect clears the draft so late receipts never touch a new one. */
  const draftEpochRef = useRef(0)
  /** Registered pairing awaiting local storage save retry after a write failure (U06). */
  const [unsavedPairing, setUnsavedPairing] = useState<PairingRecord | null>(null)
  const retainedCaptureRef = useRef<CapturedPage | null>(null)
  /** Bumped by every capture and clear: a capture lands only if still the newest. */
  const captureSeqRef = useRef(0)
  /** The capture on screen now, for a late answer to compare against what it sent. */
  const capturedRef = useRef<CapturedPage | null>(null)
  const portRef = useRef<PanelPort | null>(null)
  const queryRef = useRef("")
  /** Bumped on every search query change or connection reset (U07). */
  const queryEpochRef = useRef(0)
  /** Bumped on every first-page list request so stale responses never overwrite newer ones (U07). */
  const firstPageSeqRef = useRef(0)
  /** Bumped on every loadMore or query/connection change so stale pages never mix in (U07). */
  const loadMoreSeqRef = useRef(0)
  /** Terminal statuses confirmed via Stop/cancel on this connection so stale polls never revert them (U08). */
  const confirmedTerminalRef = useRef<
    Map<string, { status: BrowserSubmissionStatus; updatedAt: number }>
  >(new Map())
  /** Per-submission answer version metadata so stale partial/error reads never overwrite terminal answers (U12). */
  const answerMetaRef = useRef<
    Map<
      string,
      {
        connectionEpoch: number
        generation: number
        terminal: boolean
        updatedAt: number
        answeredAt: number
        hasAnswer: boolean
      }
    >
  >(new Map())
  const answerSeqRef = useRef(0)
  const instructionRef = useRef<HTMLTextAreaElement | null>(null)
  // The `updatedAt` each expanded answer was last fetched at, so a poll
  // re-reads a running task's answer only when it has moved.
  const answerFetchedAtRef = useRef<Record<string, number>>({})
  // Earliest time the next poll may run, when the Host asked for a pause.
  const pollNotBeforeRef = useRef(0)
  const draftRestoredRef = useRef(false)
  const [draftHydrated, setDraftHydrated] = useState(false)
  const draftRevRef = useRef(0)
  const pendingSubmissionRef = useRef<PendingSubmission | null>(null)
  const pendingLoadRef = useRef<Promise<void>>(Promise.resolve())
  // Ids already asked about, so an answered row is not re-fetched every poll —
  // held in a ref rather than derived from `failureCodes` so this effect does
  // not depend on the state it writes.
  const askedForReasonRef = useRef<Set<string>>(new Set())
  // The capture request last acted on, so the mount read and a storage change
  // arriving together cannot capture the same gesture twice.
  const consumedCaptureRef = useRef<string | null>(null)
  // The Host's own ceilings once it has said them. A build-time constant would
  // be wrong on exactly the machines where the extension and the Host have
  // drifted, which is why the limits travel with the capability.
  const limitsRef = useRef<BrowserContextLimits>(BROWSER_CONTEXT_LIMITS)

  useEffect(() => {
    picksRef.current = picks
  }, [picks])
  useEffect(() => {
    measurementsRef.current = measurements
  }, [measurements])
  useEffect(() => {
    textEditingTabRef.current = textEditingTab
  }, [textEditingTab])
  // A panel closed while the page is being edited leaves the edits where they
  // are, but not the page editable.
  useEffect(
    () => () => {
      if (textEditingTabRef.current !== null)
        void api.stopEditingPageText(textEditingTabRef.current, true).catch(() => undefined)
    },
    [api]
  )
  useEffect(() => {
    attachmentsRef.current = attachments
  }, [attachments])
  useEffect(() => {
    pickingTabRef.current = pickingTab
  }, [pickingTab])
  useEffect(() => {
    overlayTabRef.current = overlay?.tabId ?? null
  }, [overlay])
  useEffect(() => {
    mocksTabRef.current = mocks?.tabId ?? null
    mocksKeptRef.current = mocks?.keptUrl ?? null
  }, [mocks])
  useEffect(() => {
    toolbarTabRef.current = toolbarTab
  }, [toolbarTab])
  // The toolbar's buttons, answered by the latest handlers.
  useEffect(
    () => api.onToolbarAction((action, tabId) => toolbarActionRef.current?.(action, tabId)),
    [api]
  )
  // Its tab's zoom, read when it is shown and followed from then on.
  useEffect(() => {
    if (toolbarTab === null) return
    let live = true
    void api.readTabZoom(toolbarTab).then((zoom) => {
      if (live) setToolbarZoom(zoom)
    })
    const stop = api.onTabZoom((tabId, zoom) => {
      if (tabId === toolbarTab) setToolbarZoom(zoom)
    })
    return () => {
      live = false
      stop()
      setToolbarZoom(1)
    }
  }, [api, toolbarTab])
  // A focus check sent, cleared or replaced by another tab's takes its
  // numbers off the page with it.
  const focusCheckTab = insights.focus?.tabId ?? null
  useEffect(() => {
    const shown = focusShownRef.current
    if (shown === null || shown === focusCheckTab) return
    focusShownRef.current = null
    setFocusNumbers(false)
    void api.showFocusOrder(shown, false).catch(() => undefined)
  }, [api, focusCheckTab])
  // A panel closed mid-pick takes the pick with it, rather than leaving the
  // page waiting for a click nobody will act on; pending previews are dropped.
  useEffect(() => {
    const timers = previewTimersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      if (pickingTabRef.current !== null)
        void api.cancelPick(pickingTabRef.current).catch(() => undefined)
      // The mock's controls live here; a mock nobody can move or remove
      // would stay on the page until it reloads.
      if (overlayTabRef.current !== null)
        void api.setDesignOverlay(overlayTabRef.current, null).catch(() => undefined)
      // So are the simulated requests': a page left failing on purpose,
      // with nothing to say so, would look broken.
      if (mocksTabRef.current !== null)
        void api.setRequestMocks(mocksTabRef.current, []).catch(() => undefined)
      if (mocksKeptRef.current !== null)
        void api.keepRequestMocks(mocksKeptRef.current, false).catch(() => undefined)
      if (focusShownRef.current !== null)
        void api.showFocusOrder(focusShownRef.current, false).catch(() => undefined)
      // The toolbar is the panel's remote control: nothing answers it once
      // the panel is gone.
      if (toolbarTabRef.current !== null)
        void api.setPageToolbar(toolbarTabRef.current, null).catch(() => undefined)
    }
  }, [api])

  /**
   * Put picked elements back as the page had them, and forget them there.
   * Best effort: a tab that closed or navigated has nothing left to revert.
   */
  const releasePicks = useCallback(
    (released: readonly PickedElement[]) => {
      const byTab = new Map<number, string[]>()
      for (const pick of released) {
        const timer = previewTimersRef.current.get(pick.elementId)
        if (timer) clearTimeout(timer)
        previewTimersRef.current.delete(pick.elementId)
        byTab.set(pick.tabId, [...(byTab.get(pick.tabId) ?? []), pick.elementId])
      }
      for (const [tabId, ids] of byTab) void api.releaseElements(tabId, ids).catch(() => undefined)
    },
    [api]
  )

  /**
   * Forget measured elements on the page, except those a pick still holds:
   * the picker hands one element one id, and a pick's preview must outlive
   * a measurement taken from it.
   */
  const releaseMeasurements = useCallback(
    (
      released: readonly Measurement[],
      keep: readonly { tabId: number; elementId: string }[] = picksRef.current
    ) => {
      const byTab = new Map<number, Set<string>>()
      for (const measurement of released) {
        const ids = byTab.get(measurement.tabId) ?? new Set<string>()
        for (const id of [measurement.from.elementId, measurement.to.elementId])
          if (!keep.some((held) => held.tabId === measurement.tabId && held.elementId === id))
            ids.add(id)
        byTab.set(measurement.tabId, ids)
      }
      for (const [tabId, ids] of byTab)
        if (ids.size > 0) void api.releaseElements(tabId, [...ids]).catch(() => undefined)
    },
    [api]
  )

  useEffect(() => {
    void api
      .hasLoopbackPermission()
      .then(setHasPermission)
      .catch(() => setHasPermission(false))
  }, [api])

  // Recover a submission whose response never arrived, or whose accepted
  // cleanup failed earlier. Awaited inside `onSubmit` so a fast Send never
  // races the initial storage read.
  useEffect(() => {
    const load = api
      .read<unknown>(STORAGE_KEYS.pendingSubmission)
      .then((stored) => {
        if (stored === null || stored === undefined) return
        const pending = parsePendingSubmission(stored, now())
        if (pending) pendingSubmissionRef.current = pending
        else void api.remove([STORAGE_KEYS.pendingSubmission]).catch(() => undefined)
      })
      .catch(() => undefined)
    pendingLoadRef.current = load
  }, [api, now])

  /**
   * Remove a Host-accepted pending submission record independently of settling
   * the UI. A storage failure never flips completion into a send failure; the
   * body-less `accepted` record stays available for retry cleanup and
   * same-connection reconciliation without minting a duplicate submission id.
   */
  const clearPendingSubmission = useCallback(
    async (accepted: PendingSubmission) => {
      try {
        await api.remove([STORAGE_KEYS.pendingSubmission])
        if (pendingSubmissionRef.current?.submissionId === accepted.submissionId) {
          pendingSubmissionRef.current = null
        }
        return
      } catch {
        // Storage cleanup failed: try persisting the `accepted` receipt marker
        // best-effort so reopening the panel still knows not to duplicate it.
      }
      await api
        .write(STORAGE_KEYS.pendingSubmission, serializePendingSubmission(accepted))
        .catch(() => undefined)
    },
    [api]
  )

  /** Forget a lost response's id: what it was for is no longer on screen. */
  const forgetPendingSubmission = useCallback(() => {
    pendingSubmissionRef.current = null
    void api.remove([STORAGE_KEYS.pendingSubmission]).catch(() => undefined)
  }, [api])

  /**
   * Work out where this browser stands with the Host.
   *
   * Returns the answer rather than applying it. Setting state from inside an
   * async function that an effect calls is the shape React's own lint rule
   * objects to — and the objection is fair: it makes "what does connecting
   * decide?" unanswerable without tracing every branch's side effects. As a
   * pure-ish resolver, the branches are one `switch` worth of reading.
   */
  const resolveConnection = useCallback(async (): Promise<{
    state: PanelState
    workspaceId?: string | null
    override?: AppearanceOverride
    nextPageToken?: string
  }> => {
    // The stored appearance override first, because the very first capability
    // call already asks for a mode. Read here rather than in an effect of its
    // own: as separate effects the two raced, and the loser either asked for
    // the wrong mode or re-ran the connection when the override arrived.
    const storedOverride = await api
      .read<unknown>(STORAGE_KEYS.appearanceOverride)
      .catch(() => null)
    if (isAppearanceOverride(storedOverride)) overrideRef.current = storedOverride
    const override = overrideRef.current
    let connection: {
      pairing: PairingRecord
      signer: NonNullable<Awaited<ReturnType<typeof restoreSigner>>>
    }
    try {
      if ((await api.read<unknown>(STORAGE_KEYS.localMode)) === true) {
        if (clientRef.current !== null) connectionEpochRef.current += 1
        clientRef.current?.invalidate()
        clientRef.current = null
        return { state: { kind: "local", captured: null }, override }
      }
      // Resolve the cached Host palette before exposing mode controls, so a
      // delayed storage read cannot repaint a newly entered local mode.
      const appearance = await api.read<unknown>(STORAGE_KEYS.appearance).catch(() => null)
      if (isAppliedAppearance(appearance)) applyAppearance(document.documentElement, appearance)
      const pairing = await api.read<PairingRecord>(STORAGE_KEYS.pairing)
      if (!pairing) return { state: { kind: "unpaired" }, override }
      const signer = await restoreSigner(pairing)
      if (!signer) {
        // The public record survived but the key did not — a profile copied
        // between machines, or IndexedDB cleared. Treat it as unpaired rather
        // than as an error: the remedy is the same and the state is honest.
        await api.remove([STORAGE_KEYS.pairing])
        return { state: { kind: "unpaired" }, override }
      }
      connection = { pairing, signer }
    } catch {
      return { state: { kind: "storage-error" } }
    }
    const { pairing, signer } = connection
    const client = makeClient({ pairing, signer })
    connectionEpochRef.current += 1
    clientRef.current?.invalidate()
    clientRef.current = client
    try {
      let capability = await client.capability(preferredModeFor(override, undefined, prefersDark()))
      if (!isCompatible(capability)) {
        return {
          state: {
            kind: "incompatible",
            hostSchemaVersion: capability.schemaVersion,
          },
          override,
        }
      }
      // Only now is `followsSystem` known, and it is the one input the Host
      // cannot supply itself. Asking again is a second round trip, and only for
      // a Host in system mode with no local override — the alternative is
      // painting the panel dark for everyone whose system is light, which is
      // what it did before.
      const wanted = preferredModeFor(override, capability.followsSystem, prefersDark())
      if (wanted && wanted !== capability.appearance.mode) {
        capability = await client.capability(wanted)
      }
      applyAppearance(document.documentElement, capability.appearance)
      void api.write(STORAGE_KEYS.appearance, capability.appearance)
      const stored = await api.read<string>(STORAGE_KEYS.lastWorkspaceId)
      const chosen =
        capability.workspaces.find((w) => w.id === stored) ??
        capability.workspaces.find((w) => w.isDefault) ??
        capability.workspaces[0]
      const page = await client.list()
      return {
        state: {
          kind: "ready",
          pairing,
          capability,
          capabilityRevision: page.capabilityRevision,
          recent: page.items,
          captured: null,
        },
        workspaceId: chosen?.id ?? null,
        override,
        ...(page.nextPageToken ? { nextPageToken: page.nextPageToken } : {}),
      }
    } catch (error) {
      const state = panelStateForError(error, pairing)
      // A revoked device's cached access token is dead and its refresh will be
      // refused too. Dropping the client without invalidating leaves that token
      // in the session cache, so a reconnect on the same panel replays it once
      // before finding out — one wasted round trip that reports as an
      // authentication failure rather than as "reconnect".
      if (state.kind === "revoked") client.invalidate()
      return { state, override }
    }
  }, [api, makeClient])

  const connect = useCallback(async () => {
    const next = await resolveConnection()
    setState(
      next.state.kind === "ready"
        ? { ...next.state, captured: retainedCaptureRef.current }
        : next.state
    )
    if (next.workspaceId !== undefined) setWorkspaceId(next.workspaceId)
    if (next.override) setOverride(next.override)
    setNextPageToken(next.nextPageToken)
  }, [resolveConnection])

  /** Reset all per-connection transient state synchronously across Host/mode transitions (U02, U07, U08, U12). */
  const resetConnectionState = useCallback(() => {
    connectionEpochRef.current += 1
    queryEpochRef.current += 1
    firstPageSeqRef.current += 1
    loadMoreSeqRef.current += 1
    submitAbortRef.current?.abort()
    submitAbortRef.current = null
    confirmedTerminalRef.current.clear()
    answerMetaRef.current.clear()
    answerFetchedAtRef.current = {}
    askedForReasonRef.current.clear()
    pollNotBeforeRef.current = 0
    stoppingRef.current = null
    olderCountRef.current = 0
    queryRef.current = ""
    setQuery("")
    setOlderItems([])
    setNextPageToken(undefined)
    setLoadingMore(false)
    setStopping(null)
    setSubmitting(false)
    setUploadProgress({})
    setAnswers({})
    setExpanded([])
    setFailureCodes({})
  }, [])

  const enterLocalMode = useCallback(async () => {
    resetConnectionState()
    setUnsavedPairing(null)
    offerCaptureAccess(null)
    clientRef.current?.invalidate()
    clientRef.current = null
    try {
      await api.write(STORAGE_KEYS.localMode, true)
      await updatePreferences({ agentMode: false })
      setStalled(null)
      setSubmitError(null)
      setState({ kind: "local", captured: retainedCaptureRef.current })
      // Back to Send, where local mode says how to reconnect.
      setView("send")
    } catch {
      setState({ kind: "storage-error" })
    }
  }, [api, resetConnectionState, updatePreferences, offerCaptureAccess, setView])

  const connectHost = useCallback(async () => {
    resetConnectionState()
    offerCaptureAccess(null)
    try {
      await api.remove([STORAGE_KEYS.localMode])
      setState({ kind: "loading" })
      await connect()
    } catch {
      setState({ kind: "storage-error" })
    }
  }, [api, connect, offerCaptureAccess, resetConnectionState])

  useEffect(() => {
    let cancelled = false
    void resolveConnection().then((next) => {
      if (cancelled) return
      setState(next.state)
      if (next.workspaceId !== undefined) setWorkspaceId(next.workspaceId)
      if (next.override) setOverride(next.override)
      setNextPageToken(next.nextPageToken)
    })
    return () => {
      cancelled = true
    }
  }, [resolveConnection])

  // Follow the Host's ceilings once they are known. Written from an effect so
  // the capture callbacks can read the current value without being rebuilt
  // every time the capability object is replaced by a poll.
  const hostLimits = captureCapability.limits
  useEffect(() => {
    limitsRef.current = hostLimits ?? BROWSER_CONTEXT_LIMITS
  }, [hostLimits])

  // The Host's feature list, read by the capture callbacks through a ref for
  // the same reason the limits are.
  const hostFeatures = captureCapability.features
  const featuresRef = useRef(hostFeatures ?? [])
  useEffect(() => {
    featuresRef.current = hostFeatures ?? []
  }, [hostFeatures])

  /**
   * Read one tab into a {@link CapturedPage}, or say why it could not be.
   *
   * Only what this Host reads is kept (`withoutUnsupported`), so the preview
   * shows and counts exactly what will be sent; a YouTube watch page also has
   * its transcript read, and "no captions" is kept as the stated outcome.
   */
  const readPage = useCallback(
    async (
      tab: TabRef,
      requested: CaptureScope,
      extras: {
        link?: BrowserLinkContextV1
        image?: BrowserImageContextV1
      } = {},
      intent: CaptureIntent = {}
    ): Promise<
      | { ok: true; page: CapturedPage }
      | { ok: false; message: string; access?: CaptureAccessRequest }
    > => {
      // Always the cleaned address. Whether the full one goes is a choice made
      // for one capture, on its preview — not a panel setting the next page
      // inherits — and `strippedQuery` must say what the cleaning removed, or
      // the preview cannot offer the choice back.
      const decision = normalizeCaptureUrl(tab.url, false)
      if (!decision.ok) return { ok: false, message: api.message("captureRestricted") }
      if (isBlockedUrl(tab.url, blockedHostsRef.current)) {
        return { ok: false, message: api.message("captureBlocked") }
      }
      if (intent.expectedUrl && tab.url !== intent.expectedUrl) {
        return { ok: false, message: api.message("captureNavigated") }
      }
      const features = featuresRef.current
      let capture
      try {
        capture = await api.capturePage(tab.id, {
          wholePage: requested !== "auto",
          article: requested === "article" && features.includes("article"),
        })
      } catch (error) {
        // `activeTab` is granted to the gesture that invoked the extension, on
        // the tab it was invoked from — and it lapses on navigation. Switching
        // tabs with the panel open is the ordinary way to arrive here, so this
        // is an instruction rather than an error.
        const detail = error instanceof Error ? error.message : String(error)
        if (/extensions gallery cannot be scripted/i.test(detail))
          return { ok: false, message: api.message("captureRestricted") }
        if (/cannot access contents|host permission|permission denied/i.test(detail)) {
          // Verify the tab has not navigated away before offering a site grant
          // for `tab.url`'s origin (U01: never prompt for a stale origin).
          const liveTab = await api.tabById(tab.id).catch(() => null)
          if (liveTab && liveTab.url !== tab.url) {
            return { ok: false, message: api.message("captureNavigated") }
          }
          return {
            ok: false,
            message: api.message("captureNoGrant"),
            access: {
              kind: "site",
              tabId: tab.id,
              origin: new URL(decision.url).origin,
              expectedUrl: tab.url,
              scope: requested,
              createdAt: now(),
              ...extras,
              ...(intent.followUp ? { followUp: intent.followUp } : {}),
              ...(intent.targetView ? { targetView: intent.targetView } : {}),
            },
          }
        }
        return { ok: false, message: api.message("captureReadFailed") }
      }
      // Bind extracted body, title, URL, extras and permissions to the SAME
      // live document (U01). Require the extracted document URL and reject
      // whenever the tab navigated (same-origin, cross-origin, or SPA route).
      if (!capture.url) return { ok: false, message: api.message("captureReadFailed") }
      const actualRawUrl = capture.url
      const actualDecision = normalizeCaptureUrl(actualRawUrl, false)
      if (!actualDecision.ok) return { ok: false, message: api.message("captureRestricted") }
      if (isBlockedUrl(actualRawUrl, blockedHostsRef.current)) {
        return { ok: false, message: api.message("captureBlocked") }
      }
      if (actualRawUrl !== tab.url || (intent.expectedUrl && actualRawUrl !== intent.expectedUrl)) {
        return { ok: false, message: api.message("captureNavigated") }
      }
      const transcript =
        features.includes("transcript") && isYouTubeWatchUrl(actualRawUrl)
          ? await api.captureTranscript(tab.id, navigator.language || "en").catch(() => ({
              status: "unavailable" as const,
              reason: "fetch_failed" as const,
            }))
          : null
      if (transcript !== null) {
        const afterTranscript = await api.tabById(tab.id).catch(() => null)
        if (!afterTranscript || afterTranscript.url !== actualRawUrl) {
          return { ok: false, message: api.message("captureNavigated") }
        }
      }
      const page = toCapturedPage(
        {
          tabId: tab.id,
          tabTitle: tab.title,
          normalizedUrl: actualDecision.url,
          rawUrl: actualRawUrl,
          strippedQuery: actualDecision.strippedQuery || actualDecision.strippedFragment,
          capture,
          transcript,
          link: extras.link ?? null,
          image: extras.image ?? null,
          capturedAt: now(),
        },
        resolveBrowserContextLimits(limitsRef.current)
      )
      // The whole page or its article is what was asked for. A selection left
      // on the page from before is neither shown in the editor nor copied or
      // exported for those modes, so it is not sent either.
      const asked = requested === "auto" ? page : { ...page, selection: null }
      return { ok: true, page: withoutUnsupported(asked, features) }
    },
    [api, now]
  )

  /**
   * Read a page and put it in the preview.
   *
   * `tabId` names the tab the user actually gestured on. It matters because
   * the gesture and this call are not in the same moment: a context-menu click
   * happens in the background worker, which records the request and opens the
   * panel, and the panel may be starting from nothing. By then "the active
   * tab" can be a different page — or, when the panel is a tab rather than a
   * side panel, the panel itself. Falling back to the active tab is right only
   * for the panel's own capture button, where the gesture *is* here.
   */
  const runCapture = useCallback(
    async (
      requested: CaptureScope | boolean,
      tabId?: number,
      extras: {
        link?: BrowserLinkContextV1
        image?: BrowserImageContextV1
      } = {},
      intent: CaptureIntent = {}
    ): Promise<CapturedPage | null> => {
      // Only the newest capture lands. A slow read of A finishing after B was
      // shown — or after the capture was cleared — must not replace B, nor
      // put A's error or permission prompt over it.
      const seq = ++captureSeqRef.current
      const current = () => seq === captureSeqRef.current
      offerCaptureAccess(null)
      const wanted: CaptureScope =
        requested === true ? "page" : requested === false ? "auto" : requested
      const tab = tabId === undefined ? await api.activeTab() : await api.tabById(tabId)
      if (!current()) return null
      if (!tab) {
        // Without activeTab or a host grant Chrome may omit the tab's URL.
        // Keep the full capture & follow-up intent so its permission action
        // can identify the site with the optional tabs permission, then ask
        // for that site only and resume the original action once granted.
        offerCaptureAccess({
          kind: "identify",
          tabId,
          scope: wanted,
          createdAt: now(),
          ...extras,
          ...(intent.expectedUrl ? { expectedUrl: intent.expectedUrl } : {}),
          ...(intent.followUp ? { followUp: intent.followUp } : {}),
          ...(intent.targetView ? { targetView: intent.targetView } : {}),
        })
        setSubmitError(api.message("captureNoGrant"))
        return null
      }
      const outcome = await readPage(tab, wanted, extras, intent)
      if (!current()) return null
      if (!outcome.ok) {
        if (outcome.access) offerCaptureAccess(outcome.access)
        setSubmitError(outcome.message)
        return null
      }
      setSubmitError(null)
      // A new capture is a new submission: whatever the previous one left
      // stalled belongs to the page that was on screen then.
      // A new capture is a new submission: forget any previously accepted
      // leftover pending marker so an intentional re-capture of the same page
      // can submit cleanly (U11).
      if (pendingSubmissionRef.current?.receipt === "accepted") {
        forgetPendingSubmission()
      }
      setStalled(null)
      setStaleTab(false)
      setScope(wanted)
      // The full address was the person's choice for the page they saw then.
      setIncludeFullUrl(false)
      // Picks and a report describe one page; a capture of another drops them.
      const elsewhere = picksRef.current.filter(
        (pick) => pick.tabId !== outcome.page.tabId || pick.pageUrl !== outcome.page.rawUrl
      )
      if (elsewhere.length > 0) {
        releasePicks(elsewhere)
        setPicks((current) => current.filter((pick) => !elsewhere.includes(pick)))
      }
      const measuredElsewhere = measurementsRef.current.filter(
        (entry) => entry.tabId !== outcome.page.tabId || entry.pageUrl !== outcome.page.rawUrl
      )
      if (measuredElsewhere.length > 0) {
        releaseMeasurements(measuredElsewhere, [])
        setMeasurements((current) => current.filter((entry) => !measuredElsewhere.includes(entry)))
      }
      // So do the checks and reports: each belongs to the page it was read
      // from — the tab and its address — not to whatever the tab shows now.
      const { tabId: pageTab, rawUrl: pageUrl } = outcome.page
      if (toolbarTabRef.current === pageTab) {
        toolbarDocRef.current = { tabId: pageTab, url: pageUrl }
      }
      setDevReport((current) => (current && !onPage(current, pageTab, pageUrl) ? null : current))
      setTextChanges((current) => (current && !onPage(current, pageTab, pageUrl) ? null : current))
      setInsights((current) => insightsForTab(current, pageTab, pageUrl))
      // Sync `capturedRef` immediately so synchronous follow-ups (`startPick`,
      // `attachImageFromUrl`, `grantCaptureAccess`) see the new document before
      // React commits effects (U01, U05).
      capturedRef.current = outcome.page
      retainedCaptureRef.current = outcome.page
      setState((current) =>
        current.kind === "ready" || current.kind === "local"
          ? { ...current, captured: outcome.page }
          : current
      )
      return outcome.page
    },
    [
      api,
      forgetPendingSubmission,
      now,
      readPage,
      releasePicks,
      releaseMeasurements,
      offerCaptureAccess,
    ]
  )

  /**
   * Fetch a right-clicked image's bytes as an attachment, when the Host takes
   * attachments and the browser lets the extension read that address. Bound to
   * `ownerCapture`'s document identity so a late fetch never attaches to a
   * different page, while still succeeding across user text edits (U01).
   */
  const attachImageFromUrl = useCallback(
    async (url: string, ownerCapture?: CapturedPage | null) => {
      if (!featuresRef.current.includes("attachments")) return
      const limits = resolveBrowserContextLimits(limitsRef.current)
      try {
        const fetched = await api.fetchBytes(url, limits.attachmentBytes)
        if (ownerCapture && !sameCapturedDocument(capturedRef.current, ownerCapture)) return
        const mediaType = sniffMediaType(fetched.bytes, fetched.mediaType)
        if (
          !BROWSER_ATTACHMENT_MEDIA_TYPES.includes(mediaType) ||
          mediaType === "application/pdf"
        ) {
          setSubmitError(api.message("attachImageUnsupported"))
          return
        }
        setAttachments((current) =>
          current.length >= limits.maxAttachments
            ? current
            : [
                ...current,
                {
                  id: crypto.randomUUID(),
                  name: fileNameFromUrl(url, "image"),
                  mediaType,
                  kind: "image",
                  bytes: fetched.bytes,
                  previewUrl: url,
                },
              ]
        )
      } catch {
        if (!ownerCapture || sameCapturedDocument(capturedRef.current, ownerCapture)) {
          setSubmitError(api.message("attachImageUnreadable"))
        }
      }
    },
    [api]
  )

  // Invalidate a pending capture permission prompt automatically if it expires
  // or its target tab navigates/closes before the user clicks Allow (U05).
  useEffect(() => {
    if (!captureAccess) return
    const req = captureAccess
    const remaining = Math.max(0, CAPTURE_REQUEST_TTL_MS - (now() - req.createdAt))
    const expiryTimer = setTimeout(() => {
      if (captureAccessRef.current !== req) return
      offerCaptureAccess(null)
      setSubmitError(api.message("captureAccessExpired"))
    }, remaining)
    const verifyTab = async () => {
      if (captureAccessRef.current !== req || req.kind !== "site") return
      const live = await api.tabById(req.tabId).catch(() => null)
      if (captureAccessRef.current !== req) return
      if (!live || live.url !== req.expectedUrl) {
        offerCaptureAccess(null)
        setSubmitError(api.message("captureAccessChanged"))
      }
    }
    const poll = req.kind === "site" ? setInterval(() => void verifyTab(), 1_500) : undefined
    const onFocus = () => void verifyTab()
    window.addEventListener("focus", onFocus)
    return () => {
      clearTimeout(expiryTimer)
      if (poll) clearInterval(poll)
      window.removeEventListener("focus", onFocus)
    }
  }, [api, captureAccess, now, offerCaptureAccess])

  const grantCaptureAccess = useCallback(async () => {
    const request = captureAccessRef.current
    if (!request || grantingCaptureAccess) return
    if (now() - request.createdAt > CAPTURE_REQUEST_TTL_MS) {
      offerCaptureAccess(null)
      setSubmitError(api.message("captureAccessExpired"))
      return
    }
    setGrantingCaptureAccess(true)
    try {
      // Called directly from the button's gesture, before any asynchronous read.
      const granted = await api.requestPermissions(
        request.kind === "identify"
          ? { permissions: ["tabs"] }
          : { origins: [`${request.origin}/*`] }
      )
      if (captureAccessRef.current !== request) return
      if (!granted) {
        setSubmitError(
          request.kind === "identify"
            ? api.message("captureIdentifyDenied")
            : api.message("captureAccessDenied")
        )
        return
      }
      if (now() - request.createdAt > CAPTURE_REQUEST_TTL_MS) {
        offerCaptureAccess(null)
        setSubmitError(api.message("captureAccessExpired"))
        return
      }
      const tab =
        request.tabId === undefined ? await api.activeTab() : await api.tabById(request.tabId)
      if (captureAccessRef.current !== request) return
      if (!tab) {
        offerCaptureAccess(null)
        setSubmitError(api.message("captureAccessChanged"))
        return
      }
      const decision = normalizeCaptureUrl(tab.url)
      if (!decision.ok || isBlockedUrl(tab.url, blockedHostsRef.current)) {
        offerCaptureAccess(null)
        setSubmitError(api.message(decision.ok ? "captureBlocked" : "captureRestricted"))
        return
      }
      if (request.expectedUrl && tab.url !== request.expectedUrl) {
        offerCaptureAccess(null)
        setSubmitError(api.message("captureAccessChanged"))
        return
      }
      const origin = new URL(decision.url).origin
      if (request.kind === "identify") {
        // A second explicit click authorizes the now-visible site. Never ask
        // for all sites or chain a second permission prompt after an await.
        offerCaptureAccess({
          ...request,
          kind: "site",
          tabId: tab.id,
          origin,
          expectedUrl: tab.url,
          createdAt: now(),
        })
        setSubmitError(api.message("captureSiteIdentified"))
        return
      }
      if (origin !== request.origin) {
        offerCaptureAccess(null)
        setSubmitError(api.message("captureAccessChanged"))
        return
      }
      // Clear before resuming so the follow-up intent executes at most once.
      offerCaptureAccess(null)
      const captured = await runCapture(
        request.scope,
        tab.id,
        {
          ...(request.link ? { link: request.link } : {}),
          ...(request.image ? { image: request.image } : {}),
        },
        {
          expectedUrl: request.expectedUrl,
          ...(request.followUp ? { followUp: request.followUp } : {}),
          ...(request.targetView ? { targetView: request.targetView } : {}),
        }
      )
      if (!captured) return
      // Re-verify the tab is still open and on the exact same document before running follow-up.
      const liveTab = await api.tabById(tab.id).catch(() => null)
      if (!liveTab || liveTab.url !== captured.rawUrl) {
        setSubmitError(api.message("captureNavigated"))
        return
      }
      if (request.targetView) setView(request.targetView)
      const followUp = request.followUp
      if (!followUp) return
      switch (followUp.kind) {
        case "pick":
          await startPickRef.current?.(tab.id)
          return
        case "measure":
          await startMeasureRef.current?.(tab.id)
          return
        case "text":
          await startTextEditingRef.current?.(tab.id)
          return
        case "quick-action":
          setInstruction(quickActionInstruction(followUp.action, api.message))
          return
        case "instruction":
          setInstruction(followUp.text)
          return
        case "attach-image":
          await attachImageFromUrl(followUp.url, captured)
          return
      }
    } catch {
      if (captureAccessRef.current === request)
        setSubmitError(
          request.kind === "identify"
            ? api.message("captureIdentifyDenied")
            : api.message("captureAccessDenied")
        )
    } finally {
      setGrantingCaptureAccess(false)
    }
  }, [api, attachImageFromUrl, grantingCaptureAccess, now, offerCaptureAccess, runCapture, setView])

  /**
   * Act on a window-scoped capture handoff claimed atomically from the worker
   * (U09, U14). Checks `unmountedRef` rather than effect teardown after claim
   * so an effect re-run never discards an already-claimed handoff.
   */
  const consumeCaptureRequest = useCallback(async () => {
    if (unmountedRef.current) return
    const request: CaptureRequest | null = await api.claimCaptureRequest().catch(() => null)
    if (!request || unmountedRef.current) return
    const identity = request.requestId ?? `${request.tabId}:${request.mode}:${request.requestedAt}`
    if (consumedCaptureRef.current === identity) return
    consumedCaptureRef.current = identity
    if (!isFreshCaptureRequest(request, now())) return
    const scopeFor: Record<CaptureRequest["mode"], CaptureScope> = {
      auto: "auto",
      selection: "auto",
      page: "page",
      article: "article",
      link: "auto",
      image: "auto",
      inspect: "auto",
    }
    const targetView: "send" | "inspect" = request.mode === "inspect" ? "inspect" : "send"
    const followUp: CaptureFollowUp | undefined =
      request.mode === "inspect"
        ? { kind: "pick" }
        : request.quickAction
          ? { kind: "quick-action", action: request.quickAction }
          : request.instruction
            ? { kind: "instruction", text: request.instruction }
            : request.srcUrl
              ? { kind: "attach-image", url: request.srcUrl }
              : undefined
    // Switch to the target view up front so any in-place permission prompt
    // appears right where the user asked to work (U05).
    setView(targetView)
    const captured = await runCapture(
      scopeFor[request.mode],
      request.tabId,
      {
        ...(request.linkUrl
          ? {
              link: {
                url: request.linkUrl,
                ...(request.linkText ? { text: request.linkText } : {}),
              },
            }
          : {}),
        ...(request.srcUrl ? { image: { url: request.srcUrl } } : {}),
      },
      {
        ...(request.pageUrl ? { expectedUrl: request.pageUrl } : {}),
        ...(followUp ? { followUp } : {}),
        targetView,
      }
    )
    if (!captured || unmountedRef.current) return
    // The picker starts on the page the gesture named, under its grant.
    if (request.mode === "inspect") await startPickRef.current?.(request.tabId)
    if (request.quickAction)
      setInstruction(quickActionInstruction(request.quickAction, api.message))
    else if (request.instruction) setInstruction(request.instruction)
    if (request.srcUrl) await attachImageFromUrl(request.srcUrl, captured)
  }, [api, now, runCapture, attachImageFromUrl, setView])

  // Pick up a recorded capture once the panel is connected — and keep picking
  // them up while it stays open. The worker holds handoffs per window in
  // session storage and hands each one out at most once via `claimCaptureRequest`.
  const ready = state.kind === "ready" || state.kind === "local"
  useEffect(() => {
    if (!ready) return
    const pickUp = () => {
      void consumeCaptureRequest().catch(() => undefined)
    }
    pickUp()
    const stop = api.onSessionChange(CAPTURE_HANDOFFS_KEY, (value) => {
      if (value !== null) pickUp()
    })
    return () => {
      stop()
    }
  }, [ready, api, consumeCaptureRequest])

  /** Keep any locally confirmed terminal Stop status monotonic against stale polls (U08). */
  const reconcileStatuses = useCallback(
    (items: BrowserContextSubmissionSummaryV1[]): BrowserContextSubmissionSummaryV1[] => {
      if (confirmedTerminalRef.current.size === 0) return items
      return items.map((entry) => {
        const confirmed = confirmedTerminalRef.current.get(entry.submissionId)
        if (!confirmed) return entry
        if (
          isTerminalBrowserSubmissionStatus(entry.status) &&
          entry.updatedAt >= confirmed.updatedAt
        ) {
          confirmedTerminalRef.current.set(entry.submissionId, {
            status: entry.status,
            updatedAt: entry.updatedAt,
          })
          return entry
        }
        return {
          ...entry,
          status: confirmed.status,
          updatedAt: Math.max(entry.updatedAt, confirmed.updatedAt),
        }
      })
    },
    []
  )

  const olderCountRef = useRef(0)
  useEffect(() => {
    olderCountRef.current = olderItems.length
  }, [olderItems])

  const refreshRecent = useCallback(async () => {
    const sentClient = clientRef.current
    if (!sentClient) return
    const sentConn = connectionEpochRef.current
    const sentQueryEpoch = queryEpochRef.current
    const seq = ++firstPageSeqRef.current
    const search = queryRef.current.trim()
    const page = await sentClient.list(search ? { query: search } : {}).catch(() => undefined)
    if (
      !page ||
      connectionEpochRef.current !== sentConn ||
      clientRef.current !== sentClient ||
      queryEpochRef.current !== sentQueryEpoch ||
      firstPageSeqRef.current !== seq
    ) {
      return
    }
    const items = reconcileStatuses(page.items)
    setState((current) => (current.kind === "ready" ? { ...current, recent: items } : current))
    if (olderCountRef.current === 0) setNextPageToken(page.nextPageToken)
  }, [reconcileStatuses])

  // The search: a new query starts the list over from its first page and
  // invalidates any in-flight first-page or pagination responses (U07).
  useEffect(() => {
    if (state.kind !== "ready") return
    const timer = setTimeout(() => {
      if (queryRef.current === query) return
      queryRef.current = query
      queryEpochRef.current += 1
      firstPageSeqRef.current += 1
      loadMoreSeqRef.current += 1
      setLoadingMore(false)
      setOlderItems([])
      olderCountRef.current = 0
      setNextPageToken(undefined)
      void refreshRecent()
    }, 300)
    return () => clearTimeout(timer)
  }, [query, state.kind, refreshRecent])

  const loadMore = useCallback(async () => {
    const sentClient = clientRef.current
    if (!nextPageToken || !sentClient) return
    const sentConn = connectionEpochRef.current
    const sentQueryEpoch = queryEpochRef.current
    const seq = ++loadMoreSeqRef.current
    const token = nextPageToken
    const search = queryRef.current.trim()
    setLoadingMore(true)
    try {
      const page = await sentClient.list({
        pageToken: token,
        ...(search ? { query: search } : {}),
      })
      if (
        connectionEpochRef.current !== sentConn ||
        clientRef.current !== sentClient ||
        queryEpochRef.current !== sentQueryEpoch ||
        loadMoreSeqRef.current !== seq
      ) {
        return
      }
      const items = reconcileStatuses(page.items)
      setOlderItems((current) => {
        const seen = new Set(current.map((entry) => entry.submissionId))
        return [...current, ...items.filter((entry) => !seen.has(entry.submissionId))]
      })
      setNextPageToken(page.nextPageToken)
    } catch {
      if (
        connectionEpochRef.current === sentConn &&
        clientRef.current === sentClient &&
        queryEpochRef.current === sentQueryEpoch &&
        loadMoreSeqRef.current === seq
      ) {
        setSubmitError(api.message("recentLoadFailed"))
      }
    } finally {
      if (connectionEpochRef.current === sentConn && loadMoreSeqRef.current === seq) {
        setLoadingMore(false)
      }
    }
  }, [api, nextPageToken, reconcileStatuses])

  // Hold a port to the worker while the panel is open: it stops polling on
  // its alarm and skips notifications the panel is already showing.
  const isReady = state.kind === "ready"
  useEffect(() => {
    if (!isReady) return
    let port: PanelPort | null = null
    try {
      port = api.connectPanel()
    } catch {
      port = null
    }
    portRef.current = port
    return () => {
      port?.disconnect()
      portRef.current = null
    }
  }, [api, isReady])

  // The Host said a submission moved (device socket, via the worker): read
  // the list now rather than at the next tick.
  useEffect(() => {
    if (!isReady) return
    return api.onSessionChange(SESSION_KEYS.statusHint, () => {
      void refreshRecent()
    })
  }, [api, isReady, refreshRecent])

  const firstPage = state.kind === "ready" ? state.recent : EMPTY
  // The polled first page, then the pages loaded past it, without repeats: a
  // new submission shifts the offsets, and a row must not show twice.
  const recent = useMemo(() => {
    const seen = new Set(firstPage.map((item) => item.submissionId))
    return [...firstPage, ...olderItems.filter((item) => !seen.has(item.submissionId))]
  }, [firstPage, olderItems])
  const pollMs = useMemo(() => pollIntervalFor(firstPage, now()), [firstPage, now])

  // Ask why, once per failed submission.
  //
  // The list is thin by design and carries no `errorCode`; `browser_context_get`
  // is the only call that answers it. A refusal to read one is not worth
  // surfacing on its own — the row already says the submission failed, and this
  // is the sentence underneath it.
  useEffect(() => {
    const unexplained = recent.filter(
      (item) =>
        STATUSES_WITH_A_REASON.includes(item.status) &&
        !askedForReasonRef.current.has(item.submissionId)
    )
    if (unexplained.length === 0) return
    let cancelled = false
    for (const item of unexplained) askedForReasonRef.current.add(item.submissionId)
    void Promise.all(
      unexplained.map(async (item) => {
        try {
          const detail = await clientRef.current?.get(item.submissionId)
          return [item.submissionId, detail?.errorCode ?? ""] as const
        } catch {
          // Asked and could not be told. The id stays in the asked set: a row
          // whose detail read fails once will fail the same way every poll.
          return [item.submissionId, ""] as const
        }
      })
    ).then((entries) => {
      if (cancelled) return
      const answered = entries.filter(([, code]) => code.length > 0)
      if (answered.length > 0) {
        setFailureCodes((current) => ({
          ...current,
          ...Object.fromEntries(answered),
        }))
      }
    })
    return () => {
      cancelled = true
    }
  }, [recent])

  // Poll only while the panel is visible. A hidden side panel is one the user
  // is not reading, and a request every three seconds for a list nobody is
  // looking at is a cost with no reader.
  // Refs rather than deps: the poll loop is torn down and rebuilt whenever its
  // dependencies change, and restarting a three-second timer every time the
  // recent list moves would make the interval meaningless.
  const revisionRef = useRef<string | undefined>(undefined)
  const preferredModeRef = useRef<"light" | "dark" | undefined>(undefined)
  const readyRevision = state.kind === "ready" ? state.capabilityRevision : undefined
  const followsSystem = state.kind === "ready" ? state.capability.followsSystem : undefined
  useEffect(() => {
    revisionRef.current = readyRevision
  }, [readyRevision])
  useEffect(() => {
    preferredModeRef.current = preferredModeFor(override, followsSystem, prefersDark())
  }, [override, followsSystem])

  useEffect(() => {
    if (state.kind !== "ready") return
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const tick = async () => {
      if (
        stopped ||
        document.visibilityState !== "visible" ||
        Date.now() < pollNotBeforeRef.current
      ) {
        timer = setTimeout(() => void tick(), pollMs)
        return
      }
      const sentClient = clientRef.current
      if (!sentClient) {
        timer = setTimeout(() => void tick(), pollMs)
        return
      }
      const sentConn = connectionEpochRef.current
      try {
        const sentQueryEpoch = queryEpochRef.current
        const seq = ++firstPageSeqRef.current
        const search = queryRef.current.trim()
        const page = await sentClient.list(search ? { query: search } : {})
        if (
          page &&
          !stopped &&
          connectionEpochRef.current === sentConn &&
          clientRef.current === sentClient &&
          queryEpochRef.current === sentQueryEpoch &&
          firstPageSeqRef.current === seq
        ) {
          const items = reconcileStatuses(page.items)
          setState((current) =>
            current.kind === "ready" ? { ...current, recent: items } : current
          )
          if (olderCountRef.current === 0) setNextPageToken(page.nextPageToken)
          // The Host says, in one string, whether anything the capability
          // describes has moved — its theme, its workspaces, its delivery
          // targets. Re-reading the whole capability every poll would send a
          // palette every three seconds for a thing that changes when the user
          // does something.
          if (page.capabilityRevision && page.capabilityRevision !== revisionRef.current) {
            const refreshed = await sentClient.capability(preferredModeRef.current)
            if (
              refreshed &&
              isCompatible(refreshed) &&
              !stopped &&
              connectionEpochRef.current === sentConn &&
              clientRef.current === sentClient
            ) {
              revisionRef.current = page.capabilityRevision
              applyAppearance(document.documentElement, refreshed.appearance)
              void api.write(STORAGE_KEYS.appearance, refreshed.appearance)
              setState((current) =>
                current.kind === "ready"
                  ? {
                      ...current,
                      capability: refreshed,
                      capabilityRevision: page.capabilityRevision,
                    }
                  : current
              )
            }
          }
        }
      } catch (error) {
        // A failed poll is not a state change: the pairing is still good and
        // the next tick may succeed. Only an explicit refusal demotes us. A
        // Host that said how long to wait is given that long (only for the
        // current connection — U07).
        if (connectionEpochRef.current === sentConn && clientRef.current === sentClient) {
          const wait = companionRetryAfterMs(error)
          if (wait !== null) pollNotBeforeRef.current = Date.now() + wait
        }
      }
      timer = setTimeout(() => void tick(), pollMs)
    }
    timer = setTimeout(() => void tick(), pollMs)
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [state.kind, pollMs, api, reconcileStatuses])

  /**
   * Fetch one task's answer and merge monotonically by submission id,
   * connection epoch, and response generation (U12). Once a terminal answer is
   * displayed, neither a late partial read nor a late error can overwrite it.
   */
  const fetchAnswer = useCallback(
    (submissionId: string, options: { allowEmptyFallback: boolean }) => {
      const sentClient = clientRef.current
      if (!sentClient) return
      const sentConn = connectionEpochRef.current
      const generation = ++answerSeqRef.current
      void sentClient
        .result(submissionId)
        .then((detail) => {
          if (connectionEpochRef.current !== sentConn || clientRef.current !== sentClient) return
          const prev = answerMetaRef.current.get(submissionId)
          const isTerminal = isTerminalBrowserSubmissionStatus(detail.status)
          const updatedAt = detail.updatedAt ?? 0
          const answeredAt = detail.answeredAt ?? 0
          const hasAnswer = Boolean(detail.text)
          if (prev && prev.connectionEpoch === sentConn) {
            // Once terminal, never regress to a non-terminal partial read.
            if (prev.terminal && !isTerminal) return
            // Once terminal, ignore older/stale terminal reads or empty ones
            // when a terminal answer is already displayed (U12).
            if (prev.terminal && isTerminal) {
              if (prev.hasAnswer) {
                const newer =
                  updatedAt > prev.updatedAt ||
                  answeredAt > prev.answeredAt ||
                  (generation > prev.generation && updatedAt >= prev.updatedAt)
                if (!newer || !hasAnswer) return
              } else if (
                updatedAt < prev.updatedAt ||
                (updatedAt === prev.updatedAt && generation < prev.generation)
              ) {
                return
              }
            }
            // Among non-terminal partial reads, keep only monotonic progress.
            if (!prev.terminal && !isTerminal) {
              if (generation < prev.generation || updatedAt < prev.updatedAt) return
            }
          }
          // If an empty terminal status arrives after a partial text, keep the
          // empty state consistent between UI and `answerMetaRef` (U12).
          const keepExistingText = Boolean(
            prev?.connectionEpoch === sentConn && prev.hasAnswer && !hasAnswer
          )
          answerMetaRef.current.set(submissionId, {
            connectionEpoch: sentConn,
            generation: Math.max(generation, prev?.generation ?? 0),
            terminal: isTerminal || Boolean(prev?.terminal && prev.connectionEpoch === sentConn),
            updatedAt: Math.max(updatedAt, prev?.updatedAt ?? 0),
            answeredAt: Math.max(answeredAt, prev?.answeredAt ?? 0),
            hasAnswer: keepExistingText ? true : hasAnswer,
          })
          if (!keepExistingText) {
            setAnswers((current) => ({
              ...current,
              [submissionId]: { text: detail.text, truncated: detail.truncated },
            }))
          }
        })
        .catch(() => {
          if (connectionEpochRef.current !== sentConn || clientRef.current !== sentClient) return
          const prev = answerMetaRef.current.get(submissionId)
          if (
            prev &&
            prev.connectionEpoch === sentConn &&
            (prev.terminal || prev.hasAnswer || generation < prev.generation)
          ) {
            return
          }
          if (options.allowEmptyFallback) {
            setAnswers((current) =>
              current[submissionId]?.text ? current : { ...current, [submissionId]: {} }
            )
          }
        })
    },
    []
  )

  /**
   * Show or hide one task's answer, fetching it the first time.
   *
   * Fetched on demand rather than with the list: the list is polled and an
   * answer is the largest thing this contract returns, so pulling every one on
   * every tick would move kilobytes for rows nobody is reading. Re-fetched on
   * every expand, because a running task's answer changes.
   */
  const toggleAnswer = useCallback(
    (submissionId: string) => {
      setExpanded((current) =>
        current.includes(submissionId)
          ? current.filter((id) => id !== submissionId)
          : [...current, submissionId]
      )
      if (expanded.includes(submissionId)) return
      answerFetchedAtRef.current[submissionId] =
        recent.find((item) => item.submissionId === submissionId)?.updatedAt ?? 0
      fetchAnswer(submissionId, { allowEmptyFallback: true })
    },
    [expanded, fetchAnswer, recent]
  )

  // Keep an open answer live: when a polled row moves, re-read its answer.
  // A finished row moves once more, to its final answer, and then stops.
  useEffect(() => {
    for (const submissionId of expanded) {
      const row = recent.find((item) => item.submissionId === submissionId)
      if (!row) continue
      const fetchedAt = answerFetchedAtRef.current[submissionId] ?? 0
      if (row.updatedAt <= fetchedAt) continue
      answerFetchedAtRef.current[submissionId] = row.updatedAt
      fetchAnswer(submissionId, { allowEmptyFallback: false })
    }
  }, [expanded, fetchAnswer, recent])

  /**
   * Stop one task on any loaded page (U08).
   *
   * Updates the row in both page 1 and loaded older pages directly from the
   * cancel receipt (or single-item re-read fallback), keeping confirmed
   * terminal status monotonic against stale polls and preserving error feedback
   * on rejection or timeout.
   */
  const stopTask = useCallback(
    async (submissionId: string) => {
      const sentClient = clientRef.current
      if (!sentClient || stoppingRef.current !== null) return
      const sentConn = connectionEpochRef.current
      stoppingRef.current = submissionId
      setStopping(submissionId)
      setSubmitError(null)
      try {
        const receipt = await sentClient.cancel(submissionId)
        if (connectionEpochRef.current !== sentConn || clientRef.current !== sentClient) return
        const resolved = receipt?.status
          ? receipt
          : await sentClient.get(submissionId).catch(() => null)
        if (connectionEpochRef.current !== sentConn || clientRef.current !== sentClient) return
        if (resolved?.status) {
          const nextStatus = resolved.status
          const nextUpdatedAt = resolved.updatedAt ?? now()
          if (isTerminalBrowserSubmissionStatus(nextStatus)) {
            confirmedTerminalRef.current.set(submissionId, {
              status: nextStatus,
              updatedAt: nextUpdatedAt,
            })
          }
          const patchRows = (items: BrowserContextSubmissionSummaryV1[]) =>
            items.map((entry) =>
              entry.submissionId === submissionId
                ? {
                    ...entry,
                    status: nextStatus,
                    updatedAt: Math.max(entry.updatedAt, nextUpdatedAt),
                  }
                : entry
            )
          setState((current) =>
            current.kind === "ready" ? { ...current, recent: patchRows(current.recent) } : current
          )
          setOlderItems((current) => patchRows(current))
        } else {
          // Neither the cancel receipt nor fallback `get` confirmed a status:
          // surface feedback instead of silently re-enabling Stop (U08).
          setSubmitError(stopFailureMessage(undefined, api.message))
        }
        await refreshRecent()
      } catch (error) {
        if (connectionEpochRef.current !== sentConn || clientRef.current !== sentClient) return
        setSubmitError(stopFailureMessage((error as { code?: string })?.code, api.message))
      } finally {
        if (stoppingRef.current === submissionId) stoppingRef.current = null
        if (connectionEpochRef.current === sentConn) setStopping(null)
      }
    },
    [api, now, refreshRecent]
  )

  const finalizePairing = useCallback(
    async (pairing: PairingRecord) => {
      setState({ kind: "pairing" })
      try {
        await api.write(STORAGE_KEYS.pairing, pairing)
        await api.remove([STORAGE_KEYS.localMode])
        setUnsavedPairing(null)
        await connect()
      } catch {
        setUnsavedPairing(pairing)
        setState({ kind: "unpaired", failure: { code: "save_failed" } })
      }
    },
    [api, connect]
  )

  const onPair = useCallback(
    async (code: string) => {
      resetConnectionState()
      setDisconnected(false)
      setLocalCleared(false)
      setStalled(null)
      setState({ kind: "pairing" })
      let granted = false
      try {
        granted = (await api.hasLoopbackPermission()) || (await api.requestLoopbackPermission())
        if (granted) setHasPermission(true)
      } catch {
        setState({ kind: "unpaired", failure: { code: "permission_failed" } })
        return
      }
      let outcome: PairOutcome
      try {
        outcome = await pairWithHost({
          code,
          extensionOrigin: api.extensionOrigin(),
          hasPermission: granted,
          displayName: navigator.userAgent.includes("Edg/") ? "Edge" : "Chrome",
        })
      } catch (error) {
        setState({
          kind: "unpaired",
          failure: {
            code: "rejected",
            message: error instanceof Error ? error.message : String(error),
          },
        })
        return
      }
      if (!outcome.ok) {
        setState({ kind: "unpaired", failure: outcome.failure })
        return
      }
      // Clear any previous unsaved pairing only after a new registration succeeds (U06).
      setUnsavedPairing(null)
      await finalizePairing(outcome.pairing)
    },
    [api, finalizePairing, resetConnectionState]
  )

  const onSubmit = useCallback(async () => {
    if (state.kind !== "ready" || !state.captured || !workspaceId) return
    // A markup being drawn, or being burnt in, is not what would be sent: the
    // attachment still holds the shot without it, and its notes are not in
    // the report yet. The send button says so; this covers every other way
    // in — the keyboard shortcut, Try again.
    if (annotating !== null || annotateBusy) return
    const sentClient = clientRef.current
    if (!sentClient) return
    const sentEpoch = connectionEpochRef.current
    const sentDisconnectEpoch = disconnectEpochRef.current
    const sentDraftEpoch = draftEpochRef.current
    const sentOwner = pairingOwnerOf(state.pairing)
    const isConnectionCurrent = () =>
      connectionEpochRef.current === sentEpoch && clientRef.current === sentClient
    const isDraftCurrent = () => isConnectionCurrent() && draftEpochRef.current === sentDraftEpoch

    const features = state.capability.features ?? []
    const limits = resolveBrowserContextLimits(state.capability.limits)
    // How often each simulated response matched, as of sending: the page
    // kept counting since the panel last asked. Best effort — a page that
    // went away keeps the last count read.
    let sentMocks = mocks
    if (mocks && mocks.tabId === state.captured.tabId) {
      // Nothing else is awaited before the button turns busy, so this read is
      // the one window a second click could start a second submission in.
      if (readingMocksRef.current) return
      readingMocksRef.current = true
      try {
        sentMocks = { ...mocks, hits: await api.setRequestMocks(mocks.tabId, null) }
        if (!isDraftCurrent()) return
        setMocks(sentMocks)
      } catch {
        // Unreachable now; the counts read last stand.
      } finally {
        readingMocksRef.current = false
      }
    }
    if (!isDraftCurrent()) return
    // The picks and the report ride in the page's selection, exactly as the
    // preview counted them.
    // What this press sends, kept to settle exactly that once the Host has it:
    // anything captured, typed or attached meanwhile is a newer draft.
    const sentCapture = state.captured
    const sentInstruction = instruction
    const sentExtraPages = extraPages
    const sentAttachments = features.includes("attachments") ? attachments : []
    const sentPicks = picks
    const sentMeasurements = measurements
    const sentTextChanges = textChanges
    const sentDevReport = devReport
    const sentInsights = insights
    const sentDesignDiff = designDiff
    const captured = withInspection(
      withDisplayUrl(state.captured, includeFullUrl),
      inspectionFor(picks, devReport, insights, state.captured, {
        measurements,
        attachments: features.includes("attachments") ? attachments : [],
        textChanges,
        mocks: sentMocks,
        designDiff,
        compare: compareIncluded,
      }),
      features,
      limits
    )
    const mode: BrowserCaptureMode = captureModeFor(captured, scope, features)
    // Every page the person added, each sent in the mode it was captured for
    // (ADR-0228 §2); the Host fences each one separately.
    // Each with its own cleaned address: the full-address choice on the
    // preview is for the first page only, never carried to the others.
    const extraContexts: BrowserPageContextV1[] = features.includes("multi-page")
      ? extraPages.map((page) => buildPageContext(withDisplayUrl(page, false), "page", features))
      : []
    const primaryContext = buildPageContext(captured, scope, features)
    const pagesCheck = checkPages([primaryContext, ...extraContexts], limits)
    if (!pagesCheck.ok) {
      setSubmitError(
        pagesCheck.reason === "too_many_pages"
          ? api.message("pagesFull")
          : api.message("pagesOverBudget")
      )
      return
    }
    const sendsAttachments = features.includes("attachments") && attachments.length > 0
    // Recomputed here from the same two helpers the control renders from,
    // rather than read out of state: one rule for "which target is selected"
    // means the value sent is by construction the one on screen.
    const offered = targetsForWorkspace(state.capability.deliveryTargets, workspaceId)
    const chosenTarget = selectedTargetId(offered, preferredTargetId)
    const chosen = offered.find((target) => target.id === chosenTarget)
    const declaredParams = chosen?.params ?? []
    const declaredTemplate = chosen?.kind === "template"
    // The Host renders a template's body and REPLACES whatever instruction
    // arrives, so this value is never read for the turn — but `instruction` is
    // `required` with `minLength: 1` on the wire, so sending "" made every
    // template submission a 422 that never reached the Host at all. The
    // template's own name is non-empty by construction (it is the label the
    // user just picked) and is the honest answer to "what was asked" from a
    // client that cannot see the body.
    const templateInstruction = chosen?.label.trim() || chosenTarget || "template"
    setSubmitting(true)
    setSubmitError(null)
    try {
      const draft = {
        workspaceId,
        ...(chosenTarget ? { targetId: chosenTarget } : {}),
        ...(declaredParams.length > 0
          ? {
              targetParams: Object.fromEntries(
                declaredParams.flatMap((param) => {
                  const value = targetParams[param.id]
                  return value ? [[param.id, value]] : []
                })
              ),
            }
          : {}),
        instruction: declaredTemplate ? templateInstruction : instruction.trim(),
        ...(captured.originalTitle !== undefined &&
        captured.title.trim() &&
        captured.title !== captured.originalTitle
          ? { suggestedTitle: captured.title.trim() }
          : {}),
        context: primaryContext,
        ...(extraContexts.length > 0 ? { additionalContexts: extraContexts } : {}),
        ...(chosen?.kind === "browser-agent" ? { browserAgent: { tabId: captured.tabId } } : {}),
      }

      const settleAccepted = async (acceptedRecord: PendingSubmission) => {
        if (!isConnectionCurrent()) return
        setStalled(null)
        setSubmitError(null)
        // Host receipt is the source of truth: settle UI first, then retry
        // pending-record cleanup independently so a storage failure never
        // reverses completion or mints a duplicate submission id.
        const accepted: PendingSubmission = {
          digest: acceptedRecord.digest,
          submissionId: acceptedRecord.submissionId,
          attemptKey: acceptedRecord.attemptKey,
          receipt: "accepted",
          owner: sentOwner,
          savedAt: now(),
        }
        pendingSubmissionRef.current = accepted
        if (draftEpochRef.current === sentDraftEpoch) {
          const settled = capturedRef.current === sentCapture
          const sentIds = new Set(sentAttachments.map((attachment) => attachment.id))
          const pickKey = (pick: Pick<PickedElement, "tabId" | "elementId">) =>
            `${pick.tabId}:${pick.elementId}`
          const sentPickKeys = new Set(sentPicks.map(pickKey))
          const sentMeasureIds = new Set(sentMeasurements.map((entry) => entry.id))
          setInstruction((current) => (current === sentInstruction ? "" : current))
          setExtraPages((current) => current.filter((page) => !sentExtraPages.includes(page)))
          setAttachments((current) => current.filter((attachment) => !sentIds.has(attachment.id)))
          setAnnotating((current) => (current && sentIds.has(current.id) ? null : current))
          if (settled) setDroppedAttachments(0)
          const releasedPicks = picksRef.current.filter((pick) => sentPickKeys.has(pickKey(pick)))
          releasePicks(releasedPicks)
          setPicks((current) => current.filter((pick) => !sentPickKeys.has(pickKey(pick))))
          setDetachedPicks((current) =>
            current.filter((id) => !releasedPicks.some((pick) => pick.elementId === id))
          )
          const releasedMeasures = measurementsRef.current.filter((entry) =>
            sentMeasureIds.has(entry.id)
          )
          releaseMeasurements(releasedMeasures, [])
          setMeasurements((current) => current.filter((entry) => !sentMeasureIds.has(entry.id)))
          setDetachedMeasures((current) => current.filter((id) => !sentMeasureIds.has(id)))
          setTextChanges((current) => (current === sentTextChanges ? null : current))
          setDevReport((current) => (current === sentDevReport ? null : current))
          setInsights((current) => {
            const next = { ...current }
            for (const kind of Object.keys(next) as InsightKind[])
              if (next[kind] !== null && next[kind] === sentInsights[kind])
                (next as Record<InsightKind, unknown>)[kind] = null
            return next
          })
          setDesignDiff((current) => (current === sentDesignDiff ? null : current))
          if (settled) {
            draftRevRef.current += 1
            void api
              .removeSession([SESSION_KEYS.draft, SESSION_KEYS.draftEdits])
              .catch(() => undefined)
          }
          setState((current) =>
            current.kind === "ready" && current.captured === sentCapture
              ? { ...current, captured: null }
              : current
          )
        }
        portRef.current?.post({ kind: "refresh-status" })
        void api.write(STORAGE_KEYS.lastWorkspaceId, workspaceId).catch(() => undefined)
        await clearPendingSubmission(accepted)
        if (!isConnectionCurrent()) return
        const [, capability] = await Promise.all([
          refreshRecent(),
          sentClient.capability(preferredModeRef.current).catch(() => undefined),
        ])
        if (!isConnectionCurrent()) return
        if (capability && isCompatible(capability)) {
          setState((current) => (current.kind === "ready" ? { ...current, capability } : current))
        }
      }

      // Wait for any initial pendingSubmission storage read so a quick retry
      // never mints a duplicate submission id.
      await pendingLoadRef.current
      if (!isConnectionCurrent()) return

      const digest = await submissionDigest(
        { ...draft, mode },
        sendsAttachments ? attachments : []
      ).catch(() => null)
      if (!isConnectionCurrent()) return
      if (digest === null) {
        setSubmitError(api.message("submitPrepareFailed"))
        return
      }

      const pending = pendingSubmissionRef.current
      const reuse =
        pending !== null && pending.digest === digest && isPendingForOwner(pending, sentOwner)
      const submissionId = reuse ? pending.submissionId : crypto.randomUUID()
      let attemptKey = reuse ? pending.attemptKey : submissionId
      // Single source of truth for redrive: only an explicit `host_unavailable`
      // receipt advances the attempt key. A lost redrive response leaves
      // `receipt: "unknown"` and MUST reuse the redrive attempt key (U03).
      let redrive = reuse && pending.receipt === "host_unavailable"

      // Legacy records lacked `attemptKey`/`receipt`: reconcile against Host
      // status once before choosing between replay, redrive, or settling.
      if (reuse && pending.legacy) {
        const remote = await sentClient.get(submissionId).catch(() => null)
        if (!isConnectionCurrent()) return
        if (remote?.status === "host_unavailable") {
          redrive = true
        } else if (remote && remote.status !== "failed") {
          await settleAccepted(pending)
          return
        }
      }

      if (reuse && pending.receipt === "accepted") {
        await settleAccepted(pending)
        return
      }

      if (redrive) {
        attemptKey = crypto.randomUUID()
      }

      const record: PendingSubmission = {
        digest,
        submissionId,
        attemptKey,
        receipt: "unknown",
        owner: sentOwner,
        savedAt: now(),
      }
      try {
        await api.write(STORAGE_KEYS.pendingSubmission, serializePendingSubmission(record))
      } catch {
        if (!isConnectionCurrent()) return
        setSubmitError(api.message("submitPrepareFailed"))
        return
      }
      if (!isConnectionCurrent()) {
        // Only remove if we disconnected and no newer connection wrote its own pending record.
        if (
          disconnectEpochRef.current !== sentDisconnectEpoch &&
          pendingSubmissionRef.current === null
        ) {
          void api.remove([STORAGE_KEYS.pendingSubmission]).catch(() => undefined)
        }
        return
      }
      pendingSubmissionRef.current = record
      // Clear stalled banner once we commit the new unknown-outcome attempt so a
      // lost redrive response inside the same session reuses `attemptKey` (U03).
      if (redrive) setStalled(null)

      const submitAbort = new AbortController()
      submitAbortRef.current?.abort()
      submitAbortRef.current = submitAbort

      const attachmentRefs: BrowserAttachmentRefV1[] = []
      if (sendsAttachments) {
        setUploadProgress(Object.fromEntries(attachments.map((attachment) => [attachment.id, 0])))
        try {
          for (const attachment of attachments) {
            if (!isConnectionCurrent()) return
            attachmentRefs.push(
              await uploadAttachment(sentClient, submissionId, attachment, {
                maxBytes: limits.attachmentBytes,
                signal: submitAbort.signal,
                onProgress: (sent, total) => {
                  if (!isConnectionCurrent()) return
                  setUploadProgress((current) => ({
                    ...current,
                    [attachment.id]: total > 0 ? sent / total : 1,
                  }))
                },
              })
            )
            if (!isConnectionCurrent()) return
          }
        } finally {
          if (isConnectionCurrent()) setUploadProgress({})
        }
      }
      if (!isConnectionCurrent()) return

      const response = await sentClient.submit(
        {
          submissionId,
          ...draft,
          ...(attachmentRefs.length > 0 ? { attachments: attachmentRefs } : {}),
        },
        attemptKey !== submissionId ? { idempotencyKey: attemptKey } : undefined
      )
      if (!isConnectionCurrent()) {
        // Switched to local mode (same pairing, not disconnected) while the
        // request was in flight: record explicit receipt status without
        // clearing the local-mode draft.
        if (
          disconnectEpochRef.current === sentDisconnectEpoch &&
          pendingSubmissionRef.current?.submissionId === submissionId
        ) {
          const updated: PendingSubmission = {
            ...record,
            receipt: response.status === "host_unavailable" ? "host_unavailable" : "accepted",
            savedAt: now(),
          }
          pendingSubmissionRef.current = updated
          void api
            .write(STORAGE_KEYS.pendingSubmission, serializePendingSubmission(updated))
            .catch(() => undefined)
        }
        return
      }
      if (response.status === "host_unavailable") {
        const stalledRecord: PendingSubmission = {
          ...record,
          receipt: "host_unavailable",
          savedAt: now(),
        }
        pendingSubmissionRef.current = stalledRecord
        await api
          .write(STORAGE_KEYS.pendingSubmission, serializePendingSubmission(stalledRecord))
          .catch(() => undefined)
        if (!isConnectionCurrent()) return
        setStalled({ submissionId })
        await refreshRecent()
        return
      }
      await settleAccepted(record)
    } catch (error) {
      if (!isConnectionCurrent()) return
      if (error instanceof AttachmentUploadError) {
        setSubmitError(api.message("attachUploadFailed", [error.message]))
        return
      }
      const code = (error as { code?: unknown })?.code
      setSubmitError(
        submitFailureMessage(
          typeof code === "string" && code.length > 0 ? code : undefined,
          error instanceof Error ? error.message : String(error),
          api.message
        )
      )
      if (typeof code === "string" && STALE_CATALOGUE_CODES.includes(code)) {
        const capability = await sentClient
          .capability(preferredModeRef.current)
          .catch(() => undefined)
        if (!isConnectionCurrent()) return
        if (capability && isCompatible(capability)) {
          setState((current) => (current.kind === "ready" ? { ...current, capability } : current))
          if (!capability.workspaces.some((workspace) => workspace.id === workspaceId)) {
            setWorkspaceId(
              (
                capability.workspaces.find((workspace) => workspace.isDefault) ??
                capability.workspaces[0]
              )?.id ?? null
            )
          }
        }
      }
    } finally {
      if (connectionEpochRef.current === sentEpoch) {
        setSubmitting(false)
      }
    }
  }, [
    annotateBusy,
    annotating,
    api,
    attachments,
    clearPendingSubmission,
    compareIncluded,
    devReport,
    extraPages,
    includeFullUrl,
    insights,
    instruction,
    measurements,
    mocks,
    now,
    designDiff,
    picks,
    textChanges,
    preferredTargetId,
    refreshRecent,
    releaseMeasurements,
    releasePicks,
    scope,
    state,
    targetParams,
    workspaceId,
  ])

  // Clear the stalled banner if the user edits what would be sent (since the
  // digest changed and the next Send is a new logical submission — U03).
  useEffect(() => {
    setStalled(null)
  }, [
    instruction,
    scope,
    workspaceId,
    preferredTargetId,
    targetParams,
    attachments.length,
    extraPages.length,
    includeFullUrl,
  ])

  // Reconcile any leftover pending submission on reconnect: retry failed
  // cleanup for accepted records ONLY when no unsettled draft is on screen
  // (otherwise keep the `accepted` marker so clicking Send reconciles without
  // minting a duplicate submission id — U02, U11).
  useEffect(() => {
    if (state.kind !== "ready") return
    const owner = pairingOwnerOf(state.pairing)
    void pendingLoadRef.current.then(() => {
      const pending = pendingSubmissionRef.current
      if (!pending || !isPendingForOwner(pending, owner)) return
      if (pending.receipt === "accepted") {
        if (!capturedRef.current) void clearPendingSubmission(pending)
        return
      }
      const match = state.recent.find((entry) => entry.submissionId === pending.submissionId)
      if (!match) return
      if (match.status === "host_unavailable" && pending.receipt !== "host_unavailable") {
        const next: PendingSubmission = { ...pending, receipt: "host_unavailable", owner }
        pendingSubmissionRef.current = next
        void api
          .write(STORAGE_KEYS.pendingSubmission, serializePendingSubmission(next))
          .catch(() => undefined)
      } else if (match.status !== "host_unavailable" && match.status !== "failed") {
        const accepted: PendingSubmission = { ...pending, receipt: "accepted", owner }
        pendingSubmissionRef.current = accepted
        if (!capturedRef.current) void clearPendingSubmission(accepted)
      }
    })
  }, [api, clearPendingSubmission, state])

  // Restore the unsent draft once, when the panel first connects (ADR-0228 §8).
  const captured0 = ready ? state.captured : null
  useEffect(() => {
    if (ready) retainedCaptureRef.current = captured0
    capturedRef.current = captured0
  }, [ready, captured0])

  useEffect(() => {
    if (state.kind !== "local") return
    const root = document.documentElement
    // Drop the Host's inline palette so the bundled local theme can take over.
    for (const name of Array.from(root.style)) root.style.removeProperty(name)
    root.classList.toggle("light", override === "light")
    root.classList.toggle("dark", override === "dark")
    delete root.dataset.density
  }, [state.kind, override])
  useEffect(() => {
    if (!ready || draftRestoredRef.current) return
    draftRestoredRef.current = true
    let cancelled = false
    void Promise.all([
      api.readSession<unknown>(SESSION_KEYS.draft).catch(() => null),
      api.readSession<unknown>(SESSION_KEYS.draftEdits).catch(() => null),
    ])
      .then(([storedDraft, storedEdits]) => {
        if (cancelled) return
        // Do not overwrite a fresh capture or handoff that already landed
        // before session hydration finished (U04).
        if (capturedRef.current !== null) return
        const draft = mergeDraftWithEdits(
          parseDraft(storedDraft, now()),
          parseDraftEdits(storedEdits, now())
        )
        if (draft && !isEmptyDraft(draft)) {
          draftRevRef.current = Math.max(draftRevRef.current, draft.rev ?? 0)
          capturedRef.current = draft.captured
          retainedCaptureRef.current = draft.captured
          setState((current) =>
            (current.kind === "ready" || current.kind === "local") && !current.captured
              ? { ...current, captured: draft.captured }
              : current
          )
          setExtraPages(draft.extraPages)
          setScope(draft.scope)
          setInstruction((current) => current || draft.instruction)
          if (draft.workspaceId) setWorkspaceId(draft.workspaceId)
          if (draft.targetId) setPreferredTargetId(draft.targetId)
          setTargetParams(draft.targetParams)
          setIncludeFullUrl(draft.includeFullUrl)
          setDroppedAttachments(draft.droppedAttachments)
          setPicks(draft.picks)
          setMeasurements(draft.measurements)
          setTextChanges(draft.textChanges)
          setDevReport(draft.devReport)
          setInsights(draft.insights)
        }
      })
      .finally(() => {
        if (!cancelled) setDraftHydrated(true)
      })
    return () => {
      cancelled = true
    }
  }, [api, ready, now])

  const capturedTitle = captured0?.title
  const capturedKey = captured0 ? captureKeyOf(captured0) : null
  const capturedEditMode = captured0
    ? captureModeFor(captured0, scope, captureCapability.features ?? [])
    : null
  const capturedEditedText =
    captured0 &&
    (capturedEditMode === "selection" ||
      capturedEditMode === "readable-page" ||
      capturedEditMode === "article")
      ? editableText(captured0, capturedEditMode)
      : null

  // Latest lightweight fields read by the bulk persistence effect via ref so
  // typing never cancels or starves saving the captured page (U04).
  const lightDraftRef = useRef({
    instruction,
    scope,
    workspaceId,
    preferredTargetId,
    targetParams,
    includeFullUrl,
  })
  lightDraftRef.current = {
    instruction,
    scope,
    workspaceId,
    preferredTargetId,
    targetParams,
    includeFullUrl,
  }

  // Persist lightweight draft edits IMMEDIATELY to session memory (U04) with
  // `captureKey` so closing within any window never loses edits or grafts them
  // across pages. Never writes captured text or instructions to `storage.local`.
  useEffect(() => {
    if (!ready || !draftHydrated) return
    const rev = ++draftRevRef.current
    if (isEmptyDraft({ captured: captured0, extraPages, instruction })) {
      void api.removeSession([SESSION_KEYS.draftEdits]).catch(() => undefined)
      return
    }
    const edits: DraftEdits = {
      v: 1,
      rev,
      ...(capturedKey ? { captureKey: capturedKey } : {}),
      instruction,
      scope,
      workspaceId,
      targetId: preferredTargetId,
      targetParams,
      includeFullUrl,
      ...(capturedTitle !== undefined ? { captureTitle: capturedTitle } : {}),
      ...(capturedEditedText !== null &&
      (capturedEditMode === "selection" ||
        capturedEditMode === "readable-page" ||
        capturedEditMode === "article")
        ? { captureText: { mode: capturedEditMode, text: capturedEditedText } }
        : {}),
      savedAt: now(),
    }
    void api.writeSession(SESSION_KEYS.draftEdits, edits).catch(() => {
      setSubmitError(api.message("draftSaveFailed"))
    })
  }, [
    api,
    captured0,
    capturedEditMode,
    capturedEditedText,
    capturedKey,
    capturedTitle,
    draftHydrated,
    extraPages,
    includeFullUrl,
    instruction,
    now,
    preferredTargetId,
    ready,
    scope,
    targetParams,
    workspaceId,
  ])

  // Persist heavier captured materials into session memory independently of
  // keystroke edits (U04): writes immediately when the captured page itself
  // changes/clears so a fresh capture + instant typing + immediate close never
  // loses the page or mismatches `DraftEdits`.
  const lastSavedCaptureKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!ready || !draftHydrated) return
    const writeBulk = () => {
      const light = lightDraftRef.current
      const draft: PanelDraft = {
        v: 1,
        rev: draftRevRef.current,
        captured: captured0,
        extraPages,
        scope: light.scope,
        instruction: light.instruction,
        workspaceId: light.workspaceId,
        targetId: light.preferredTargetId,
        targetParams: light.targetParams,
        includeFullUrl: light.includeFullUrl,
        droppedAttachments: attachments.length,
        picks,
        measurements,
        textChanges,
        devReport,
        insights,
        savedAt: now(),
      }
      if (isEmptyDraft(draft)) {
        void api.removeSession([SESSION_KEYS.draft, SESSION_KEYS.draftEdits]).catch(() => undefined)
      } else {
        void api.writeSession(SESSION_KEYS.draft, draft).catch(() => {
          setSubmitError(api.message("draftSaveFailed"))
        })
      }
    }
    if (capturedKey !== lastSavedCaptureKeyRef.current) {
      lastSavedCaptureKeyRef.current = capturedKey
      writeBulk()
      return
    }
    const timer = setTimeout(writeBulk, 250)
    return () => clearTimeout(timer)
  }, [
    api,
    attachments.length,
    captured0,
    capturedKey,
    devReport,
    draftHydrated,
    extraPages,
    includeFullUrl,
    insights,
    instruction,
    measurements,
    now,
    picks,
    preferredTargetId,
    ready,
    scope,
    targetParams,
    textChanges,
    workspaceId,
  ])

  // Say so when the captured tab has moved on: the capture describes a page
  // that is no longer the one on screen, and recapturing is one click.
  const capturedTabId = captured0?.tabId
  const capturedRawUrl = captured0?.rawUrl
  useEffect(() => {
    if (capturedTabId === undefined || capturedRawUrl === undefined) return
    let cancelled = false
    const check = async () => {
      const tab = await api.tabById(capturedTabId).catch(() => null)
      if (!cancelled) setStaleTab(!tab || tab.url !== capturedRawUrl)
    }
    void check()
    const timer = setInterval(() => void check(), 2_000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [api, capturedTabId, capturedRawUrl])

  /** The tab an attachment action works on: the captured one, else the active one. */
  const attachmentTab = useCallback(async (): Promise<TabRef | null> => {
    return capturedTabId !== undefined ? api.tabById(capturedTabId) : api.activeTab()
  }, [api, capturedTabId])

  /**
   * Put an attachment on the capture if the Host would take it, else say why.
   *
   * Every way in — a screenshot, a region, a marked-up shot, a PDF, an image —
   * passes the same check here, when it is made, rather than finding out at
   * Send, after the person has written around a file the Host refuses.
   */
  const addAttachment = useCallback(
    (attachment: PendingAttachment): boolean => {
      const limits = resolveBrowserContextLimits(limitsRef.current)
      if (attachment.bytes.byteLength > limits.attachmentBytes) {
        setSubmitError(api.message("attachTooLarge"))
        return false
      }
      if (attachmentsRef.current.length >= limits.maxAttachments) {
        setSubmitError(api.message("attachFull"))
        return false
      }
      // Counted at once, so two shots landing together cannot both pass.
      attachmentsRef.current = [...attachmentsRef.current, attachment]
      setAttachments((current) => [...current, attachment])
      return true
    },
    [api]
  )

  const sleep = useCallback(
    (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    []
  )

  /**
   * Unified source tab & document resolver for page tools (U10).
   *
   * When invoked from a floating toolbar (`explicitTabId !== undefined`), NEVER
   * falls back to the currently captured draft tab: resolves `explicitTabId`
   * directly, checks it hasn't navigated away from the toolbar's document, and
   * refuses to act if the panel's draft now belongs to a different page.
   */
  const resolveToolTarget = useCallback(
    async (explicitTabId?: number, followUp?: CaptureFollowUp): Promise<TabRef | null> => {
      if (explicitTabId !== undefined) {
        const tab = await api.tabById(explicitTabId).catch(() => null)
        if (!tab) {
          setSubmitError(api.message("toolbarTargetStale"))
          return null
        }
        const toolbarDoc = toolbarDocRef.current
        if (toolbarDoc && toolbarDoc.tabId === explicitTabId && tab.url !== toolbarDoc.url) {
          setSubmitError(api.message("toolbarTargetStale"))
          return null
        }
        const draft = capturedRef.current
        if (draft !== null && (draft.tabId !== tab.id || draft.rawUrl !== tab.url)) {
          setSubmitError(api.message("toolbarTargetStale"))
          return null
        }
        if (!normalizeCaptureUrl(tab.url).ok) {
          setSubmitError(api.message("captureRestricted"))
          return null
        }
        if (isBlockedUrl(tab.url, blockedHostsRef.current)) {
          setSubmitError(api.message("captureBlocked"))
          return null
        }
        return tab
      }
      const known = captured0?.tabId
      const tab = known !== undefined ? await api.tabById(known) : await api.activeTab()
      if (!tab) {
        offerCaptureAccess({
          kind: "identify",
          ...(known !== undefined ? { tabId: known } : {}),
          scope: "auto",
          createdAt: now(),
          ...(followUp ? { followUp } : {}),
        })
        setSubmitError(api.message("captureNoGrant"))
        return null
      }
      return tab
    },
    [api, captured0, now, offerCaptureAccess]
  )

  const onAttach = useCallback(
    async (action: AttachAction, explicitTabId?: number) => {
      setSubmitError(null)
      setAttachBusy(action)
      const mismatchMessage = api.message(
        explicitTabId !== undefined ? "toolbarTargetStale" : "captureNavigated"
      )
      try {
        const tab =
          explicitTabId !== undefined
            ? await resolveToolTarget(explicitTabId)
            : await attachmentTab()
        if (!tab) {
          if (explicitTabId === undefined) setSubmitError(api.message("captureNoGrant"))
          return
        }
        const sourceTabId = tab.id
        const sourceUrl = tab.url
        const sourceCapture = capturedRef.current
        const isSourceStillValid = async (): Promise<boolean> => {
          if (!sameCapturedDocument(capturedRef.current, sourceCapture)) return false
          if (
            capturedRef.current !== null &&
            (capturedRef.current.tabId !== sourceTabId || capturedRef.current.rawUrl !== sourceUrl)
          ) {
            return false
          }
          const live = await api.tabById(sourceTabId).catch(() => null)
          if (!live || live.url !== sourceUrl) return false
          return true
        }
        const limits = resolveBrowserContextLimits(limitsRef.current)
        if (action === "pdf") {
          // The PDF's own address: reading it needs that site, asked for now,
          // inside the click.
          let origin: string
          try {
            origin = `${new URL(tab.url).origin}/*`
          } catch {
            setSubmitError(api.message("attachPdfUnreadable"))
            return
          }
          if (!(await api.requestPermissions({ origins: [origin] }))) {
            setSubmitError(api.message("pagesOriginDenied"))
            return
          }
          if (!(await isSourceStillValid())) {
            setSubmitError(mismatchMessage)
            return
          }
          const fetched = await api.fetchBytes(tab.url, limits.attachmentBytes)
          if (!(await isSourceStillValid())) {
            setSubmitError(mismatchMessage)
            return
          }
          if (sniffMediaType(fetched.bytes, fetched.mediaType) !== "application/pdf") {
            setSubmitError(api.message("attachPdfUnreadable"))
            return
          }
          addAttachment({
            id: crypto.randomUUID(),
            name: fileNameFromUrl(tab.url, "document.pdf"),
            mediaType: "application/pdf",
            kind: "pdf",
            bytes: fetched.bytes,
          })
          return
        }
        if (action === "full-page") {
          const shot = await captureFullPage(api, tab, sleep)
          if (!(await isSourceStillValid())) {
            setSubmitError(mismatchMessage)
            return
          }
          const attachment = screenshotAttachment(
            crypto.randomUUID(),
            shot.base64,
            now(),
            "full-page"
          )
          if (addAttachment(attachment) && shot.truncated)
            setSubmitError(api.message("attachFullPageCut"))
          return
        }
        const visible = await captureVisible(api, tab, sleep)
        if (!(await isSourceStillValid())) {
          setSubmitError(mismatchMessage)
          return
        }
        if (action === "region") {
          setRegionSource({
            src: visible,
            tabId: sourceTabId,
            pageUrl: sourceUrl,
            capture: sourceCapture,
          })
          return
        }
        const shot = screenshotAttachment(
          crypto.randomUUID(),
          visible.replace(/^data:[^,]*,/, ""),
          now(),
          "visible"
        )
        if (!addAttachment(shot)) return
        // Mark up the screen: the shot, straight into the markup.
        if (action === "markup") setAnnotating({ id: shot.id, src: visible, shapes: [] })
      } catch (error) {
        setSubmitError(
          error instanceof Error && error.message === "too_large"
            ? api.message("attachTooLarge")
            : api.message("attachFailed")
        )
      } finally {
        setAttachBusy(null)
      }
    },
    [addAttachment, api, attachmentTab, now, resolveToolTarget, sleep]
  )

  const onRegionChosen = useCallback(
    async (rect: { x: number; y: number; width: number; height: number }) => {
      const source = regionSource
      setRegionSource(null)
      if (!source) return
      if (!sameCapturedDocument(capturedRef.current, source.capture)) {
        setSubmitError(api.message("captureNavigated"))
        return
      }
      try {
        const base64 = await api.cropImage(source.src, rect)
        if (!sameCapturedDocument(capturedRef.current, source.capture)) {
          setSubmitError(api.message("captureNavigated"))
          return
        }
        addAttachment(screenshotAttachment(crypto.randomUUID(), base64, now(), "region"))
      } catch {
        setSubmitError(api.message("attachFailed"))
      }
    },
    [addAttachment, api, now, regionSource]
  )

  /** Open the markup for a screenshot, from the clean shot when it was marked before. */
  const openAnnotator = useCallback((id: string) => {
    const attachment = attachmentsRef.current.find((entry) => entry.id === id)
    if (!attachment?.previewUrl || attachment.kind !== "screenshot") return
    setSubmitError(null)
    setAnnotating({
      id,
      src: attachment.annotation?.original ?? attachment.previewUrl,
      shapes: attachment.annotation?.shapes ?? [],
    })
  }, [])

  /**
   * Burn the marks into the screenshot. The clean shot is kept beside it, so
   * marking up again starts from it, and taking every mark away restores it.
   */
  const onAnnotated = useCallback(
    async (shapes: Shape[]) => {
      const session = annotating
      if (!session) return
      const attachment = attachmentsRef.current.find((entry) => entry.id === session.id)
      if (!attachment) {
        setAnnotating(null)
        return
      }
      const original = session.src.replace(/^data:[^,]*,/, "")
      setAnnotateBusy(true)
      try {
        const base64 = shapes.length > 0 ? await api.annotateImage(session.src, shapes) : original
        const bytes = base64ToBytes(base64)
        const limits = resolveBrowserContextLimits(limitsRef.current)
        if (bytes.byteLength > limits.attachmentBytes) {
          setSubmitError(api.message("attachTooLarge"))
          return
        }
        setAttachments((current) =>
          current.map((entry) => {
            if (entry.id !== attachment.id) return entry
            const { annotation: _previous, ...rest } = entry
            return {
              ...rest,
              bytes,
              previewUrl: `data:image/png;base64,${base64}`,
              ...(shapes.length > 0 ? { annotation: { original: session.src, shapes } } : {}),
            }
          })
        )
        setAnnotating(null)
      } catch {
        setSubmitError(api.message("annotateFailed"))
      } finally {
        setAnnotateBusy(false)
      }
    },
    [annotating, api]
  )

  /**
   * The tab a page tool works on — the captured one, else the one in front —
   * when it is a page the person may hand over at all.
   */
  const toolTab = useCallback(async (): Promise<TabRef | null> => {
    const tab = await attachmentTab()
    if (!tab) {
      setSubmitError(api.message("captureNoGrant"))
      return null
    }
    if (!normalizeCaptureUrl(tab.url).ok) {
      setSubmitError(api.message("captureRestricted"))
      return null
    }
    if (isBlockedUrl(tab.url, preferences.blockedHosts)) {
      setSubmitError(api.message("captureBlocked"))
      return null
    }
    return tab
  }, [api, attachmentTab, preferences.blockedHosts])

  /**
   * A screenshot of one element, cropped from the visible area, as an
   * attachment; its id, or nothing when the Host takes no attachments, there
   * is no room, or the shot failed — a pick is still a pick without one.
   */
  const shootElement = useCallback(
    async (tab: TabRef, box: ElementBox, dpr: number): Promise<string | undefined> => {
      if (!featuresRef.current.includes("attachments")) return undefined
      const limits = resolveBrowserContextLimits(limitsRef.current)
      if (attachmentsRef.current.length >= limits.maxAttachments) return undefined
      try {
        const visible = await captureVisible(api, tab, sleep)
        const base64 = await api.cropImage(visible, elementCrop(box, dpr))
        const attachment = screenshotAttachment(crypto.randomUUID(), base64, now(), "element")
        // A pick is still a pick without its shot: no error for a quiet skip.
        if (attachment.bytes.byteLength > limits.attachmentBytes) return undefined
        return addAttachment(attachment) ? attachment.id : undefined
      } catch {
        return undefined
      }
    },
    [addAttachment, api, now, sleep]
  )

  /**
   * Let the person point at an element (Design Mode, React Grab).
   *
   * The pick belongs to a captured page, so a panel with nothing captured — or
   * a capture of a page the tab has since left — captures first, the way the
   * capture button would. The tab comes to the front for the click, and the
   * element's screenshot is taken the moment it is chosen.
   */
  /**
   * The capture a page tool's result belongs to: the one in the panel when it
   * shows this tab as it is now, otherwise a fresh one of it (preserving the
   * tool's follow-up intent if a permission prompt is needed — U05).
   */
  const ensureCapture = useCallback(
    async (tab: TabRef, followUp?: CaptureFollowUp): Promise<CapturedPage | null> => {
      const active = capturedRef.current ?? captured0
      return active && active.tabId === tab.id && active.rawUrl === tab.url
        ? active
        : runCapture("auto", tab.id, {}, followUp ? { followUp } : {})
    },
    [captured0, runCapture]
  )

  /** Whether the tab still shows the page a result was read for. */
  const stillOn = useCallback(
    async (tabId: number, pageUrl: string): Promise<boolean> =>
      (await api.tabById(tabId).catch(() => null))?.url === pageUrl,
    [api]
  )

  /**
   * Add one described element to the picks, with its screenshot; false when
   * it was already there — then what the page says is refreshed and what the
   * person wrote is kept.
   */
  const addPick = useCallback(
    async (tab: TabRef, description: ElementDescription, note = ""): Promise<boolean> => {
      const again = picksRef.current.find(
        (pick) => pick.tabId === tab.id && pick.elementId === description.elementId
      )
      if (again) {
        setPicks((current) =>
          current.map((pick) => (pick === again ? { ...pick, ...description } : pick))
        )
        return false
      }
      const shot = await shootElement(tab, description.box, description.viewport.dpr)
      setPicks((current) => [
        ...current,
        {
          ...description,
          tabId: tab.id,
          pageUrl: tab.url,
          pickedAt: now(),
          note,
          edits: { styles: {} },
          screenshotIds: shot ? [shot] : [],
        },
      ])
      setInstruction((current) =>
        current.trim() ? current : api.message("inspectDefaultInstruction")
      )
      return true
    },
    [api, now, shootElement]
  )

  const startPick = useCallback(
    async (tabId?: number) => {
      setSubmitError(null)
      if (picksRef.current.length >= MAX_PICKS) {
        setSubmitError(api.message("inspectFull"))
        return
      }
      const tab = await resolveToolTarget(tabId, { kind: "pick" })
      if (!tab) return
      if (!(await ensureCapture(tab, { kind: "pick" }))) return
      setPointing("pick")
      setPickingTab(tab.id)
      try {
        await api.activateTab(tab.id).catch(() => undefined)
        // One element or several — Shift-click, Alt-click for all alike, or
        // a box dragged over the page — added in the order chosen.
        let count = picksRef.current.length
        const picked = await api.pickElements(
          tab.id,
          {
            hint: api.message("inspectPickHint"),
            selected: api.message("inspectPickSelected", ["{n}"]),
            done: api.message("inspectPickDone"),
          },
          MAX_PICKS - count
        )
        if (!picked) return
        for (const description of picked) {
          if (count >= MAX_PICKS) {
            setSubmitError(api.message("inspectFull"))
            return
          }
          if (await addPick(tab, description)) count++
        }
      } catch {
        // `activeTab` lapsed, or the page went away under the pick.
        setSubmitError(api.message("inspectFailed"))
      } finally {
        setPickingTab(null)
      }
    },
    [addPick, api, ensureCapture, resolveToolTarget]
  )
  useEffect(() => {
    startPickRef.current = startPick
  }, [startPick])

  /** One measurement into the list, for the tab it was taken on. */
  const addMeasurement = useCallback(
    (tab: TabRef, result: NonNullable<MeasureResult>) => {
      const { more: _more, ...measured } = result
      setMeasurements((current) => [
        ...current,
        {
          ...measured,
          id: crypto.randomUUID(),
          tabId: tab.id,
          pageUrl: tab.url,
          measuredAt: now(),
          note: "",
        },
      ])
      setInstruction((current) =>
        current.trim() ? current : api.message("measureDefaultInstruction")
      )
    },
    [api, now]
  )

  /**
   * Let the person measure between elements (VisBug): the first click
   * anchors, the second measures; Shift-click keeps measuring from the same
   * anchor. Belongs to a captured page, like a pick.
   */
  const startMeasure = useCallback(
    async (tabId?: number) => {
      setSubmitError(null)
      if (measurementsRef.current.length >= MAX_MEASUREMENTS) {
        setSubmitError(api.message("measureFull"))
        return
      }
      const tab = await resolveToolTarget(tabId, { kind: "measure" })
      if (!tab) return
      if (!(await ensureCapture(tab, { kind: "measure" }))) return
      setPointing("measure")
      setPickingTab(tab.id)
      try {
        await api.activateTab(tab.id).catch(() => undefined)
        const hints = {
          hint: api.message("measureHint"),
          anchorHint: api.message("measureAnchorHint"),
        }
        let count = measurementsRef.current.length
        let anchorId: string | undefined
        for (;;) {
          const result = await api.measureElements(tab.id, hints, anchorId)
          if (!result) return
          addMeasurement(tab, result)
          count++
          if (!result.more) return
          if (count >= MAX_MEASUREMENTS) {
            setSubmitError(api.message("measureFull"))
            return
          }
          anchorId = result.from.elementId
        }
      } catch {
        setSubmitError(api.message("measureFailed"))
      } finally {
        setPickingTab(null)
      }
    },
    [addMeasurement, api, ensureCapture, resolveToolTarget]
  )
  useEffect(() => {
    startMeasureRef.current = startMeasure
  }, [startMeasure])

  /** Draw a measurement on the page again, and take its numbers as they are now. */
  const showMeasurement = useCallback(
    async (id: string) => {
      const measurement = measurementsRef.current.find((entry) => entry.id === id)
      if (!measurement) return
      setMeasureBusy(id)
      const mark = (gone: boolean) =>
        setDetachedMeasures((current) =>
          gone
            ? current.includes(id)
              ? current
              : [...current, id]
            : current.filter((entry) => entry !== id)
        )
      try {
        await api.activateTab(measurement.tabId).catch(() => undefined)
        const fresh = await api.showMeasurement(
          measurement.tabId,
          measurement.from.elementId,
          measurement.to.elementId
        )
        mark(fresh === null)
        if (!fresh) return
        setMeasurements((current) =>
          current.map((entry) =>
            entry.id === id
              ? { ...entry, from: fresh.from, to: fresh.to, measure: fresh.measure }
              : entry
          )
        )
      } catch {
        mark(true)
      } finally {
        setMeasureBusy(null)
      }
    },
    [api]
  )

  const removeMeasurement = useCallback(
    (id: string) => {
      const measurement = measurementsRef.current.find((entry) => entry.id === id)
      if (!measurement) return
      const rest = measurementsRef.current.filter((entry) => entry !== measurement)
      // An element another measurement still measures stays held.
      const stillMeasured = rest.flatMap((entry) =>
        [entry.from, entry.to].map((element) => ({
          tabId: entry.tabId,
          elementId: element.elementId,
        }))
      )
      releaseMeasurements([measurement], [...picksRef.current, ...stillMeasured])
      setMeasurements(rest)
      setDetachedMeasures((current) => current.filter((entry) => entry !== id))
    },
    [releaseMeasurements]
  )

  /**
   * Make the page's words editable where they are (Design Mode). The edits
   * belong to a captured page, like a pick; "Done" reads them back.
   */
  const startTextEditing = useCallback(
    async (tabId?: number) => {
      setSubmitError(null)
      const tab = await resolveToolTarget(tabId, { kind: "text" })
      if (!tab) return
      const page = await ensureCapture(tab, { kind: "text" })
      if (!page) return
      try {
        await api.activateTab(tab.id).catch(() => undefined)
        await api.editPageText(tab.id, api.message("textEditHint"))
        textEditingTabRef.current = tab.id
        textEditingUrlRef.current = page.rawUrl
        setTextEditingTab(tab.id)
      } catch {
        setSubmitError(api.message("textEditFailed"))
      }
    },
    [api, ensureCapture, resolveToolTarget]
  )
  useEffect(() => {
    startTextEditingRef.current = startTextEditing
  }, [startTextEditing])

  /** Leave editing: keep the edits and read them back, or unwind them all. */
  const stopTextEditing = useCallback(
    (keep: boolean): Promise<boolean> => {
      if (stoppingTextRef.current) return stoppingTextRef.current
      const tabId = textEditingTabRef.current
      if (tabId === null) return Promise.resolve(true)
      setSubmitError(null)
      stoppingTextRef.current = (async () => {
        try {
          const changes = await api.stopEditingPageText(tabId, keep)
          const pageUrl = textEditingUrlRef.current
          textEditingTabRef.current = null
          textEditingUrlRef.current = null
          setTextEditingTab(null)
          if (keep && changes.length > 0) {
            setTextChanges({ tabId, ...(pageUrl ? { pageUrl } : {}), changes })
            setInstruction((current) =>
              current.trim() ? current : api.message("textEditDefaultInstruction")
            )
          }
          return true
        } catch {
          // Keep the exit controls available until the page actually leaves editing.
          setSubmitError(api.message("textEditFailed"))
          return false
        }
      })().finally(() => {
        stoppingTextRef.current = null
      })
      return stoppingTextRef.current
    },
    [api]
  )

  /**
   * End the pass the panel shows as running. The panel shows it from the
   * moment it asks, before the page has started it; a cancel that arrives in
   * between finds nothing to end, so it asks again until the pass has
   * started and ended, or the panel stopped pointing.
   */
  const cancelPick = useCallback(() => {
    const tabId = pickingTab
    if (tabId === null) return
    void (async () => {
      for (let attempt = 0; attempt < 20; attempt++) {
        const ended = await api.cancelPick(tabId).catch(() => true)
        if (ended || pickingTabRef.current !== tabId) return
        await sleep(100)
      }
    })()
  }, [api, pickingTab, sleep])

  // Chrome keeps keyboard focus inside the native side panel after clicking
  // Pick / Measure / Adjust until the user clicks the page. Intercept picker
  // keys here in capture phase and forward them into the target tab so `Tab`
  // and arrows refine the highlight immediately instead of walking Chrome's
  // side-panel / browser focus ring.
  useEffect(() => {
    if (pickingTab === null) return
    const tabId = pickingTab
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.metaKey || event.ctrlKey) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return
      }
      const isArrow =
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight"
      const isPickKey =
        event.key === "Escape" ||
        (!event.altKey &&
          (event.key === "Tab" ||
            event.key === "Enter" ||
            isArrow ||
            event.code === "BracketLeft" ||
            event.code === "BracketRight" ||
            event.key === "[" ||
            event.key === "]" ||
            (pointing === "pick" &&
              (event.key === "Backspace" ||
                event.key === "Delete" ||
                event.code === "Space" ||
                event.key === " " ||
                event.code === "KeyA" ||
                event.key === "a" ||
                event.key === "A")))) ||
        (pointing === "adjust" &&
          (isArrow || event.code === "KeyP" || event.key === "p" || event.key === "P"))
      if (!isPickKey) return
      event.preventDefault()
      event.stopPropagation()
      if (api.sendPickerKey) {
        void api
          .sendPickerKey(tabId, {
            key: event.key,
            code: event.code,
            shiftKey: event.shiftKey,
            altKey: event.altKey,
            ctrlKey: event.ctrlKey,
            metaKey: event.metaKey,
          })
          .catch(() => undefined)
      } else if (event.key === "Escape") {
        cancelPick()
      }
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [api, cancelPick, pickingTab, pointing])

  const markDetached = useCallback((elementId: string, detached: boolean) => {
    setDetachedPicks((current) =>
      detached
        ? current.includes(elementId)
          ? current
          : [...current, elementId]
        : current.filter((id) => id !== elementId)
    )
  }, [])

  /** A note or an edit changed; edits preview on the page a moment after the last keystroke. */
  const updatePick = useCallback(
    (elementId: string, next: Pick<PickedElement, "note" | "edits">) => {
      const pick = picksRef.current.find((entry) => entry.elementId === elementId)
      if (!pick) return
      setPicks((current) =>
        current.map((entry) => (entry.elementId === elementId ? { ...entry, ...next } : entry))
      )
      if (JSON.stringify(next.edits) === JSON.stringify(pick.edits)) return
      const timers = previewTimersRef.current
      const pending = timers.get(elementId)
      if (pending) clearTimeout(pending)
      timers.set(
        elementId,
        setTimeout(() => {
          timers.delete(elementId)
          void api
            .previewElementEdits(pick.tabId, elementId, sanitizeEdits(next.edits))
            .then((applied) => markDetached(elementId, !applied))
            .catch(() => markDetached(elementId, true))
        }, 150)
      )
    },
    [api, markDetached]
  )

  const removePick = useCallback(
    (elementId: string) => {
      const pick = picksRef.current.find((entry) => entry.elementId === elementId)
      if (!pick) return
      const measured = measurementsRef.current.some(
        (entry) =>
          entry.tabId === pick.tabId &&
          (entry.from.elementId === elementId || entry.to.elementId === elementId)
      )
      // Still measured: put the page back, but keep the handle the measurement uses.
      if (measured) void api.revertElement(pick.tabId, elementId).catch(() => undefined)
      else releasePicks([pick])
      setPicks((current) => current.filter((entry) => entry.elementId !== elementId))
      setAttachments((current) =>
        current.filter((attachment) => !pick.screenshotIds.includes(attachment.id))
      )
      markDetached(elementId, false)
    },
    [api, markDetached, releasePicks]
  )

  const locatePick = useCallback(
    async (elementId: string, shoot: boolean) => {
      const pick = picksRef.current.find((entry) => entry.elementId === elementId)
      if (!pick) return
      setPickBusy({ elementId, action: shoot ? "shoot" : "locate" })
      try {
        const tab = await api.tabById(pick.tabId)
        if (!tab) {
          markDetached(elementId, true)
          return
        }
        await api.activateTab(tab.id).catch(() => undefined)
        const box = await api.locateElement(tab.id, elementId, !shoot)
        markDetached(elementId, box === null)
        if (!box || !shoot) return
        const shot = await shootElement(tab, box, box.dpr)
        if (!shot) {
          setSubmitError(api.message("attachFailed"))
          return
        }
        setPicks((current) =>
          current.map((entry) =>
            entry.elementId === elementId
              ? { ...entry, screenshotIds: [...entry.screenshotIds, shot] }
              : entry
          )
        )
      } catch {
        markDetached(elementId, true)
      } finally {
        setPickBusy(null)
      }
    },
    [api, markDetached, shootElement]
  )

  /**
   * Resize a pick by its edges and nudge its spacing on the page (VisBug,
   * UiToolbar); what it changed joins the pick's style edits.
   */
  const adjustPick = useCallback(
    async (elementId: string, explicitTabId?: number) => {
      const pick = picksRef.current.find((entry) => entry.elementId === elementId)
      if (!pick) return
      setSubmitError(null)
      if (explicitTabId !== undefined) {
        const verified = await resolveToolTarget(explicitTabId)
        if (!verified) return
        if (verified.id !== pick.tabId || verified.url !== pick.pageUrl) {
          setSubmitError(api.message("toolbarTargetStale"))
          return
        }
      }
      const tab = await api.tabById(pick.tabId)
      if (!tab) {
        markDetached(elementId, true)
        return
      }
      setPointing("adjust")
      setPickingTab(tab.id)
      setPickBusy({ elementId, action: "adjust" })
      try {
        await api.activateTab(tab.id).catch(() => undefined)
        const changes = await api.adjustElement(tab.id, elementId, api.message("adjustHint"), {
          margin: api.message("adjustMargin"),
          padding: api.message("adjustPadding"),
        })
        const current = picksRef.current.find((entry) => entry.elementId === elementId)
        if (!changes || Object.keys(changes).length === 0 || !current) return
        updatePick(elementId, {
          note: current.note,
          edits: { ...current.edits, styles: { ...current.edits.styles, ...changes } },
        })
      } catch {
        setSubmitError(api.message("adjustFailed"))
      } finally {
        setPickingTab(null)
        setPickBusy(null)
      }
    },
    [api, markDetached, resolveToolTarget, updatePick]
  )

  const finishAdjust = useCallback(() => {
    if (pickingTab !== null) void api.finishAdjust(pickingTab).catch(() => undefined)
  }, [api, pickingTab])

  /** Float the tools on the page (VisBug, UiToolbar), or take them away. */
  const toggleToolbar = useCallback(async () => {
    setSubmitError(null)
    if (toolbarTab !== null) {
      if (!(await stopTextEditing(true))) return
      if (pickingTab !== null) {
        if (pointing === "adjust") finishAdjust()
        else cancelPick()
      }
      void api.setPageToolbar(toolbarTab, null).catch(() => undefined)
      toolbarDocRef.current = null
      setToolbarTab(null)
      return
    }
    const tab = await toolTab()
    const state = toolbarStateRef.current
    if (!tab || !state) return
    try {
      await api.activateTab(tab.id).catch(() => undefined)
      if (await api.setPageToolbar(tab.id, state)) {
        toolbarDocRef.current = { tabId: tab.id, url: tab.url }
        setToolbarTab(tab.id)
      } else setSubmitError(api.message("toolbarFailed"))
    } catch {
      setSubmitError(api.message("toolbarFailed"))
    }
  }, [api, cancelPick, finishAdjust, pickingTab, pointing, stopTextEditing, toolTab, toolbarTab])

  /** Start listening to the tab's console and requests, for a bug report (Jam). */
  const onRecord = useCallback(async () => {
    setSubmitError(null)
    setToolBusy("record")
    try {
      const tab = await toolTab()
      if (!tab) return
      await api.startDevRecording(tab.id)
      setRecording({ tabId: tab.id, since: now() })
    } catch {
      setSubmitError(api.message("devRecordFailed"))
    } finally {
      setToolBusy(null)
    }
  }, [api, now, toolTab])

  /** Read what the console and requests said into a report on the capture. */
  const onAttachReport = useCallback(async () => {
    setSubmitError(null)
    setToolBusy("report")
    try {
      const tab = await toolTab()
      const page = tab ? await ensureCapture(tab) : null
      if (!tab || !page) return
      const snapshot = await api.readDevSnapshot(tab.id)
      if (!(await stillOn(tab.id, page.rawUrl))) {
        setSubmitError(api.message("insightPageMoved"))
        return
      }
      const since = recording?.tabId === tab.id ? recording.since : null
      if (since !== null && !snapshot.recording) {
        // The page reloaded and took the recorder with it.
        setRecording(null)
        setSubmitError(api.message("devRecordingLost"))
      }
      setDevReport({
        ...buildDevReport(snapshot, {
          tabId: tab.id,
          now: now(),
          includeFullUrl,
          recordingSince: since,
        }),
        pageUrl: page.rawUrl,
      })
      setInstruction((current) => (current.trim() ? current : api.message("devDefaultInstruction")))
    } catch {
      setSubmitError(api.message("devReportFailed"))
    } finally {
      setToolBusy(null)
    }
  }, [api, ensureCapture, includeFullUrl, now, recording, stillOn, toolTab])

  /** Lay a design mock over the tab (PerfectPixel). */
  const onOverlayFile = useCallback(
    async (file: File) => {
      setSubmitError(null)
      if (file.size > DESIGN_OVERLAY_MAX_BYTES) {
        setSubmitError(api.message("attachTooLarge"))
        return
      }
      setToolBusy("overlay")
      try {
        const tab = await toolTab()
        if (!tab) return
        const image = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(file)
        })
        const settings: OverlaySettings = {
          name: file.name,
          opacity: overlay?.opacity ?? 0.5,
          x: overlay?.x ?? 0,
          y: overlay?.y ?? 0,
          scale: overlay?.scale ?? 1,
          difference: overlay?.difference ?? false,
          visible: true,
        }
        if (overlay && overlay.tabId !== tab.id)
          void api.setDesignOverlay(overlay.tabId, null).catch(() => undefined)
        const { name: _name, ...state } = settings
        await api.setDesignOverlay(tab.id, { ...state, image })
        overlayImageRef.current = image
        setOverlay({ ...settings, tabId: tab.id })
      } catch {
        setSubmitError(api.message("overlayFailed"))
      } finally {
        setToolBusy(null)
      }
    },
    [api, overlay, toolTab]
  )

  const onOverlayChange = useCallback(
    (next: OverlaySettings) => {
      if (!overlay) return
      setOverlay({ ...next, tabId: overlay.tabId })
      const { name: _name, ...state } = next
      void api.setDesignOverlay(overlay.tabId, { ...state, image: null }).catch(() => {
        // The page reloaded and the mock went with it.
        setOverlay(null)
        setSubmitError(api.message("overlayFailed"))
      })
    },
    [api, overlay]
  )

  const onOverlayRemove = useCallback(() => {
    if (overlay) void api.setDesignOverlay(overlay.tabId, null).catch(() => undefined)
    overlayImageRef.current = null
    setOverlay(null)
  }, [api, overlay])

  const removeDesignDiff = useCallback(() => {
    const attachmentId = designDiff?.attachmentId
    if (attachmentId)
      setAttachments((current) => current.filter((attachment) => attachment.id !== attachmentId))
    setDesignDiff(null)
  }, [designDiff])

  /**
   * Measure the build against the mock (PerfectPixel): the visible page,
   * captured with the overlay hidden for the moment of the shot, compared
   * with the mock where the overlay puts it. The highlighted difference is
   * attached and the numbers are sent.
   */
  const onCompareDesign = useCallback(async () => {
    const mock = overlayImageRef.current
    if (!overlay || !mock) return
    setSubmitError(null)
    setToolBusy("compare")
    const { name, tabId, ...settings } = overlay
    let hidden = false
    try {
      const tab = await api.tabById(tabId)
      if (!tab) {
        setSubmitError(api.message("overlayFailed"))
        return
      }
      const page = await ensureCapture(tab)
      if (!page) return
      await api.activateTab(tab.id).catch(() => undefined)
      await api.setDesignOverlay(tab.id, { ...settings, image: null, visible: false })
      hidden = true
      const view = await api.readPageView(tab.id)
      const capture = await captureVisible(api, tab, sleep)
      await api.setDesignOverlay(tab.id, { ...settings, image: null })
      hidden = false
      const diff = await api.diffDesign(
        capture,
        mock,
        { x: settings.x, y: settings.y, scale: settings.scale },
        view
      )
      if (!diff) {
        setSubmitError(api.message("compareOutOfView"))
        return
      }
      // The previous comparison's image goes: this one supersedes it.
      const previous = designDiff?.attachmentId
      const others = attachmentsRef.current.filter((attachment) => attachment.id !== previous)
      const limits = resolveBrowserContextLimits(limitsRef.current)
      const attachment = screenshotAttachment(
        crypto.randomUUID(),
        diff.image.slice(diff.image.indexOf(",") + 1),
        now(),
        "design-diff"
      )
      const attach =
        featuresRef.current.includes("attachments") &&
        others.length < limits.maxAttachments &&
        attachment.bytes.byteLength <= limits.attachmentBytes
      setAttachments(attach ? [...others, attachment] : others)
      setDesignDiff({
        ...diff.result,
        tabId: tab.id,
        pageUrl: page.rawUrl,
        ranAt: now(),
        mock: name,
        ...(attach ? { attachmentId: attachment.id } : {}),
      })
      setInstruction((current) =>
        current.trim() ? current : api.message("compareDefaultInstruction")
      )
    } catch {
      setSubmitError(api.message("compareFailed"))
    } finally {
      if (hidden)
        void api.setDesignOverlay(tabId, { ...settings, image: null }).catch(() => undefined)
      setToolBusy(null)
    }
  }, [api, designDiff, ensureCapture, now, overlay, sleep])

  /** Open the page at another screen size (Responsive Viewer). */
  const onViewport = useCallback(
    async (presetId: (typeof VIEWPORT_PRESETS)[number]["id"]) => {
      setSubmitError(null)
      const preset = VIEWPORT_PRESETS.find((entry) => entry.id === presetId)
      if (!preset) return
      setToolBusy("viewport")
      try {
        const tab = await toolTab()
        if (!tab) return
        await api.openViewport(tab.url, { width: preset.width, height: preset.height })
      } catch {
        setSubmitError(api.message("viewportFailed"))
      } finally {
        setToolBusy(null)
      }
    },
    [api, toolTab]
  )

  /**
   * Install the rules on the tab (Requestly), replacing what it had: on the
   * tab the rules were made for, or the panel's tab for the first one.
   */
  const applyMocks = useCallback(
    async (rules: RequestMock[]) => {
      setSubmitError(null)
      setToolBusy("mocks")
      try {
        const known = mocks ? await api.tabById(mocks.tabId) : null
        const tab = known ?? (mocks ? null : await toolTab())
        if (!tab) {
          if (mocks) setMocks(null)
          return
        }
        const clean = rules.flatMap((rule) => cleanMock(rule) ?? [])
        // Kept rules stay kept as they change; the last one gone ends that.
        const kept = clean.length > 0 && mocks?.hits?.kept === true
        const hits = await api.setRequestMocks(tab.id, clean, kept)
        if (clean.length === 0 && mocks?.keptUrl)
          await api.keepRequestMocks(mocks.keptUrl, false).catch(() => false)
        setMocks(
          clean.length > 0
            ? { tabId: tab.id, url: tab.url, keptUrl: mocks?.keptUrl ?? null, rules: clean, hits }
            : null
        )
      } catch {
        setSubmitError(api.message("mockFailed"))
      } finally {
        setToolBusy(null)
      }
    },
    [api, mocks, toolTab]
  )

  /**
   * Keep the rules across reloads of the tab, or stop: the site's permission
   * is asked for first, while the click still counts as the person's.
   */
  /** The tab's simulated requests, kept for its site in the saved request rules. */
  const saveMocksAsRules = useCallback(async () => {
    const host = hostOf(mocks?.url)
    if (!mocks || !host) return null
    const { rules, skipped } = rulesFromMocks(mocks.rules, mocks.url)
    if (rules.length === 0) return { saved: 0, skipped }
    const result = await api.networkRuleCommand({
      op: "add-group",
      name: host,
      sites: [host],
      rules,
    })
    if (!result.ok) return null
    const lost = result.skipped ?? 0
    return { saved: rules.length - lost, skipped: skipped + lost }
  }, [api, mocks])

  const keepMocks = useCallback(
    async (keep: boolean) => {
      if (!mocks) return
      setSubmitError(null)
      setToolBusy("mocks")
      try {
        // Stopping releases the site it was kept for, wherever the tab is now.
        const url = keep ? mocks.url : (mocks.keptUrl ?? mocks.url)
        if (!(await api.keepRequestMocks(url, keep))) {
          if (keep) setSubmitError(api.message("mockKeepDenied"))
          return
        }
        const hits = await api.setRequestMocks(mocks.tabId, mocks.rules, keep)
        const keptUrl = keep ? url : null
        setMocks((current) => (current ? { ...current, keptUrl, hits } : current))
      } catch {
        setSubmitError(api.message("mockFailed"))
      } finally {
        setToolBusy(null)
      }
    },
    [api, mocks]
  )

  /** Read the counts and log again in the background; a miss just waits for the next. */
  const pollMocks = useCallback(() => {
    const tabId = mocks?.tabId
    if (tabId === undefined || readingMocksRef.current) return
    void api
      .setRequestMocks(tabId, null)
      .then((hits) =>
        setMocks((current) => (current && current.tabId === tabId ? { ...current, hits } : current))
      )
      .catch(() => undefined)
  }, [api, mocks?.tabId])

  /** How often each rule matched so far — or, after a reload, that none are left. */
  const refreshMocks = useCallback(async () => {
    if (!mocks) return
    setToolBusy("mocks")
    try {
      const hits = await api.setRequestMocks(mocks.tabId, null)
      setMocks((current) => (current ? { ...current, hits } : current))
    } catch {
      setSubmitError(api.message("mockFailed"))
    } finally {
      setToolBusy(null)
    }
  }, [api, mocks])

  /** Run one whole-page check on the tab in the panel. */
  const onRunInsight = useCallback(
    async (kind: InsightKind) => {
      setSubmitError(null)
      setAuditBusy(kind)
      try {
        const tab = await toolTab()
        const page = tab ? await ensureCapture(tab) : null
        if (!tab || !page) return
        const ranAt = now()
        // Included the first time — running it was the person asking — and
        // left as the person set it when run again on the same page.
        const previous = insights[kind]
        const include = onPage(previous, tab.id, page.rawUrl) ? previous!.include : true
        // Which page it describes: the capture it was run for.
        const owner = { tabId: tab.id, pageUrl: page.rawUrl, ranAt, include }
        let next: Partial<PageInsights>
        if (kind === "audit")
          next = { audit: { ...(await api.auditAccessibility(tab.id)), ...owner } }
        else if (kind === "tokens")
          next = { tokens: { ...(await api.readDesignTokens(tab.id)), ...owner } }
        else if (kind === "focus") next = { focus: { ...(await api.checkFocus(tab.id)), ...owner } }
        else if (kind === "layout")
          next = { layout: { ...(await api.checkLayout(tab.id)), ...owner } }
        else if (kind === "seo") next = { seo: { ...(await api.readSeo(tab.id)), ...owner } }
        else if (kind === "perf")
          next = { perf: { ...(await api.readPerformance(tab.id)), ...owner } }
        else next = { stack: { ...(await api.detectStack(tab.id)), ...owner } }
        // The tab may have moved on while the check ran; then what it read is
        // some other page's, and is not filed under this one.
        if (!(await stillOn(tab.id, page.rawUrl))) {
          setSubmitError(api.message("insightPageMoved"))
          return
        }
        setInsights((current) => ({ ...current, ...next }))
        if (next.focus) {
          // The check numbers the stops on the page as it runs.
          focusShownRef.current = next.focus.stops > 0 ? tab.id : null
          setFocusNumbers(next.focus.stops > 0)
        }
      } catch {
        setSubmitError(api.message("insightFailed"))
      } finally {
        setAuditBusy(null)
      }
    },
    [api, ensureCapture, insights, now, stillOn, toolTab]
  )

  const onIncludeInsight = useCallback((kind: InsightKind, include: boolean) => {
    setInsights((current) => {
      const entry = current[kind]
      return entry ? { ...current, [kind]: { ...entry, include } } : current
    })
  }, [])

  const auditTabId = insights.audit?.tabId

  /** Bring a finding's element into view, flashing it. */
  /** Flash a check's finding on the page. */
  const showFinding = useCallback(
    async (tabId: number | undefined, elementId: string | undefined) => {
      if (!elementId || tabId === undefined) return
      setIssueBusy(elementId)
      try {
        await api.activateTab(tabId).catch(() => undefined)
        if (!(await api.locateElement(tabId, elementId, true)))
          setSubmitError(api.message("inspectDetached"))
      } catch {
        setSubmitError(api.message("inspectDetached"))
      } finally {
        setIssueBusy(null)
      }
    },
    [api]
  )

  /** Turn a check's finding into a pick, its note saying what was found. */
  const pickFinding = useCallback(
    async (tabId: number | undefined, elementId: string | undefined, note: string) => {
      if (!elementId || tabId === undefined) return
      if (picksRef.current.length >= MAX_PICKS) {
        setSubmitError(api.message("inspectFull"))
        return
      }
      setIssueBusy(elementId)
      try {
        const tab = await api.tabById(tabId)
        if (!tab) {
          setSubmitError(api.message("captureNoGrant"))
          return
        }
        await api.activateTab(tab.id).catch(() => undefined)
        // In view first, so the description's box is the screenshot's.
        await api.locateElement(tab.id, elementId, false)
        const description = await api.describeElement(tab.id, elementId)
        if (!description) {
          setSubmitError(api.message("inspectDetached"))
          return
        }
        await addPick(tab, description, note)
      } catch {
        setSubmitError(api.message("inspectFailed"))
      } finally {
        setIssueBusy(null)
      }
    },
    [addPick, api]
  )
  const layoutTabId = insights.layout?.tabId
  const onShowIssue = (issue: A11yIssue) => showFinding(auditTabId, issue.elementId)
  const onPickIssue = (issue: A11yIssue) =>
    pickFinding(
      auditTabId,
      issue.elementId,
      [ruleTitle(issue.rule, api.message), issue.detail].filter(Boolean).join(" — ")
    )
  const focusTabId = insights.focus?.tabId
  const onShowFocusIssue = (issue: FocusIssue) => showFinding(focusTabId, issue.elementId)
  const onPickFocusIssue = (issue: FocusIssue) =>
    pickFinding(
      focusTabId,
      issue.elementId,
      [focusRuleTitle(issue.rule, api.message), issue.detail].filter(Boolean).join(" — ")
    )
  const onToggleFocusNumbers = (show: boolean) => {
    if (focusTabId === undefined) return
    void api
      .showFocusOrder(focusTabId, show)
      .then((done) => {
        // Hiding always succeeds; showing needs the stops still on the page.
        const shown = show && done
        focusShownRef.current = shown ? focusTabId : null
        setFocusNumbers(shown)
      })
      .catch(() => setFocusNumbers(false))
  }
  const onShowLayoutIssue = (issue: LayoutIssue) => showFinding(layoutTabId, issue.elementId)
  const onPickLayoutIssue = (issue: LayoutIssue) =>
    pickFinding(
      layoutTabId,
      issue.elementId,
      [layoutRuleTitle(issue.rule, api.message), issue.detail].filter(Boolean).join(" — ")
    )

  /**
   * Sample a colour from anywhere on the screen (ColorZilla). The panel's own
   * eyedropper, so no page is touched; the colour joins the history.
   */
  const eyedrop = useCallback(async (): Promise<string | null> => {
    const EyeDropper = (window as unknown as { EyeDropper?: new () => EyeDropperLike }).EyeDropper
    if (!EyeDropper) return null
    try {
      const { sRGBHex } = await new EyeDropper().open()
      const hex = sRGBHex.toLowerCase()
      setPickedColors((current) => [hex, ...current.filter((entry) => entry !== hex)].slice(0, 8))
      return hex
    } catch {
      // Escape, or the window lost focus: no colour, and nothing to say.
      return null
    }
  }, [])

  const onEyedropper = useCallback(async () => {
    setAuditBusy("eyedropper")
    try {
      await eyedrop()
    } finally {
      setAuditBusy(null)
    }
  }, [eyedrop])

  /** Another tab, read whole, for the same submission (cancellable via `signal`, U13). */
  const addExtraPage = useCallback(
    async (tab: TabRef, signal?: AbortSignal) => {
      const sentDraftEpoch = draftEpochRef.current
      const sentCapture = capturedRef.current
      if (signal?.aborted) return
      const outcome = await readPage(tab, "page")
      if (signal?.aborted) return
      if (
        draftEpochRef.current !== sentDraftEpoch ||
        !sameCapturedDocument(capturedRef.current, sentCapture)
      ) {
        return
      }
      if (!outcome.ok) throw new Error(outcome.message)
      setExtraPages((current) =>
        current.some((page) => page.tabId === outcome.page.tabId)
          ? current
          : [...current, outcome.page]
      )
    },
    [readPage]
  )

  /**
   * Follow a finished or running task up in its own conversation: pick that
   * conversation as the target, capture the page in front if nothing is, and
   * put the cursor in the instruction.
   *
   * The Host offers a conversation as a `session` target minted from its
   * session id (`lib/browser-companion/targets.ts`); a row with no such target
   * — deleted, or past the catalogue's cap — offers no follow-up.
   */
  const sessionTargetFor = useCallback(
    (item: BrowserContextSubmissionSummaryV1) =>
      state.kind === "ready" && item.sessionId
        ? state.capability.deliveryTargets?.find(
            (target) => target.kind === "session" && target.id === `session:${item.sessionId}`
          )
        : undefined,
    [state]
  )

  const onFollowUp = useCallback(
    async (item: BrowserContextSubmissionSummaryV1) => {
      const target = sessionTargetFor(item)
      if (!target) return
      if (target.workspaceId) setWorkspaceId(target.workspaceId)
      setPreferredTargetId(target.id)
      setTargetParams({})
      if (!captured0) await runCapture("auto")
      instructionRef.current?.focus()
    },
    [captured0, runCapture, sessionTargetFor]
  )

  /**
   * Forget this browser entirely.
   *
   * The key goes first. If the two writes are interrupted between them, a
   * missing key with a surviving pairing record reads as unpaired (the panel
   * clears the stale record on next connect), whereas the reverse would leave
   * an orphaned key that nothing can ever use or delete.
   */
  const disconnect = useCallback(async () => {
    // Freeze out any in-flight submit/poll/upload synchronously BEFORE async
    // storage/key removal starts so zero further calls or late settlements land.
    resetConnectionState()
    disconnectEpochRef.current += 1
    draftEpochRef.current += 1
    setSubmitError(null)
    offerCaptureAccess(null)
    setConfirming(null)
    clientRef.current?.invalidate()
    clientRef.current = null
    capturedRef.current = null
    retainedCaptureRef.current = null
    pendingSubmissionRef.current = null
    setStalled(null)
    setUnsavedPairing(null)
    setInstruction("")
    setExtraPages([])
    setAttachments([])
    setAnnotating(null)
    setDroppedAttachments(0)
    releasePicks(picksRef.current)
    setPicks([])
    releaseMeasurements(measurementsRef.current, [])
    setMeasurements([])
    setTextChanges(null)
    setDevReport(null)
    setInsights(NO_INSIGHTS)
    setDesignDiff(null)
    await clearDeviceKey()
    await api.remove(Object.values(STORAGE_KEYS))
    await api.removeSession(Object.values(SESSION_KEYS)).catch(() => undefined)
    // Said on the pairing screen, which is what replaces this one: the key is
    // gone from this browser, and the Host still lists the device until it is
    // revoked there. No call reaches the Host from here — a revoked or
    // unreachable Host must not be able to stop a user forgetting it locally.
    setDisconnected(true)
    setState({ kind: "unpaired" })
  }, [api, releasePicks, releaseMeasurements, offerCaptureAccess, resetConnectionState])

  /**
   * Forget the local conveniences but stay paired.
   *
   * The recent list is the Host's, not ours — it comes back on the next poll.
   * What this clears is the cached appearance and the remembered workspace,
   * which is what somebody handing over a laptop would want gone.
   */
  const clearLocal = useCallback(async () => {
    setConfirming(null)
    await api.remove([STORAGE_KEYS.appearance, STORAGE_KEYS.lastWorkspaceId])
    setLocalCleared(true)
  }, [api])

  /**
   * Apply a new appearance choice, refreshing only what depends on it.
   *
   * The palette is the Host's to build, so the choice is a request for a
   * re-resolved one — and nothing else about the panel changes. The connect
   * path used to depend on the override directly, so this same click re-ran
   * it and threw away the capture on screen.
   */
  const chooseAppearance = useCallback(
    async (next: AppearanceOverride, followsSystem: boolean | undefined) => {
      overrideRef.current = next
      setOverride(next)
      void api.write(STORAGE_KEYS.appearanceOverride, next)
      const client = clientRef.current
      if (!client) return
      try {
        const refreshed = await client.capability(
          preferredModeFor(next, followsSystem, prefersDark())
        )
        // A second choice made while this one was in flight wins.
        if (
          !isCompatible(refreshed) ||
          overrideRef.current !== next ||
          clientRef.current !== client
        )
          return
        applyAppearance(document.documentElement, refreshed.appearance)
        void api.write(STORAGE_KEYS.appearance, refreshed.appearance)
        setState((current) =>
          current.kind === "ready" ? { ...current, capability: refreshed } : current
        )
      } catch {
        // The choice is saved and the next connect applies it; an unreachable
        // Host is the poll's to report, not this control's.
      }
    },
    [api]
  )

  // What the floating toolbar shows, for the tab it is on: the tool running,
  // what there is to act on, and how many picks and measurements it has.
  const toolbarPicks = picks.filter((pick) => pick.tabId === toolbarTab)
  const canShot =
    captured0 !== null &&
    captured0.tabId === toolbarTab &&
    hasFeature(captureCapability, "attachments") &&
    attachments.length < resolveBrowserContextLimits(captureCapability.limits).maxAttachments
  const toolbarState: ToolbarState = {
    labels: {
      title: api.message("toolbarTitle"),
      pick: api.message("toolbarPick"),
      measure: api.message("toolbarMeasure"),
      adjust: api.message("toolbarAdjust"),
      text: api.message("toolbarText"),
      shot: api.message("toolbarShot"),
      close: api.message("toolbarClose"),
      collapse: api.message("toolbarCollapse"),
      expand: api.message("toolbarExpand"),
      drag: api.message("toolbarDrag"),
      minimap: api.message("toolbarMinimap"),
      minimapHide: api.message("toolbarMinimapHide"),
    },
    active: pickingTab !== null ? pointing : textEditingTab !== null ? "text" : null,
    disabled: [
      ...(toolbarPicks.length === 0 ? (["adjust"] as const) : []),
      ...(canShot ? [] : (["shot"] as const)),
    ],
    counts: {
      pick: toolbarPicks.length,
      measure: measurements.filter((entry) => entry.tabId === toolbarTab).length,
    },
    zoom: toolbarZoom,
    marks: toolbarPicks.map((pick) => pick.elementId),
    snap: preferences.toolbarSnap,
  }
  const toolbarKey = JSON.stringify(toolbarState)
  useEffect(() => {
    toolbarStateRef.current = JSON.parse(toolbarKey) as ToolbarState
  }, [toolbarKey])
  // Redrawn whenever it changes; verify the tab still shows the toolbar's
  // document first so a redraw never re-injects onto a navigated tab (U10).
  useEffect(() => {
    if (toolbarTab === null) return
    let cancelled = false
    const tabId = toolbarTab
    const nextState = JSON.parse(toolbarKey) as ToolbarState
    void (async () => {
      const live = await api.tabById(tabId).catch(() => null)
      if (cancelled || toolbarTabRef.current !== tabId) return
      const doc = toolbarDocRef.current
      if (!live || (doc && doc.tabId === tabId && live.url !== doc.url)) {
        toolbarDocRef.current = null
        setToolbarTab(null)
        return
      }
      await api.setPageToolbar(tabId, nextState).catch(() => {
        if (toolbarTabRef.current === tabId) {
          toolbarDocRef.current = null
          setToolbarTab(null)
        }
      })
    })()
    return () => {
      cancelled = true
    }
  }, [api, toolbarKey, toolbarTab])
  // A button on the page runs the tool as the panel's own button would.
  // Verify the clicked toolbar's tab against any active tool/draft BEFORE
  // stopping or cancelling so Tab A's stale toolbar never cancels Tab B (U10).
  useEffect(() => {
    toolbarActionRef.current = (action, tabId) => {
      void (async () => {
        if (tabId !== toolbarTabRef.current) return
        if (action === "close") {
          if (textEditingTabRef.current === tabId) {
            if (stoppingTextRef.current) return
            if (!(await stopTextEditing(true))) return
          }
          if (pickingTab === tabId) {
            if (pointing === "adjust") finishAdjust()
            else cancelPick()
          }
          void api.setPageToolbar(tabId, null).catch(() => undefined)
          toolbarDocRef.current = null
          setToolbarTab(null)
          return
        }
        // Reject stale toolbar clicks before touching any other tab's active tool.
        const draft = capturedRef.current
        if (draft !== null && draft.tabId !== tabId) {
          setSubmitError(api.message("toolbarTargetStale"))
          return
        }
        if (stoppingTextRef.current) return
        if (textEditingTabRef.current !== null) {
          if (textEditingTabRef.current !== tabId) {
            setSubmitError(api.message("toolbarTargetStale"))
            return
          }
          if (!(await stopTextEditing(true))) return
          if (tabId !== toolbarTabRef.current || action === "text") return
        }
        if (pickingTab !== null) {
          if (pickingTab !== tabId) {
            setSubmitError(api.message("toolbarTargetStale"))
            return
          }
          if (pointing === "adjust") finishAdjust()
          else cancelPick()
          return
        }
        switch (action) {
          case "pick":
            void startPick(tabId)
            return
          case "measure":
            void startMeasure(tabId)
            return
          case "adjust": {
            const last = picksRef.current.filter((pick) => pick.tabId === tabId).at(-1)
            if (last) void adjustPick(last.elementId, tabId)
            else void resolveToolTarget(tabId)
            return
          }
          case "text":
            void startTextEditing(tabId)
            return
          case "shot":
            void onAttach("markup", tabId)
            return
        }
      })()
    }
  })

  if (state.kind === "loading") return <PanelSkeleton label={api.message("loading")} />

  if (state.kind === "storage-error") {
    return (
      <Notice
        testId="panel-storage-error"
        title={api.message("storageError")}
        detail={api.message("storageErrorHint")}
        action={api.message("retry")}
        onAction={() => void connect()}
      />
    )
  }

  if (state.kind === "unpaired" || state.kind === "pairing") {
    return (
      <PairScreen
        api={api}
        busy={state.kind === "pairing"}
        needsPermission={!hasPermission}
        failure={state.kind === "unpaired" ? state.failure : undefined}
        disconnected={disconnected}
        onSubmit={(code) => void onPair(code)}
        {...(unsavedPairing ? { onRetrySave: () => void finalizePairing(unsavedPairing) } : {})}
        onLocalMode={() => void enterLocalMode()}
      />
    )
  }

  if (state.kind === "revoked") {
    return (
      <Notice
        testId="panel-revoked"
        title={api.message("revoked")}
        action={api.message("reconnect")}
        onAction={() => {
          resetConnectionState()
          setStalled(null)
          setSubmitError(null)
          setState({ kind: "unpaired" })
        }}
        onLocalMode={() => void enterLocalMode()}
        localModeLabel={api.message("useLocalMode")}
      />
    )
  }

  if (state.kind === "incompatible") {
    return (
      <Notice
        testId="panel-incompatible"
        title={api.message("incompatible")}
        onLocalMode={() => void enterLocalMode()}
        localModeLabel={api.message("useLocalMode")}
      />
    )
  }

  if (state.kind === "host-offline") {
    return (
      <Notice
        testId="panel-offline"
        title={api.message("hostOffline")}
        detail={api.message("hostOfflineHint")}
        action={api.message("retry")}
        onAction={() => void connect()}
        onLocalMode={() => void enterLocalMode()}
        localModeLabel={api.message("useLocalMode")}
      />
    )
  }

  // Derived, not stored. The address the user is agreeing to is a function of
  // what was captured and whether they asked for the query string back — and
  // re-deriving it beats re-extracting the page, which could silently hand
  // back different text than the one they reviewed.
  const captured = state.captured ? withDisplayUrl(state.captured, includeFullUrl) : null
  const hostCapability = state.kind === "ready" ? state.capability : undefined
  const features = captureCapability.features ?? []
  const limits = resolveBrowserContextLimits(captureCapability.limits)
  // What is sent is the capture with the picks and the report after its
  // selection; the editor edits the person's own text, the preview counts all.
  const inspection = captured
    ? inspectionFor(picks, devReport, insights, captured, {
        measurements,
        attachments: hasFeature(captureCapability, "attachments") ? attachments : [],
        textChanges,
        mocks,
        designDiff,
        compare: compareIncluded,
      })
    : ""
  const sendable = captured ? withInspection(captured, inspection, features, limits) : null
  const editorMode: BrowserCaptureMode = captured
    ? captureModeFor(captured, scope, features)
    : "metadata"
  const mode: BrowserCaptureMode = sendable ? captureModeFor(sendable, scope, features) : "metadata"
  const contextBytes = sendable
    ? contextContentBytes(buildPageContext(sendable, scope, features)) +
      extraPages.reduce(
        (sum, page) =>
          sum +
          contextContentBytes(buildPageContext(withDisplayUrl(page, false), "page", features)),
        0
      )
    : 0
  const followUpIds = recent
    .filter((item) => sessionTargetFor(item))
    .map((item) => item.submissionId)
  const conversationTitles = Object.fromEntries(
    recent.flatMap((item) => (item.sessionId ? [[item.sessionId, item.title] as const] : []))
  )

  // Derived at render rather than held in state, so changing the workspace can
  // never leave a target selected that the new workspace does not offer — the
  // Host would refuse that submission, correctly and inexplicably.
  const offeredTargets = targetsForWorkspace(hostCapability?.deliveryTargets, workspaceId)
  const targetId = selectedTargetId(offeredTargets, preferredTargetId)
  const selectedTarget = offeredTargets.find((target) => target.id === targetId)
  const paramsReady = targetParamsSatisfied(selectedTarget, targetParams)
  // A template supplies the instruction, so the free-text box is not the ask
  // for one — showing both would invite two instructions in one turn.
  const needsInstruction = selectedTarget?.kind !== "template"
  // A markup open on a screenshot holds what the person means to send — its
  // marks and their notes — which the attachment does not carry until they
  // apply it. Sending meanwhile would upload the clean shot without them.
  const markupOpen = annotating !== null || annotateBusy
  const canSubmit =
    state.kind === "ready" &&
    !submitting &&
    attachBusy === null &&
    regionSource === null &&
    !markupOpen &&
    Boolean(workspaceId) &&
    paramsReady &&
    (!needsInstruction || Boolean(instruction.trim()))
  const canEyedrop = typeof (window as { EyeDropper?: unknown }).EyeDropper === "function"
  const clearCapture = () => {
    // A capture still being read must not land after this.
    captureSeqRef.current++
    offerCaptureAccess(null)
    setStalled(null)
    setIncludeFullUrl(false)
    // What a lost response was for is gone from the screen with the capture.
    forgetPendingSubmission()
    setExtraPages([])
    setAttachments([])
    setDroppedAttachments(0)
    setRegionSource(null)
    setAnnotating(null)
    releasePicks(picks)
    setPicks([])
    setDetachedPicks([])
    releaseMeasurements(measurements, [])
    setMeasurements([])
    setDetachedMeasures([])
    setTextChanges(null)
    setDevReport(null)
    setInsights(NO_INSIGHTS)
    setDesignDiff(null)
    draftRevRef.current += 1
    void api.removeSession([SESSION_KEYS.draft, SESSION_KEYS.draftEdits]).catch(() => undefined)
    setState((current) =>
      current.kind === "ready" || current.kind === "local"
        ? { ...current, captured: null }
        : current
    )
  }

  const pageId = captured?.tabId ?? null
  const pagePicks = pageId === null ? [] : picks.filter((pick) => pick.tabId === pageId)
  const pageMeasurements =
    pageId === null ? [] : measurements.filter((entry) => entry.tabId === pageId)
  const pageTextChanges =
    textChanges && captured && onPage(textChanges, captured.tabId, captured.rawUrl)
      ? textChanges.changes
      : []
  const inspectionCount = pagePicks.length + pageMeasurements.length + pageTextChanges.length
  const inspectRunning = pickingTab !== null || textEditingTab !== null || toolbarTab !== null
  const toolsRunning =
    recording !== null ||
    overlay !== null ||
    designDiff !== null ||
    (mocks?.rules.some((rule) => rule.enabled) ?? false)
  const density = preferences.density
  const outlineAction = "size-8 shrink-0"

  const connection = (
    <span
      className="flex min-w-0 shrink items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground"
      title={state.kind === "ready" ? state.pairing.baseUrl : api.message("localModeHint")}
      data-testid={state.kind === "ready" ? "panel-paired" : "panel-local"}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden="true" />
      <span className="truncate">
        {state.kind === "ready" ? api.message("panelPaired") : api.message("localModeTitle")}
      </span>
    </span>
  )

  const status = (
    <>
      {state.kind === "ready" ? (
        <>
          <SiteQuestions api={api} conversationTitles={conversationTitles} />
          <AgentControl
            api={api}
            conversationTitles={conversationTitles}
            onManage={() => setView("settings")}
          />
        </>
      ) : null}
      {pickingTab !== null ? (
        <ActivityStrip
          actions={
            <>
              {pointing === "adjust" ? (
                <Button size="sm" onClick={finishAdjust} data-testid="adjust-done">
                  {api.message("adjustDone")}
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={cancelPick} data-testid="pick-cancel">
                {pointing === "measure"
                  ? api.message("measureCancel")
                  : pointing === "adjust"
                    ? api.message("adjustCancel")
                    : api.message("inspectPickCancel")}
              </Button>
            </>
          }
        >
          <p
            role="status"
            className="min-w-0 flex-1 text-[11px] leading-snug"
            data-testid="pick-waiting"
          >
            {pointing === "measure"
              ? api.message("measureWaiting")
              : pointing === "adjust"
                ? api.message("adjustActive")
                : api.message("inspectPicking")}
          </p>
        </ActivityStrip>
      ) : null}
      {textEditingTab !== null ? (
        <ActivityStrip
          testId="text-editing"
          actions={
            <>
              <Button
                size="sm"
                onClick={() => void stopTextEditing(true)}
                data-testid="text-edit-done"
              >
                {api.message("textEditDone")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void stopTextEditing(false)}
                data-testid="text-edit-undo"
              >
                {api.message("textEditUndo")}
              </Button>
            </>
          }
        >
          <p role="status" className="min-w-0 flex-1 text-[11px] leading-snug">
            {api.message("textEditing")}
          </p>
        </ActivityStrip>
      ) : null}
      {recording !== null && view !== "tools" ? (
        <ActivityStrip
          testId="status-recording"
          actions={
            <Button size="sm" variant="outline" onClick={() => setView("tools")}>
              {api.message("statusShow")}
            </Button>
          }
        >
          <p role="status" className="min-w-0 flex-1 text-[11px] leading-snug">
            {api.message("devRecordingSince", [
              new Date(recording.since).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
            ])}
          </p>
        </ActivityStrip>
      ) : null}
      {submitError ? (
        <Alert variant="destructive" data-testid="submit-error">
          <AlertDescription className={captureAccess ? "space-y-2" : undefined}>
            <p>{submitError}</p>
            {captureAccess ? (
              <>
                <p className="break-words [overflow-wrap:anywhere]">
                  {captureAccess.kind === "site"
                    ? api.message("captureAccessHint", [captureAccess.origin])
                    : api.message("captureIdentifyHint")}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-auto min-h-8 max-w-full whitespace-normal py-2"
                  disabled={grantingCaptureAccess}
                  onClick={() => void grantCaptureAccess()}
                >
                  {grantingCaptureAccess
                    ? api.message("attachWorking")
                    : api.message("captureAllowSite")}
                </Button>
              </>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  )
  const hasStatus =
    state.kind === "ready" ||
    pickingTab !== null ||
    textEditingTab !== null ||
    (recording !== null && view !== "tools") ||
    Boolean(submitError)

  const sendPanel = (
    <>
      {state.kind === "local" ? (
        <div className="flex min-w-0 items-center gap-2 rounded-panel border border-border bg-card px-3 py-2">
          <p
            className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground"
            title={api.message("localModeHint")}
          >
            {api.message("localModeHint")}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 px-2 text-[11px]"
            onClick={() => void connectHost()}
          >
            {api.message("connectHost")}
          </Button>
        </div>
      ) : null}
      <PanelSection
        icon={ScanTextIcon}
        tone="info"
        level="h1"
        title={api.message("captureTitle")}
        {...(captured
          ? {
              // Captured: capturing again is a small thing at the top, out
              // of the way of reviewing and sending.
              action: (
                <CaptureActions
                  api={api}
                  compact
                  article={hasFeature(captureCapability, "article")}
                  onCapture={(scope) => void runCapture(scope)}
                />
              ),
            }
          : { subtitle: api.message("captureSubtitle") })}
      >
        {captured ? (
          <>
            <CapturePreview
              api={api}
              page={sendable ?? captured}
              mode={mode}
              limits={captureCapability.limits}
              includeFullUrl={includeFullUrl}
              onToggleFullUrl={setIncludeFullUrl}
            />
            {staleTab ? (
              <Alert data-testid="capture-stale">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                  <span>{api.message("captureStale")}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void runCapture(scope, captured.tabId)}
                    data-testid="capture-stale-recapture"
                  >
                    {api.message("captureRecapture")}
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}
            {droppedAttachments > 0 ? (
              <p
                className="text-[11px] text-muted-foreground"
                data-testid="draft-dropped-attachments"
              >
                {api.message("draftDroppedAttachments", [String(droppedAttachments)])}
              </p>
            ) : null}
            <CaptureEditor
              api={api}
              page={captured}
              mode={editorMode}
              onChange={(next) =>
                setState((current) =>
                  (current.kind === "ready" || current.kind === "local") && current.captured
                    ? {
                        ...current,
                        captured: { ...next, url: current.captured.url },
                      }
                    : current
                )
              }
            />
            {inspectionCount > 0 ? (
              // What the Inspect tab adds to this capture, one click from it.
              <button
                type="button"
                className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-left text-[11px] text-muted-foreground hover:bg-muted"
                onClick={() => setView("inspect")}
                data-testid="inspection-summary"
              >
                <SquareMousePointerIcon className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">
                  {[
                    pagePicks.length
                      ? api.message("inspectionPicks", [String(pagePicks.length)])
                      : null,
                    pageMeasurements.length
                      ? api.message("inspectionMeasures", [String(pageMeasurements.length)])
                      : null,
                    pageTextChanges.length
                      ? api.message("inspectionEdits", [String(pageTextChanges.length)])
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="shrink-0 text-foreground">{api.message("statusShow")}</span>
              </button>
            ) : null}
            {hasFeature(captureCapability, "multi-page") && limits.maxPages > 1 ? (
              <ExtraPages
                api={api}
                pages={extraPages}
                maxExtra={limits.maxPages - 1}
                usedTabIds={[captured.tabId, ...extraPages.map((page) => page.tabId)]}
                totalBytes={contextBytes}
                budgetBytes={limits.totalContextBytes}
                onAdd={addExtraPage}
                onRemove={(index) =>
                  setExtraPages((current) => current.filter((_, at) => at !== index))
                }
              />
            ) : null}
            {hasFeature(captureCapability, "attachments") ? (
              regionSource ? (
                <RegionCropper
                  api={api}
                  src={regionSource.src}
                  onCancel={() => setRegionSource(null)}
                  onConfirm={(rect) => void onRegionChosen(rect)}
                />
              ) : annotating ? (
                <ImageAnnotator
                  // A fresh markup per screenshot, not one carried between them.
                  key={annotating.id}
                  api={api}
                  src={annotating.src}
                  initial={annotating.shapes}
                  saving={annotateBusy}
                  onCancel={() => setAnnotating(null)}
                  onConfirm={(shapes) => void onAnnotated(shapes)}
                />
              ) : (
                <AttachmentsBar
                  api={api}
                  attachments={attachments}
                  max={limits.maxAttachments}
                  canAttachPdf={captured.isPdf === true}
                  busy={attachBusy}
                  progress={uploadProgress}
                  onAttach={(action) => void onAttach(action)}
                  onRemove={(id) =>
                    setAttachments((current) => current.filter((entry) => entry.id !== id))
                  }
                  onAnnotate={openAnnotator}
                />
              )
            ) : null}
            {/* Only when there is a choice. A Host that offers one target — an
                older one, or a browser that has started nothing yet — would
                otherwise get a dropdown whose every state is the same. */}
            {offeredTargets.length > 1 ? (
              <div className="space-y-1.5">
                <Label htmlFor="cognia-target" className="text-xs text-muted-foreground">
                  {api.message("targetLabel")}
                </Label>
                <Select
                  value={targetId ?? undefined}
                  onValueChange={(next) => {
                    setPreferredTargetId(next)
                    // Rebuilt rather than merged: carrying one template's
                    // answers into another's field of the same name would
                    // silently reuse a value nobody re-read.
                    setTargetParams(
                      initialTargetParams(
                        offeredTargets.find((target) => target.id === next)?.params
                      )
                    )
                  }}
                >
                  <SelectTrigger id="cognia-target" className="w-full" data-testid="target-select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {offeredTargets.map((target) => (
                      // The label is the item's only child, as with workspaces:
                      // a nested element leaves the option with no accessible
                      // name and the listbox unusable by keyboard.
                      <SelectItem key={target.id} value={target.id}>
                        {targetLabel(target, api.message)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {selectedTarget?.params?.length ? (
              <div className="space-y-2" data-testid="target-params">
                <p className="text-xs text-muted-foreground">{api.message("targetParamsTitle")}</p>
                {selectedTarget.params.map((param) => (
                  <div key={param.id} className="space-y-1">
                    <Label
                      htmlFor={`cognia-param-${param.id}`}
                      className="text-xs text-muted-foreground"
                    >
                      {param.label}
                    </Label>
                    {param.kind === "enum" && param.options?.length ? (
                      <Select
                        value={targetParams[param.id] ?? undefined}
                        onValueChange={(next) =>
                          setTargetParams((current) => ({
                            ...current,
                            [param.id]: next,
                          }))
                        }
                      >
                        <SelectTrigger
                          id={`cognia-param-${param.id}`}
                          className="w-full"
                          data-testid={`param-${param.id}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {param.options.map((option) => (
                            <SelectItem key={option} value={option}>
                              {option}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Textarea
                        id={`cognia-param-${param.id}`}
                        rows={param.multiline ? 3 : 1}
                        value={targetParams[param.id] ?? ""}
                        onChange={(event) =>
                          setTargetParams((current) => ({
                            ...current,
                            [param.id]: event.target.value,
                          }))
                        }
                        aria-label={param.label}
                        data-testid={`param-${param.id}`}
                      />
                    )}
                    {param.description ? (
                      <p className="text-[11px] text-muted-foreground">{param.description}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            {stalled ? (
              // Not the error alert: nothing failed. The Host has the capture
              // and is waiting for its runtime, and the remedy is this button.
              <Alert data-testid="submit-stalled">
                <AlertTitle>{api.message("statusHostUnavailable")}</AlertTitle>
                <AlertDescription className="space-y-2">
                  <p>{api.message("reasonNoRuntime")}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void onSubmit()}
                    disabled={submitting}
                    data-testid="submit-retry"
                  >
                    {submitting ? api.message("submitting") : api.message("retry")}
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2.5">
            <p
              className="truncate text-xs text-muted-foreground"
              title={api.message("captureEmpty")}
              data-testid="capture-empty"
            >
              {api.message("captureEmpty")}
            </p>
          </div>
        )}
        {/* Always offered, captured or not. Re-capturing is how a user sends
            the whole page after seeing that only their selection was picked
            up, and how they refresh a capture after the page changed under
            them. */}
        {captured ? null : (
          <>
            <CaptureActions
              api={api}
              compact={false}
              article={hasFeature(captureCapability, "article")}
              onCapture={(scope) => void runCapture(scope)}
            />
            {/* The least access first. The toolbar icon, the page's context
                menu and the shortcut each give this tab for the moment
                (activeTab); a site is asked for only when a page needs it,
                below. Access to every website is a standing choice, made in
                Settings rather than offered beside the first capture. */}
            <p className="text-[11px] text-muted-foreground" data-testid="capture-access-hint">
              {api.message("captureActiveTabHint")}
            </p>
          </>
        )}
      </PanelSection>

      {hostCapability ? (
        <PanelSection
          icon={HistoryIcon}
          title={api.message("recentTitle")}
          subtitle={api.message("recentSubtitle")}
          collapsible
        >
          <RecentList
            api={api}
            items={recent}
            failureCodes={failureCodes}
            answers={answers}
            expanded={expanded}
            onToggleAnswer={toggleAnswer}
            onStop={(submissionId) => void stopTask(submissionId)}
            stopping={stopping}
            {...(hasFeature(hostCapability, "list-paging")
              ? {
                  query,
                  onQueryChange: setQuery,
                  hasMore: Boolean(nextPageToken),
                  onLoadMore: () => void loadMore(),
                  loadingMore,
                }
              : {})}
            followUpIds={followUpIds}
            onFollowUp={(item) => void onFollowUp(item)}
          />
        </PanelSection>
      ) : null}
    </>
  )

  const copyLabel = contextCopied ? api.message("copyContextDone") : api.message("copyContext")
  const copyIcon = contextCopied ? (
    <CheckIcon className="size-3.5 text-success" aria-hidden="true" />
  ) : (
    <CopyIcon className="size-3.5" aria-hidden="true" />
  )
  const copyContext = () =>
    void copyText(
      promptForClipboard(
        captured ?? { title: "", url: "" },
        instruction,
        inspection,
        editorMode,
        extraPages.map((page) => withDisplayUrl(page, false))
      )
    )
  const exportBundle = (chosen: ReadonlySet<string>) => {
    if (!captured) return
    const bundle = evidenceBundle({
      page: captured,
      instruction,
      inspection,
      mode: editorMode,
      extraPages: extraPages.map((page) => withDisplayUrl(page, false)),
      attachments,
      chosen,
      now: now(),
    })
    downloadBlob(bundle.name, new Blob([bundle.bytes as BlobPart], { type: "application/zip" }))
    setBundling(false)
  }
  // Offered once there is a file to carry; the Markdown alone only names them.
  const bundleButton =
    attachments.length > 0 ? (
      <Button
        variant="outline"
        size="icon"
        className={outlineAction}
        onClick={() => setBundling((current) => !current)}
        aria-label={api.message("exportBundle")}
        aria-pressed={bundling}
        title={api.message("exportBundle")}
        data-testid="export-bundle"
      >
        <ArchiveIcon className="size-3.5" aria-hidden="true" />
      </Button>
    ) : null
  const bundleChooser =
    bundling && attachments.length > 0 ? (
      <EvidenceExport
        api={api}
        attachments={attachments}
        onDownload={exportBundle}
        onCancel={() => setBundling(false)}
      />
    ) : null
  const exportContext = () => {
    if (!captured) return
    downloadText(
      exportFileName(captured.title, now()),
      exportMarkdown(
        captured,
        instruction,
        inspection,
        attachments.map((attachment) => attachment.name),
        now(),
        editorMode,
        extraPages.map((page) => withDisplayUrl(page, false))
      )
    )
  }
  const clearButton = (
    <Button
      variant="outline"
      size="icon"
      className={cn(outlineAction, "hover:border-destructive/40 hover:text-destructive")}
      onClick={clearCapture}
      aria-label={api.message("clearCapture")}
      title={api.message("clearCapture")}
      data-testid="clear-capture"
    >
      <Trash2Icon className="size-3.5" aria-hidden="true" />
    </Button>
  )

  const composer = captured ? (
    <div className="space-y-1.5">
      {hostCapability ? (
        <div className="flex min-w-0 items-center gap-2">
          <Label
            htmlFor="cognia-workspace"
            className="shrink-0 text-[11px] font-normal text-muted-foreground"
          >
            {api.message("workspaceLabel")}
          </Label>
          <Select value={workspaceId ?? undefined} onValueChange={setWorkspaceId}>
            <SelectTrigger
              id="cognia-workspace"
              size="sm"
              className="h-7 min-w-0 flex-1 text-xs"
              data-testid="workspace-select"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {hostCapability.workspaces.map((workspace) => (
                // The label is the item's only child on purpose: a nested
                // element leaves the option with no accessible name, and a
                // listbox of unnamed options is unusable by keyboard.
                <SelectItem key={workspace.id} value={workspace.id}>
                  {workspace.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {needsInstruction ? (
        <>
          <PromptTools api={api} instruction={instruction} onUse={(text) => setInstruction(text)} />
          <Textarea
            ref={instructionRef}
            rows={density === "comfortable" ? 3 : 2}
            className="max-h-40 min-h-0 overflow-y-auto"
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => {
              // Ctrl/⌘+Enter sends, as in every chat box; Enter alone is a line.
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && canSubmit) {
                event.preventDefault()
                void onSubmit()
              }
            }}
            placeholder={api.message("instructionPlaceholder")}
            aria-label={api.message("instructionPlaceholder")}
            data-testid="instruction"
          />
        </>
      ) : null}
      {bundleChooser}
      {hostCapability && markupOpen ? (
        <p className="text-[11px] text-muted-foreground" data-testid="submit-markup-open">
          {api.message("submitMarkupOpen")}
        </p>
      ) : null}
      {hostCapability ? (
        // Sending is the way out; copying and exporting the same reviewed
        // context, for an editor's agent or an issue, sit beside it.
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="icon"
            className={outlineAction}
            onClick={copyContext}
            aria-label={copyLabel}
            title={copyLabel}
            data-testid="copy-context"
          >
            {copyIcon}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className={outlineAction}
            onClick={exportContext}
            aria-label={api.message("exportContext")}
            title={api.message("exportContext")}
            data-testid="export-context"
          >
            <DownloadIcon className="size-3.5" aria-hidden="true" />
          </Button>
          {bundleButton}
          {clearButton}
          <Button
            className="h-8 min-w-0 flex-1"
            onClick={() => void onSubmit()}
            disabled={!canSubmit}
            title={api.message("submitShortcutHint")}
            data-testid="submit"
          >
            <SendIcon className="size-4" aria-hidden="true" />
            <span className="truncate">
              {submitting ? api.message("submitting") : api.message("submit")}
            </span>
          </Button>
        </div>
      ) : (
        // Without a Host, copying and exporting are the ways out.
        <div className="flex items-center gap-1.5">
          <Button
            className="h-8 min-w-0 flex-1 px-2 text-xs"
            onClick={copyContext}
            data-testid="copy-context"
          >
            {copyIcon}
            <span className="truncate">{copyLabel}</span>
          </Button>
          <Button
            variant="outline"
            className="h-8 min-w-0 flex-1 px-2 text-xs"
            onClick={exportContext}
            data-testid="export-context"
          >
            <DownloadIcon className="size-3.5" aria-hidden="true" />
            <span className="truncate">{api.message("exportContext")}</span>
          </Button>
          {bundleButton}
          {clearButton}
        </div>
      )}
    </div>
  ) : null

  const inspectPanel = (
    <>
      <PanelSection
        icon={SquareMousePointerIcon}
        tone="success"
        title={api.message("inspectSectionTitle")}
        subtitle={api.message("inspectSectionSubtitle")}
      >
        <div className="grid grid-cols-2 gap-2">
          <ToolTile
            icon={MousePointer2Icon}
            tone="info"
            label={api.message("inspectPick")}
            hint={api.message("inspectTilePickHint")}
            pressed={pickingTab !== null && pointing === "pick"}
            disabled={pickingTab !== null || picks.length >= MAX_PICKS}
            onClick={() => void startPick()}
            testId="pick-element"
          />
          <ToolTile
            icon={RulerIcon}
            tone="warning"
            label={api.message("measureStart")}
            hint={api.message("inspectTileMeasureHint")}
            pressed={pickingTab !== null && pointing === "measure"}
            disabled={pickingTab !== null || measurements.length >= MAX_MEASUREMENTS}
            onClick={() => void startMeasure()}
            testId="measure-element"
          />
          <ToolTile
            icon={PencilLineIcon}
            tone="success"
            label={api.message("textEditStart")}
            hint={api.message("inspectTileTextHint")}
            pressed={textEditingTab !== null}
            disabled={pickingTab !== null || textEditingTab !== null}
            onClick={() => void startTextEditing()}
            testId="text-edit-start"
          />
          <ToolTile
            icon={PanelLeftIcon}
            label={toolbarTab !== null ? api.message("toolbarHide") : api.message("toolbarShow")}
            hint={api.message("toolbarToggleHint")}
            pressed={toolbarTab !== null}
            onClick={() => void toggleToolbar()}
            testId="toolbar-toggle"
          />
        </div>
        {toolbarTab !== null ? (
          <div className="flex items-start justify-between gap-2 rounded-lg bg-muted/50 px-2.5 py-2">
            <Label htmlFor="cognia-toolbar-snap" className="flex-col items-start gap-0.5 text-xs">
              <span>{api.message("toolbarSnapLabel")}</span>
              <span className="font-normal text-muted-foreground">
                {api.message("toolbarSnapHint")}
              </span>
            </Label>
            <Switch
              id="cognia-toolbar-snap"
              checked={preferences.toolbarSnap}
              onCheckedChange={(next) => void updatePreferences({ toolbarSnap: next })}
              data-testid="toolbar-snap"
            />
          </div>
        ) : null}
        {captured ? (
          <>
            <PickedElements
              api={api}
              elements={pagePicks}
              detached={detachedPicks}
              busy={pickBusy}
              canShoot={
                hasFeature(captureCapability, "attachments") &&
                attachments.length < limits.maxAttachments
              }
              preview={inspection}
              onChange={updatePick}
              onRemove={removePick}
              onLocate={(elementId) => void locatePick(elementId, false)}
              onShoot={(elementId) => void locatePick(elementId, true)}
              onAdjust={(elementId) => void adjustPick(elementId)}
              {...(canEyedrop ? { onEyedrop: eyedrop } : {})}
            />
            <PickComparisonCard
              api={api}
              picks={pagePicks}
              included={compareIncluded}
              onInclude={setCompareIncluded}
            />
            <Measurements
              api={api}
              measurements={pageMeasurements}
              detached={detachedMeasures}
              busy={measureBusy}
              onNote={(id, note) =>
                setMeasurements((current) =>
                  current.map((entry) => (entry.id === id ? { ...entry, note } : entry))
                )
              }
              onShow={(id) => void showMeasurement(id)}
              onRemove={removeMeasurement}
            />
            <TextChanges
              api={api}
              changes={pageTextChanges}
              onRemove={(index) =>
                setTextChanges((current) =>
                  current
                    ? { ...current, changes: current.changes.filter((_, at) => at !== index) }
                    : current
                )
              }
            />
          </>
        ) : null}
      </PanelSection>

      <CollapsibleCard>
        <PageAudit
          api={api}
          defaultOpen
          insights={
            captured ? insightsForTab(insights, captured.tabId, captured.rawUrl) : NO_INSIGHTS
          }
          busy={auditBusy}
          issueBusy={issueBusy}
          pickedIds={picks.map((pick) => pick.elementId)}
          canPick={picks.length < MAX_PICKS}
          pickedColors={pickedColors}
          canEyedrop={canEyedrop}
          onRun={(kind) => void onRunInsight(kind)}
          onInclude={onIncludeInsight}
          onShowIssue={(issue) => void onShowIssue(issue)}
          onPickIssue={(issue) => void onPickIssue(issue)}
          onShowLayoutIssue={(issue) => void onShowLayoutIssue(issue)}
          onPickLayoutIssue={(issue) => void onPickLayoutIssue(issue)}
          focusNumbers={focusNumbers}
          onToggleFocusNumbers={onToggleFocusNumbers}
          onShowFocusIssue={(issue) => void onShowFocusIssue(issue)}
          onPickFocusIssue={(issue) => void onPickFocusIssue(issue)}
          onEyedropper={() => void onEyedropper()}
        />
      </CollapsibleCard>
    </>
  )

  const toolsPanel = (
    <CollapsibleCard>
      <PageTools
        api={api}
        defaultOpen
        // Shown while it is about the page in the panel, or before any capture.
        recordingSince={
          recording && (!captured || recording.tabId === captured.tabId) ? recording.since : null
        }
        report={
          devReport && captured && onPage(devReport, captured.tabId, captured.rawUrl)
            ? devReport
            : null
        }
        overlay={overlay}
        busy={toolBusy}
        onRecord={() => void onRecord()}
        onAttachReport={() => void onAttachReport()}
        onReportChange={(text) =>
          setDevReport((current) => (current ? { ...current, text } : current))
        }
        onRemoveReport={() => setDevReport(null)}
        onOverlayFile={(file) => void onOverlayFile(file)}
        onOverlayChange={onOverlayChange}
        onOverlayRemove={onOverlayRemove}
        onViewport={(preset) => void onViewport(preset)}
        designDiff={
          designDiff && (!captured || onPage(designDiff, captured.tabId, captured.rawUrl))
            ? designDiff
            : null
        }
        onCompare={() => void onCompareDesign()}
        onRemoveDiff={removeDesignDiff}
        childrenActive={mocks !== null || designDiff !== null}
      >
        <RequestMocks
          api={api}
          rules={mocks?.rules ?? []}
          hits={mocks?.hits ?? null}
          busy={toolBusy !== null}
          onAdd={(rule) => void applyMocks([...(mocks?.rules ?? []), rule])}
          onRemove={(id) => void applyMocks((mocks?.rules ?? []).filter((rule) => rule.id !== id))}
          onToggle={(id, enabled) =>
            void applyMocks(
              (mocks?.rules ?? []).map((rule) => (rule.id === id ? { ...rule, enabled } : rule))
            )
          }
          onClear={() => void applyMocks([])}
          onRefresh={() =>
            void (mocks?.hits && !mocks.hits.installed ? applyMocks(mocks.rules) : refreshMocks())
          }
          onPoll={pollMocks}
          canKeep={/^https?:/.test(mocks?.url ?? "")}
          onKeep={(keep) => void keepMocks(keep)}
          onSaveAsRules={saveMocksAsRules}
        />
        <NetworkRules api={api} currentHost={hostOf(state.captured?.url)} />
        <Recordings
          api={api}
          currentTab={state.captured ? { id: state.captured.tabId, url: state.captured.url } : null}
          conversationTitles={conversationTitles}
        />
      </PageTools>
    </CollapsibleCard>
  )

  const settingsPanel = (
    <PanelSection
      icon={Settings2Icon}
      title={api.message("settingsTitle")}
      subtitle={api.message("settingsSubtitle")}
    >
      {state.kind === "ready" ? (
        <p className="font-mono text-[11px] text-muted-foreground" data-testid="diagnostics">
          {api.message("diagnostics")}: {state.pairing.baseUrl}
        </p>
      ) : null}
      <ExtensionSettings api={api} />
      <SiteAccess
        api={api}
        onGranted={() => {
          if (captureAccessRef.current) {
            offerCaptureAccess(null)
            setSubmitError(null)
          }
        }}
      />
      {hostCapability && hasFeature(hostCapability, "browser-agent") ? (
        <div className="space-y-1 border-t border-border pt-2">
          <h3 className="text-xs font-semibold">{api.message("agentTitle")}</h3>
          <AgentSettings
            api={api}
            driveAllowed={hostCapability.driveAllowed === true}
            conversationTitles={conversationTitles}
          />
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="cognia-appearance" className="text-xs text-muted-foreground">
            {api.message("appearanceLabel")}
          </Label>
          <Select
            value={override}
            onValueChange={(next) => {
              if (!isAppearanceOverride(next)) return
              void chooseAppearance(next, hostCapability?.followsSystem)
            }}
          >
            <SelectTrigger
              id="cognia-appearance"
              className="w-full"
              data-testid="appearance-select"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {APPEARANCE_OVERRIDES.map((option) => (
                <SelectItem key={option} value={option}>
                  {state.kind === "local" && option === "follow-host"
                    ? api.message("appearanceSystem")
                    : appearanceOverrideMessage(option, api.message)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="cognia-density" className="text-xs text-muted-foreground">
            {api.message("densityLabel")}
          </Label>
          <Select
            value={density}
            onValueChange={(next) => {
              if (isPanelDensity(next)) void updatePreferences({ density: next })
            }}
          >
            <SelectTrigger id="cognia-density" className="w-full" data-testid="density-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PANEL_DENSITIES.map((option) => (
                <SelectItem key={option} value={option}>
                  {option === "compact"
                    ? api.message("densityCompact")
                    : api.message("densityComfortable")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {hostCapability ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLocalCleared(false)
              setConfirming("disconnect")
            }}
            aria-expanded={confirming === "disconnect"}
            data-testid="disconnect"
          >
            {api.message("disconnect")}
          </Button>
        ) : null}
        {hostCapability ? (
          <Button variant="outline" size="sm" onClick={() => void enterLocalMode()}>
            {api.message("useLocalMode")}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setLocalCleared(false)
            setConfirming("clear-local")
          }}
          aria-expanded={confirming === "clear-local"}
          data-testid="clear-local"
        >
          {api.message("clearLocal")}
        </Button>
      </div>
      {/* Inline rather than a modal: the panel is 320px wide, and a dialog
          over it would cover the very settings the question is about. Both
          actions are one click from irreversible — disconnecting destroys the
          only copy of this browser's key — so each asks once, in words that
          say what will and will not go. */}
      {confirming === "disconnect" ? (
        <ConfirmAction
          testId="confirm-disconnect"
          title={api.message("disconnectConfirmTitle")}
          detail={api.message("disconnectConfirmDetail")}
          confirmLabel={api.message("disconnect")}
          cancelLabel={api.message("cancel")}
          onConfirm={() => void disconnect()}
          onCancel={() => setConfirming(null)}
        />
      ) : null}
      {confirming === "clear-local" ? (
        <ConfirmAction
          testId="confirm-clear-local"
          title={api.message("clearLocalConfirmTitle")}
          detail={api.message("clearLocalConfirmDetail")}
          confirmLabel={api.message("clearLocal")}
          cancelLabel={api.message("cancel")}
          onConfirm={() => void clearLocal()}
          onCancel={() => setConfirming(null)}
        />
      ) : null}
      {localCleared ? (
        <p
          role="status"
          className="text-[11px] text-muted-foreground"
          data-testid="clear-local-done"
        >
          {api.message("clearLocalDone")}
        </p>
      ) : null}
    </PanelSection>
  )

  return (
    <PanelShell
      api={api}
      local={state.kind === "local"}
      view={view}
      onView={setView}
      density={density}
      connection={connection}
      status={hasStatus ? status : null}
      activity={{
        inspect: inspectionCount > 0 ? inspectionCount : inspectRunning,
        tools: toolsRunning,
      }}
      composer={composer}
      panels={{
        send: sendPanel,
        inspect: inspectPanel,
        tools: toolsPanel,
        settings: settingsPanel,
      }}
    />
  )
}

const EMPTY: BrowserContextSubmissionSummaryV1[] = []

/**
 * Capture this page, the whole page, or its article: big buttons before
 * anything is captured, small icon buttons in the card's heading after.
 */
function CaptureActions({
  api,
  compact,
  article,
  onCapture,
}: {
  api: BrowserApi
  compact: boolean
  article: boolean
  onCapture: (scope: "auto" | "page" | "article") => void
}) {
  const actions = [
    {
      scope: "auto" as const,
      testId: "capture-now",
      label: compact ? api.message("captureRecapture") : api.message("captureNow"),
      icon: compact ? RefreshCwIcon : CameraIcon,
    },
    {
      scope: "page" as const,
      testId: "capture-whole-page",
      label: api.message("captureWholePage"),
      icon: ScanLineIcon,
    },
    ...(article
      ? [
          {
            scope: "article" as const,
            testId: "capture-article",
            label: api.message("captureArticle"),
            icon: FileTextIcon,
          },
        ]
      : []),
  ]
  if (compact)
    return (
      <div className="flex shrink-0 items-center gap-0.5">
        {actions.map(({ scope, testId, label, icon: Icon }) => (
          <Button
            key={scope}
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground hover:text-foreground"
            title={label}
            onClick={() => onCapture(scope)}
            data-testid={testId}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            <span className="sr-only">{label}</span>
          </Button>
        ))}
      </div>
    )
  return (
    <div className="grid grid-cols-2 gap-2">
      {actions.map(({ scope, testId, label, icon: Icon }, index) => (
        <Button
          key={scope}
          variant={index === 0 ? "default" : "outline"}
          size="sm"
          className={cn("min-w-0 px-2", (index === 0 || actions.length === 2) && "col-span-2")}
          onClick={() => onCapture(scope)}
          data-testid={testId}
        >
          <Icon className="size-3.5" aria-hidden="true" />
          <span className="min-w-0 truncate">{label}</span>
        </Button>
      ))}
    </div>
  )
}

/**
 * The inspection Markdown for one captured tab: its picks and measurements,
 * the notes on marked-up screenshots, its report and checks.
 */
/** The simulated responses installed on a tab, and how often each has matched. */
interface MocksState {
  tabId: number
  /** The page the tab was on when the rules last changed, for keeping them across reloads. */
  url: string
  /** The page whose site keeps them across reloads; null when they end with the page. */
  keptUrl: string | null
  rules: RequestMock[]
  hits: MockHits | null
}

function inspectionFor(
  picks: readonly PickedElement[],
  report: DevReport | null,
  insights: PageInsights,
  page: Pick<CapturedPage, "tabId" | "rawUrl">,
  {
    measurements = [],
    attachments = [],
    textChanges = null,
    mocks = null,
    designDiff = null,
    compare = false,
  }: {
    measurements?: readonly Measurement[]
    attachments?: readonly PendingAttachment[]
    textChanges?: { tabId: number; pageUrl?: string; changes: TextChange[] } | null
    mocks?: MocksState | null
    designDiff?: DesignDiff | null
    /** Send how the tab's picks differ, as the person asked. */
    compare?: boolean
  } = {}
): string {
  const { tabId, rawUrl } = page
  // Read from this page — the captured tab at the captured address. A check
  // run before the tab moved on describes another page and stays out.
  const { context, reports } = insightSections(insights, tabId, rawUrl)
  const elements = picks.filter((pick) => pick.tabId === tabId)
  const comparison = compare ? comparePicks(elements) : null
  return inspectionMarkdown({
    context,
    elements,
    reports: [
      comparison ? comparisonMarkdown(comparison) : null,
      measurementsMarkdown(measurements.filter((entry) => entry.tabId === tabId)),
      textChanges && onPage(textChanges, tabId, rawUrl)
        ? textChangesMarkdown(textChanges.changes)
        : null,
      designDiff && onPage(designDiff, tabId, rawUrl) ? designDiffMarkdown(designDiff) : null,
      annotationsMarkdown(
        attachments.map((attachment) => ({
          name: attachment.name,
          shapes: attachment.annotation?.shapes ?? [],
        }))
      ),
      // Before the report, so its staged failures are read as staged.
      mocks?.tabId === tabId ? mocksMarkdown(mocks.rules, mocks.hits) : null,
      report && onPage(report, tabId, rawUrl) ? report.text : null,
      ...reports,
    ],
  })
}

/**
 * Save text as a file through the page's own download, which needs no
 * permission: the person clicked, and the file goes where their downloads go.
 */
function downloadText(name: string, text: string) {
  downloadBlob(name, new Blob([text], { type: "text/markdown;charset=utf-8" }))
}

function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** The browser's screen eyedropper, where it has one. */
interface EyeDropperLike {
  open(): Promise<{ sRGBHex: string }>
}

/**
 * Whether this browser's system theme is dark.
 *
 * Guarded because `matchMedia` is absent in a jsdom test and, historically, in
 * some extension contexts. Defaulting to `false` there means "no preference
 * expressed", which leaves the Host's own setting standing rather than forcing
 * a mode nobody asked for.
 */
function prefersDark(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : false
}

/**
 * The address as it will actually be sent.
 *
 * Derived at render rather than stored, so toggling "include the full address"
 * cannot drift from what was captured — and re-deriving beats re-extracting,
 * which could silently hand back different page text than the one the user
 * reviewed. A capture that no longer normalizes keeps the URL it was captured
 * with; the submit path re-checks the scheme anyway.
 */
function withDisplayUrl(page: CapturedPage, includeFullUrl: boolean): CapturedPage {
  const decision = normalizeCaptureUrl(page.rawUrl, includeFullUrl)
  return decision.ok ? { ...page, url: decision.url } : page
}

function Notice({
  testId,
  title,
  detail,
  action,
  onAction,
  onLocalMode,
  localModeLabel,
}: {
  testId: string
  title: string
  detail?: string
  action?: string
  onAction?: () => void
  onLocalMode?: () => void
  localModeLabel?: string
}) {
  return (
    <div className="space-y-2 p-4" data-testid={testId}>
      <Alert>
        <AlertTitle>{title}</AlertTitle>
        {detail ? <AlertDescription>{detail}</AlertDescription> : null}
      </Alert>
      {action && onAction ? (
        <Button variant="outline" onClick={onAction}>
          {action}
        </Button>
      ) : null}
      {onLocalMode ? (
        <Button variant="outline" onClick={onLocalMode}>
          {localModeLabel}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * An inline "are you sure", for a setting that cannot be taken back.
 *
 * `role="alertdialog"` so assistive technology announces it as a question
 * that needs an answer, and focus moves to the safe choice: an accidental
 * Enter keeps things as they were.
 */
function ConfirmAction({
  testId,
  title,
  detail,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  testId: string
  title: string
  detail: string
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    cancelRef.current?.focus()
  }, [])
  return (
    <div
      role="alertdialog"
      aria-labelledby={`${testId}-title`}
      aria-describedby={`${testId}-detail`}
      className="space-y-2 rounded-control border border-destructive/40 bg-destructive/5 p-2.5"
      data-testid={testId}
    >
      <p id={`${testId}-title`} className="text-xs font-medium">
        {title}
      </p>
      <p id={`${testId}-detail`} className="text-[11px] text-muted-foreground">
        {detail}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button ref={cancelRef} variant="ghost" size="sm" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          onClick={onConfirm}
          data-testid={`${testId}-confirm`}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  )
}

/**
 * The shape of the ready panel, while storage and the Host are being asked.
 *
 * An empty box read as "the extension is broken" for however long the Host
 * took to answer. The blocks mirror what replaces them — a heading, the
 * capture prompt, its two buttons, the recent list — so nothing jumps when the
 * real content lands. The pulse is `motion-safe` only: a reduced-motion
 * preference gets still placeholders.
 */
function PanelSkeleton({ label }: { label: string }) {
  const block = "animate-none motion-safe:animate-pulse"
  return (
    <div
      className="flex flex-col gap-4 p-3"
      role="status"
      aria-busy="true"
      aria-label={label}
      data-testid="panel-loading"
    >
      <div className="space-y-2">
        <Skeleton className={`${block} h-4 w-28`} />
        <Skeleton className={`${block} h-3 w-full`} />
        <Skeleton className={`${block} h-3 w-4/5`} />
        <div className="flex gap-2 pt-1">
          <Skeleton className={`${block} h-8 w-28`} />
          <Skeleton className={`${block} h-8 w-32`} />
        </div>
      </div>
      <div className="space-y-2">
        <Skeleton className={`${block} h-3 w-16`} />
        <Skeleton className={`${block} h-14 w-full`} />
        <Skeleton className={`${block} h-14 w-full`} />
      </div>
      <span className="sr-only">{label}</span>
    </div>
  )
}
