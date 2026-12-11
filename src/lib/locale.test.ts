/** @jest-environment <rootDir>/testing/jsdom-environment.cjs */
import { applyDocumentLang, resolveDocumentLang } from "./locale"

describe("resolveDocumentLang (U16)", () => {
  it("maps Simplified Chinese locales to zh-CN", () => {
    expect(resolveDocumentLang("zh_CN")).toBe("zh-CN")
    expect(resolveDocumentLang("zh-CN")).toBe("zh-CN")
    expect(resolveDocumentLang("zh-Hans")).toBe("zh-CN")
    expect(resolveDocumentLang("zh-Hans-SG")).toBe("zh-CN")
  })

  it("maps English and uncovered locales to the default en dictionary", () => {
    expect(resolveDocumentLang("en")).toBe("en")
    expect(resolveDocumentLang("en_US")).toBe("en")
    expect(resolveDocumentLang("fr-FR")).toBe("en")
    expect(resolveDocumentLang("ja")).toBe("en")
    expect(resolveDocumentLang("zh-TW")).toBe("en")
    expect(resolveDocumentLang("")).toBe("en")
    expect(resolveDocumentLang(undefined)).toBe("en")
  })

  it("writes the resolved language onto document.documentElement.lang", () => {
    expect(applyDocumentLang(document, "zh_CN")).toBe("zh-CN")
    expect(document.documentElement.lang).toBe("zh-CN")
    expect(applyDocumentLang(document, "de-DE")).toBe("en")
    expect(document.documentElement.lang).toBe("en")
  })
})
