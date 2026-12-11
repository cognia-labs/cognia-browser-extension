import {
  CAPTURE_MENU_IDS,
  QUICK_ACTIONS,
  QUICK_ACTION_LABEL_KEYS,
  quickActionMenuId,
} from "../capture/capture-request"

export interface ContextMenusLike {
  removeAll(callback: () => void): void
  create(createProperties: chrome.contextMenus.CreateProperties, callback?: () => void): unknown
}

/**
 * Register the extension's context-menu items using the callback form of
 * `chrome.contextMenus.removeAll`, which works from Chrome 116+ (the Promise
 * overload was only added in Chrome 123 — D02).
 */
export function registerContextMenus(
  contextMenus: ContextMenusLike | undefined,
  getLastError: () => { message?: string } | undefined,
  getMessage: (key: string) => string
): Promise<boolean> {
  if (!contextMenus) return Promise.resolve(false)
  return new Promise((resolve) => {
    contextMenus.removeAll(() => {
      if (getLastError()) {
        resolve(false)
        return
      }
      const web = ["http://*/*", "https://*/*"]
      type Contexts = NonNullable<chrome.contextMenus.CreateProperties["contexts"]>
      const specs: { id: string; key: string; contexts: string[]; parentId?: string }[] = [
        { id: CAPTURE_MENU_IDS.selection, key: "contextMenuSelection", contexts: ["selection"] },
        { id: CAPTURE_MENU_IDS.page, key: "contextMenuPage", contexts: ["page"] },
        { id: CAPTURE_MENU_IDS.article, key: "contextMenuArticle", contexts: ["page"] },
        { id: CAPTURE_MENU_IDS.link, key: "contextMenuLink", contexts: ["link"] },
        { id: CAPTURE_MENU_IDS.image, key: "contextMenuImage", contexts: ["image"] },
        {
          id: CAPTURE_MENU_IDS.inspect,
          key: "contextMenuInspect",
          contexts: ["page", "link", "image", "selection"],
        },
        { id: CAPTURE_MENU_IDS.quick, key: "contextMenuQuick", contexts: ["page", "selection"] },
        ...QUICK_ACTIONS.map((action) => ({
          id: quickActionMenuId(action),
          key: QUICK_ACTION_LABEL_KEYS[action],
          contexts: ["page", "selection"],
          parentId: CAPTURE_MENU_IDS.quick,
        })),
      ]
      let remaining = specs.length
      let failed = false
      for (const spec of specs) {
        contextMenus.create(
          {
            id: spec.id,
            title: getMessage(spec.key),
            contexts: spec.contexts as unknown as Contexts,
            documentUrlPatterns: web,
            ...(spec.parentId ? { parentId: spec.parentId } : {}),
          },
          () => {
            if (getLastError()) failed = true
            remaining -= 1
            if (remaining === 0) resolve(!failed)
          }
        )
      }
    })
  })
}
