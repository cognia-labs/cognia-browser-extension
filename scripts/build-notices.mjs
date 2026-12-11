import { execFileSync } from "node:child_process"
import { realpathSync } from "node:fs"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const SHA40 = /^[a-f0-9]{40}$/

/**
 * Resolve the 40-hex source commit SHA for `SOURCE.txt` (D05):
 * 1. Explicit `COGNIA_SOURCE_REVISION` (for unpacked archives anywhere, even
 *    inside an unrelated ancestor Git workspace).
 * 2. Inside this repository's own Git checkout (`--show-toplevel` matches `root`):
 *    reads `git rev-parse HEAD` and dirty status.
 * 3. Outside Git: recovers the exact commit SHA from a GitHub commit archive
 *    directory name (`<repo>-<40-hex-sha>`) or `GITHUB_SHA`, failing closed if
 *    no verified 40-hex SHA is available.
 */
export function resolveSourceRevision(root, env = process.env) {
  const explicitOverride = (env.COGNIA_SOURCE_REVISION ?? "").trim()
  if (SHA40.test(explicitOverride)) {
    return { revision: explicitOverride, dirty: false, sourceState: "unpacked source archive" }
  }
  try {
    const toplevel = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    // Only trust Git metadata when `root` itself is the repository root; an
    // unpacked archive nested under an unrelated parent Git repo must NEVER
    // inherit the parent repo's commit SHA.
    if (toplevel && realpathSync(toplevel) === realpathSync(root)) {
      const revision = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
      const dirty = Boolean(
        execFileSync("git", ["status", "--porcelain"], {
          cwd: root,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim()
      )
      if (SHA40.test(revision)) {
        return {
          revision,
          dirty,
          sourceState: dirty ? "local working changes" : "committed checkout",
        }
      }
    }
  } catch {
    // No .git metadata (e.g., building from an unpacked source archive).
  }
  const folderMatch = basename(resolve(root)).match(/-([a-f0-9]{40})$/)
  if (folderMatch) {
    return { revision: folderMatch[1], dirty: false, sourceState: "unpacked source archive" }
  }
  const githubSha = (env.GITHUB_SHA ?? "").trim()
  if (SHA40.test(githubSha)) {
    return { revision: githubSha, dirty: false, sourceState: "unpacked source archive" }
  }
  throw new Error(
    "Source commit is required for archive attribution: build from a Git checkout at the pinned commit, unpack the GitHub commit archive (<repo>-<40-hex-sha>), or set COGNIA_SOURCE_REVISION=<40-hex-sha>"
  )
}

export async function buildNotices(root, report, revision, dirty = false, sourceState) {
  if (!SHA40.test(revision)) throw new Error("Source commit is required for archive attribution")
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"))
  const notices = new Map()
  const dependencies = Object.values(report)
    .flat()
    .filter((entry) => !entry.name.startsWith("@cognia/"))
  for (const entry of dependencies) {
    for (const directory of entry.paths) {
      const installed = JSON.parse(await readFile(join(directory, "package.json"), "utf8"))
      const files = (await readdir(directory))
        .filter((name) => /^(license|licence|notice|copying)([.-]|$)/i.test(name))
        .sort()
      const texts = []
      for (const file of files) {
        const text = await readFile(join(directory, file), "utf8")
        if (text.trim()) texts.push(text)
      }
      if (!texts.length) {
        try {
          const text = await readFile(
            join(root, "licenses", `${entry.name}-${installed.version}.txt`),
            "utf8"
          )
          if (!text.trim()) throw new Error("Empty license notice")
          texts.push(text)
        } catch {
          throw new Error(`Missing license notice: ${entry.name}@${installed.version}`)
        }
      }
      const key = `${entry.name}@${installed.version} — ${entry.license}`
      const previous = notices.get(key) ?? new Set()
      for (const text of texts) previous.add(text)
      notices.set(key, previous)
    }
  }
  for (const name of ["react", "tailwindcss"])
    if (!dependencies.some((entry) => entry.name === name))
      throw new Error(`Shipped dependency license inventory is incomplete: ${name}`)
  const rendered = [...notices.keys()]
    .sort()
    .map((key) => `${key}\n${[...notices.get(key)].join("\n")}`)
  const repository = pkg.repository.url.replace(/\.git$/, "")
  const stateLabel = sourceState ?? (dirty ? "local working changes" : "committed checkout")
  const files = {
    "LICENSE.txt": await readFile(join(root, "LICENSE"), "utf8"),
    "NOTICE.txt": await readFile(join(root, "NOTICE"), "utf8"),
    "THIRD_PARTY_NOTICES.txt": `Runtime dependency notices from the frozen installation.\n\n${rendered.join("\n\n--------------------\n\n")}\n`,
    "SOURCE.txt":
      `Cognia Browser Companion ${pkg.version}\n` +
      `Corresponding source: ${repository}/tree/${revision}\n` +
      `Source archive: ${repository}/archive/${revision}.tar.gz\n` +
      `Source state: ${stateLabel}\n` +
      `Build (Git checkout): git clone ${repository}.git && git checkout ${revision} && pnpm install --frozen-lockfile && pnpm build\n` +
      `Build (unpacked archive): COGNIA_SOURCE_REVISION=${revision} pnpm install --frozen-lockfile && COGNIA_SOURCE_REVISION=${revision} pnpm build\n`,
  }
  await mkdir(join(root, "public"), { recursive: true })
  for (const [name, content] of Object.entries(files))
    await writeFile(join(root, "public", name), content)
  return Object.keys(files)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd()
  const report = JSON.parse(
    execFileSync("pnpm", ["licenses", "list", "--prod", "--json"], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    })
  )
  // Tailwind is a build dependency whose stylesheet is shipped to users.
  const tailwind = resolve(root, "node_modules/tailwindcss")
  const css = JSON.parse(await readFile(join(tailwind, "package.json"), "utf8"))
  report.shippedCss = [
    { name: css.name, versions: [css.version], paths: [tailwind], license: css.license },
  ]
  const { revision, dirty, sourceState } = resolveSourceRevision(root)
  console.log(
    `Prepared ${(await buildNotices(root, report, revision, dirty, sourceState)).length} archive notice files`
  )
}
