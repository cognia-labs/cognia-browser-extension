// The recorder for a tab that is recording for a test, in the isolated world
// (`recordings/recorder.ts`). Registered at `document_start` for the sites
// being recorded, it starts held — listening at once, sending nothing — and
// asks the worker whether this tab is one of them: confirmed, it sends what
// it held; otherwise it goes without a trace. Put in by the worker after a
// load, it is started (or confirmed) by the worker instead.
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script"

import { installTestRecorder } from "@ext/src/lib/recordings/recorder"

export default defineUnlistedScript(() => {
  const install = (
    synthetic: boolean,
    held: boolean,
    meta?: { recordingId?: string; generation?: number }
  ) =>
    installTestRecorder({
      win: window,
      send: (step, stepMeta) =>
        void chrome.runtime.sendMessage({
          kind: "cognia-recording-step",
          step,
          ...(stepMeta?.recordingId ? { recordingId: stepMeta.recordingId } : {}),
          ...(stepMeta?.generation !== undefined ? { generation: stepMeta.generation } : {}),
        }),
      stop: (recordingId) =>
        void chrome.runtime.sendMessage({
          kind: "cognia-recording-stop",
          ...(recordingId ? { recordingId } : {}),
        }),
      labels: {
        recording: chrome.i18n.getMessage("recorderBadgeRecording"),
        check: chrome.i18n.getMessage("recorderBadgeCheck"),
        checking: chrome.i18n.getMessage("recorderBadgeChecking"),
        cancel: chrome.i18n.getMessage("recorderBadgeCancel"),
        stop: chrome.i18n.getMessage("recorderBadgeStop"),
      },
      held,
      ...(meta?.recordingId !== undefined ? { recordingId: meta.recordingId } : {}),
      ...(meta?.generation !== undefined ? { generation: meta.generation } : {}),
      ...(synthetic ? { trusted: () => true } : {}),
    })
  // The worker knows the tab records: a held recorder it finds is confirmed.
  globalThis.__cogniaStartTestRecorder = (synthetic, recordingId, generation) => {
    const meta = {
      ...(recordingId !== undefined ? { recordingId } : {}),
      ...(generation !== undefined ? { generation } : {}),
    }
    install(synthetic, false, meta).confirm(synthetic, meta)
    return true
  }
  const recorder = install(false, true)
  void chrome.runtime.sendMessage({ kind: "cognia-recording-ask" }).then(
    (answer: { synthetic?: unknown; recordingId?: unknown; generation?: unknown } | null) => {
      if (answer && typeof answer === "object") {
        recorder.confirm(answer.synthetic === true, {
          ...(typeof answer.recordingId === "string" ? { recordingId: answer.recordingId } : {}),
          ...(typeof answer.generation === "number" ? { generation: answer.generation } : {}),
        })
      } else recorder.discard()
    },
    () => recorder.discard()
  )
})
