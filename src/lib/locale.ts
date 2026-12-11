/**
 * Map Chrome's active extension locale to the BCP 47 `<html lang>` tag
 * matching the message dictionary this extension actually ships (`en` or
 * `zh_CN`, falling back to `en` — U16).
 */
export function resolveDocumentLang(locale: string | null | undefined): "en" | "zh-CN" {
  const normalized = (locale ?? "").trim().replace(/_/g, "-").toLowerCase()
  if (
    normalized === "zh-cn" ||
    normalized === "zh-hans" ||
    normalized.startsWith("zh-hans-") ||
    normalized === "zh-sg" ||
    normalized === "zh"
  ) {
    return "zh-CN"
  }
  return "en"
}

export function applyDocumentLang(
  doc: Document,
  locale: string | null | undefined
): "en" | "zh-CN" {
  const lang = resolveDocumentLang(locale)
  doc.documentElement.lang = lang
  return lang
}
