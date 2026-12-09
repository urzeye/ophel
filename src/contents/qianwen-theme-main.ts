import type { PlasmoCSConfig } from "plasmo"

import { installQianwenThemeBridge } from "~core/qianwen-theme-bridge"

export const config: PlasmoCSConfig = {
  matches: ["https://www.qianwen.com/*", "https://qianwen.com/*"],
  world: "MAIN",
  run_at: "document_start",
}

installQianwenThemeBridge(window)
