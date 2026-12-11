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
      const menu = (id: string, key: string, contexts: string[], parentId?: string) =>
        contextMenus.create(
          {
            id,
            title: getMessage(key),
            contexts: contexts as unknown as Contexts,
            documentUrlPatterns: web,
            ...(parentId ? { parentId } : {}),
          },
          () => {
            void getLastError()
          }
        )
      menu(CAPTURE_MENU_IDS.selection, "contextMenuSelection", ["selection"])
      menu(CAPTURE_MENU_IDS.page, "contextMenuPage", ["page"])
      menu(CAPTURE_MENU_IDS.article, "contextMenuArticle", ["page"])
      menu(CAPTURE_MENU_IDS.link, "contextMenuLink", ["link"])
      menu(CAPTURE_MENU_IDS.image, "contextMenuImage", ["image"])
      menu(CAPTURE_MENU_IDS.inspect, "contextMenuInspect", ["page", "link", "image", "selection"])
      menu(CAPTURE_MENU_IDS.quick, "contextMenuQuick", ["page", "selection"])
      for (const action of QUICK_ACTIONS) {
        menu(
          quickActionMenuId(action),
          QUICK_ACTION_LABEL_KEYS[action],
          ["page", "selection"],
          CAPTURE_MENU_IDS.quick
        )
      }
      resolve(true)
    })
  })
}
