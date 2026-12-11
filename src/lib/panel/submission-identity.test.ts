import {
  PENDING_SUBMISSION_TTL_MS,
  isPendingForOwner,
  parsePendingSubmission,
  serializePendingSubmission,
  submissionDigest,
} from "./submission-identity"

const shot = (bytes: number[], name = "shot.png") => ({
  name,
  mediaType: "image/png",
  kind: "screenshot",
  bytes: new Uint8Array(bytes),
})

describe("submissionDigest", () => {
  it("tells apart requests of the same length, and matches the same request", async () => {
    const alpha = await submissionDigest({ instruction: "Alpha" }, [])
    const bravo = await submissionDigest({ instruction: "Bravo" }, [])
    expect(alpha).toMatch(/^[0-9a-f]{64}$/)
    expect(bravo).not.toBe(alpha)
    expect(await submissionDigest({ instruction: "Alpha" }, [])).toBe(alpha)
  })

  it("covers the attachments' bytes, not only their size and id", async () => {
    const one = await submissionDigest({ instruction: "x" }, [shot([1, 2, 3])])
    const swapped = await submissionDigest({ instruction: "x" }, [shot([3, 2, 1])])
    const renamed = await submissionDigest({ instruction: "x" }, [shot([1, 2, 3], "other.png")])
    expect(swapped).not.toBe(one)
    expect(renamed).not.toBe(one)
  })
})

describe("parsePendingSubmission", () => {
  const digest = "a".repeat(64)

  it("keeps a current legacy record and marks it for Host reconciliation", () => {
    expect(parsePendingSubmission({ digest, submissionId: "s", savedAt: 10 }, 20)).toEqual({
      digest,
      submissionId: "s",
      attemptKey: "s",
      receipt: "unknown",
      legacy: true,
      savedAt: 10,
    })
  })

  it("keeps a full body-less record with attempt key, receipt status and owner", () => {
    const parsed = parsePendingSubmission(
      {
        digest,
        submissionId: "s",
        attemptKey: "k-2",
        receipt: "host_unavailable",
        owner: "http://127.0.0.1:27891#dev-1",
        savedAt: 10,
      },
      20
    )
    expect(parsed).toEqual({
      digest,
      submissionId: "s",
      attemptKey: "k-2",
      receipt: "host_unavailable",
      owner: "http://127.0.0.1:27891#dev-1",
      savedAt: 10,
    })
    expect(serializePendingSubmission({ ...parsed!, legacy: true })).not.toHaveProperty("legacy")
    expect(isPendingForOwner(parsed!, "http://127.0.0.1:27891#dev-1")).toBe(true)
    expect(isPendingForOwner(parsed!, "http://127.0.0.1:27891#dev-2")).toBe(false)
    expect(isPendingForOwner({}, "http://127.0.0.1:27891#dev-2")).toBe(true)
  })

  it("refuses the earlier plain-text record, a stale one and anything malformed", () => {
    expect(
      parsePendingSubmission({ fingerprint: '["ws","Summarize"]', submissionId: "s" }, 0)
    ).toBeNull()
    expect(
      parsePendingSubmission(
        { digest, submissionId: "s", savedAt: 0 },
        PENDING_SUBMISSION_TTL_MS + 1
      )
    ).toBeNull()
    expect(parsePendingSubmission({ digest: "zz", submissionId: "s", savedAt: 0 }, 0)).toBeNull()
    expect(parsePendingSubmission({ digest, submissionId: "", savedAt: 0 }, 0)).toBeNull()
    expect(
      parsePendingSubmission(
        { digest, submissionId: "s", attemptKey: "", receipt: "unknown", savedAt: 0 },
        0
      )
    ).toBeNull()
    expect(
      parsePendingSubmission(
        { digest, submissionId: "s", attemptKey: "k", receipt: "bogus", savedAt: 0 },
        0
      )
    ).toBeNull()
    expect(parsePendingSubmission(null, 0)).toBeNull()
  })
})
