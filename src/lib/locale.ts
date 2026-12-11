/**
 * Map Chrome's active extension message dictionary (`documentLang` or
 * `@@ui_locale`) to the BCP 47 `<html lang>` tag matching what is actually
 * rendered (`en` or `zh_CN`, falling back to `en` — U16).
 *
 * Chrome only ships `_locales/en` and `_locales/zh_CN`; locales such as
 * `zh-SG`, `zh-TW`, `zh-Hans`, or `fr-FR` fall back to `default_locale: "en"`,
 * so only `zh-cn` maps to `"zh-CN"`.
 */
export function resolveDocumentLang(locale: string | null | undefined): "en" | "zh-CN" {
  const normalized = (locale ?? "").trim().replace(/_/g, "-").toLowerCase()
  return normalized === "zh-cn" ? "zh-CN" : "en"
}

export function applyDocumentLang(
  doc: Document,
  locale: string | null | undefined
): "en" | "zh-CN" {
  const lang = resolveDocumentLang(locale)
  doc.documentElement.lang = lang
  return lang
}
