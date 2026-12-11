# Migration and compatibility

The standalone repository owns the extension, assets, tests and release archives. The product repository continues to own the Cognia Host, shared source packages and in-app browser overlay. Repository separation changes development ownership, not runtime permissions, pairing endpoints, key slots, preference/session storage keys or the negotiated protocol.

## Local mode

Local mode makes capture, inspection, editing, prompt copy and Markdown export available without the Host. It uses the bundled capture formats and limits, without advertising Host delivery or agent capabilities. The explicit choice is stored under `cognia.localMode.v1`; existing pairing and device keys remain intact. The worker stops its Host socket and status polling, cancels pending operations and does not load a Host client on subsequent wake-ups in local mode. Entering local mode also turns the agent preference off, so reconnecting does not resume agent operation automatically.

The existing pairing form remains available through Connect to Cognia. A successful pairing or explicit reconnect leaves local mode, retaining the unsent capture. Offline, revoked and incompatible Host screens also offer local mode. Captures keep using session-only drafts; copied prompts and Markdown exports include the reviewed page content, included inspection results and additional pages. Attachment bytes remain separate from Markdown exports.

## Pinned inputs

`provenance/source.json` records the product revision, dirty-working-tree status and original SHA-256 of 229 imported files. This extraction intentionally includes the revocation/protocol hardening completed in the same session. It does not claim those bytes were all present in the named committed revision.

| Input                                                  | Local snapshot                       | Contract                                                  |
| ------------------------------------------------------ | ------------------------------------ | --------------------------------------------------------- |
| Device authentication, capture/status and agent schema | `vendor/companion-client/src/`       | Host wire compatibility, stable origin/storage identity   |
| Shared UI primitives                                   | `vendor/plugin-ui/src/`              | Tailwind source scan, React peers, Host appearance tokens |
| Page agent overlay                                     | `vendor/overlay/overlay.injected.js` | Exact executable bytes and overlay ABI 1                  |

The snapshots are checked in and licensed with the product. `file:vendor/*` dependencies and local aliases require no parent workspace, npm pre-publication or sibling checkout. `pnpm standalone:check` rejects escaping local dependencies, including symlinks, and checks the complete recursive vendor inventory and hashes. Refresh vendor sources deliberately from a known product checkout, update provenance hashes, reinstall, then run all checks; ordinary builds never fetch source automatically.

## Host compatibility remains an executable gate

Driving requires envelope v1, the `agent-safe-v1` profile, overlay ABI 1, a Host drive grant, local agent mode and site permission. Legacy peers remain capture/status-only. Unknown envelopes are refused. These requirements preserve fail-closed behavior while Host and extension ship independently.

The parent migration adds `integrations/browser-companion.json` with an immutable extension commit. Its `e2e-browser-extension` CI job checks out that exact commit, compares the shared client and overlay bytes against the proposed Host source, and runs the standalone checks and Chromium suite. A source mismatch requires an explicit consumer refresh, tests and pin update. A branch name or silently changing latest package is insufficient.

`provenance/host-contract.json` additionally freezes 232 product-side source and dependency inputs: companion crates, Host entry points, build scripts and protocol files. The parent gate compares inventories symmetrically and checks every hash, so additions, removals and same-profile auth/schema changes require review. This conservative source fence can also require a refresh after an unrelated Rust dependency or protocol edit; it is not a claim of complete real-Host E2E coverage. Review compatibility, regenerate the Host snapshot from the proposed product source, test the consumer, then update the immutable product pin. Custom build generators must keep their inputs in this inventory; external build inputs require an explicit gate extension.

Changes to authorization retire old Host connections; rapid revoke/regrant cannot revive queued work. Stop/Take over cancels immediately and persists pause until Resume. No already-dispatched Chrome call can be recalled. These semantics stay covered by the product Rust tests and the standalone runtime/Chromium tests.

### Host baseline refresh: 2026-10-23

The extraction merge reviews product revision `bef52bd74080ae4fa7d94b4f2598700f8b8d0862`. Its 220-input inventory is unchanged; 26 hashes change for dependency updates, generated command/schema catalogs, OIDC person bindings and workspace/browser gateway work. The portable client, injected overlay, browser agent envelope/profile and browser-companion WebSocket implementation retain their accepted bytes. OIDC registration changes preserve the extension's owner-invitation pairing path; workspace-runtime recording and page updates use the separate browser gateway.

The previous snapshot rejects this Host at `Cargo.lock`; the reviewed snapshot passes all 232 product/consumer inputs. This refresh changes Host provenance and this receipt only. Consumer CI still runs the complete standalone checks, Chromium flows and archive verification. Product Rust validation and any unrelated baseline failures are recorded in the parent extraction ledger; the real-Host/native-prompt and Edge/store acceptance limits below remain applicable.

### Host baseline refresh: 2026-10-24

The services split reviews product revision `85948f6e0c44a94c106da6b21a22a99ea895531a`, which moves the cloud services to `cognia-labs/cognia-services`. The inventory grows from 220 to 222 inputs: `protocol/cognia-services/diagnostic-openapi.yaml` and `protocol/cognia-services/share-constants.json` are byte-identical copies of service contracts that the diagnostic client and share crypto tests read; neither is a Browser Companion wire input. Six hashes change: `cognia-signaling-core` now resolves through a pinned git workspace dependency instead of `services/signaling-server/core` (`Cargo.toml`, `Cargo.lock`, `src-tauri/Cargo.toml` and the `cognia-companion`/`cognia-companion-connectivity` manifests), and one doc comment in `crates/cognia-companion/src/api.rs` names the new signaling server location. The crate source is unchanged, so the relay envelope stays the same.

The portable client, injected overlay, browser agent envelope/profile and browser-companion WebSocket implementation retain their accepted bytes. The previous snapshot rejects this Host at the inventory; the refreshed snapshot passes all 234 product/consumer inputs. This refresh changes Host provenance and this receipt only.

### Host baseline refresh: 2026-10-28

The `recording-v1` and `network-rules-v1` work pins product revision `bd182cf9ba0d5dfaa8e5ab8a153ab084bc76313c`, a descendant of the services-split revision above, so it carries that refresh. The inventory grows from 222 to 232 inputs: `protocol/transcript-live-frame-v1.json` and the person/organization sources `crates/cognia-companion/src/{org_policy,person_chat,person_partition}.rs`, `crates/cognia-companion-rpc/src/{person_execution,person_model}.rs`, `crates/cognia-companion-security/src/{org_agent_policy,org_credentials}.rs` and `crates/cognia-server/src/{org_admin,persons}.rs`. All 232 hashes were checked against that revision when the branch carrying it was merged into `dev`. This refresh changes Host provenance and this receipt only.

## Tooling adaptations

The source tree and all public resources were retained. Path-only test/config adaptations remove the parent tsconfig, root Jest/Playwright fixture paths and `../lib/browser` overlay import. Test diagnostics remain redacted. Node Web APIs are installed in a local Jest environment, with docblocks pointing to it; no product runtime is bootstrapped for unit tests. A saved-prompt test now waits for the edit dialog to close before deleting the prompt; its behavioral assertions are preserved.

The source remains checked by TypeScript 7. The official TypeScript 6 API compatibility alias supplies ESLint, which cannot load the native 7.0 compiler API. See the [TypeScript migration guidance](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0). The application keeps WXT's strict indexed-access checks; the additional E2E/vendor test config keeps the original product test graph's indexed-access setting.

## Upgrade, release and rollback

GitHub releases contain a tested Chrome MV3 archive. The same package supports Edge. Creating a version tag packages first, runs Chromium against that exact build and rechecks every archive byte before publication; it does not submit to either browser store. Store publishing requires its existing account, listing and signing identity.

Every archive includes `LICENSE.txt`, `NOTICE.txt`, `THIRD_PARTY_NOTICES.txt` and `SOURCE.txt`. Dependency notices come from the frozen installation, including shipped Tailwind CSS; missing or empty notices fail the build. Version-specific upstream fallbacks are documented under `licenses/`. The source file links the exact Git commit, marks local dirty builds, and supports independent builds either from a pinned Git checkout (`git checkout <sha>`) or from an unpacked GitHub source archive (`<repo>-<sha>` or with `COGNIA_SOURCE_REVISION=<sha>`) without requiring `.git`.

The publisher resolves `refs/tags/<version>` including annotated tags, checks that it still names the tested commit, uploads into a draft and publishes only after verification. Retries find interrupted drafts through the authenticated releases list and compare existing asset digests. Existing public assets are preserved; different bytes require a new version. Same-tag workflow runs are serialized. Administrator force-retagging during the final API call remains outside the client-side transaction; keep release tags protected.

Unpacked extension IDs depend on the absolute installation path. Upgrade in the same directory and reload; moving it changes the origin and requires pairing again. The shipped manifest does not introduce a signing key to impersonate an old extension. Preserve the store identity for store upgrades.

Keep the previous tested archive to roll back. Restore it into the same unpacked directory, or use the store's supported rollback process. If the Host loses profile compatibility, it fails closed for driving while capture/status remain available. Do not roll back the revocation fixes to restore a permissive legacy driving path.

## Acceptance limits

The full Chromium suite exercises production worker/panel/Chrome APIs/overlay against a deterministic Host. A separate shipped-manifest suite asserts optional permissions and documents the loopback-only pregrant used by flow tests. Native browser permission prompts, actual packaged Host plus installed extension, store identity upgrades and real Edge remain release acceptance items. They are not represented by mock Host test results.
