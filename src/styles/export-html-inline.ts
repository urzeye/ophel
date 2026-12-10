// 独立导出 HTML 阅读器样式（"The Archival Folio"）：
// - 单文件离线自包含，无外部字体/图标/CDN 依赖，支持浅色、深色、跟随系统与打印输出。
// - 必须保持单一静态无插值模板字面量在 getter 函数内，供 scripts/userscript-text-resources.ts AST 抽离。
// - 同时被 src/utils/export-document.ts 复用为图片导出基础样式，严禁在裸 html/body 上写布局或泄漏独立阅读器专属覆盖。
export const getExportHtmlCss = (): string => `
:root {
  color-scheme: light;
  --gh-bg: #faf9f6;
  --gh-surface: #f3f1ec;
  --gh-surface-elevated: #ffffff;
  --gh-hover: #ebe7df;
  --gh-border: #e5e0d6;
  --gh-border-strong: #cdc6ba;
  --gh-text: #1d1b18;
  --gh-text-secondary: #57524a;
  --gh-text-tertiary: #736d64;
  --gh-primary: #2c5ea8;
  --gh-primary-hover: #214a87;
  --gh-primary-soft: rgba(44, 94, 168, 0.065);
  --gh-primary-soft-border: rgba(44, 94, 168, 0.2);
  --gh-selection-bg: rgba(44, 94, 168, 0.16);
  --gh-shadow-drawer: 0 12px 36px rgba(29, 27, 24, 0.14);
  --gh-backdrop: rgba(29, 27, 24, 0.28);
  --gh-info-bg: rgba(44, 94, 168, 0.06);
  --gh-info-border: rgba(44, 94, 168, 0.22);
  --gh-warn-bg: rgba(154, 91, 19, 0.065);
  --gh-warn-border: rgba(154, 91, 19, 0.25);
  --gh-danger-bg: rgba(176, 54, 48, 0.065);
  --gh-danger-border: rgba(176, 54, 48, 0.24);
  --gh-success: #246b47;
  --gh-mark-bg: rgba(214, 168, 42, 0.26);
  /* 默认保留深色代码区语法令牌，确保图片导出在浅/深色模式下共享深石板代码块可读性 */
  --gh-code-bg: #161920;
  --gh-code-header-bg: #1c2029;
  --gh-code-border: #282d38;
  --gh-code-text: #e2e7f0;
  --gh-code-btn-text: #8c95a6;
  --gh-code-btn-hover: #252b37;
  --gh-hl-comment: #7d8799;
  --gh-hl-keyword: #e68478;
  --gh-hl-string: #7cc49b;
  --gh-hl-number: #78ace8;
  --gh-hl-title: #6ec5cf;
  --gh-hl-type: #dfb26b;
  --gh-hl-attr: #8bb6e8;
  --gh-hl-var: #e09d6e;
  --gh-hl-meta: #c9b174;
  --gh-hl-add-fg: #8fd6ad;
  --gh-hl-add-bg: rgba(124, 196, 155, 0.13);
  --gh-hl-del-fg: #f09a90;
  --gh-hl-del-bg: rgba(230, 132, 120, 0.14);
  --gh-font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Hiragino Sans", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", system-ui, sans-serif;
  --gh-font-display: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI Variable Display", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif;
  --gh-mono: "SF Mono", ui-monospace, SFMono-Regular, "Cascadia Code", "JetBrains Mono", Menlo, Consolas, "Liberation Mono", monospace;
  --gh-math: "STIX Two Math", "Cambria Math", "Latin Modern Math", math;
  --gh-scroll-offset: 28px;
}

html[data-theme="dark"] {
  color-scheme: dark;
  --gh-bg: #121417;
  --gh-surface: #181b20;
  --gh-surface-elevated: #1f232a;
  --gh-hover: #232832;
  --gh-border: #272c36;
  --gh-border-strong: #3a4150;
  --gh-text: #e8ecf2;
  --gh-text-secondary: #a7afbe;
  --gh-text-tertiary: #8891a0;
  --gh-primary: #6ea0e6;
  --gh-primary-hover: #8ab6f0;
  --gh-primary-soft: rgba(110, 160, 230, 0.1);
  --gh-primary-soft-border: rgba(110, 160, 230, 0.24);
  --gh-selection-bg: rgba(110, 160, 230, 0.24);
  --gh-shadow-drawer: 0 14px 40px rgba(8, 10, 14, 0.55);
  --gh-backdrop: rgba(8, 10, 14, 0.56);
  --gh-info-bg: rgba(110, 160, 230, 0.09);
  --gh-info-border: rgba(110, 160, 230, 0.26);
  --gh-warn-bg: rgba(217, 162, 86, 0.1);
  --gh-warn-border: rgba(217, 162, 86, 0.28);
  --gh-danger-bg: rgba(224, 108, 102, 0.1);
  --gh-danger-border: rgba(224, 108, 102, 0.28);
  --gh-success: #6ec498;
  --gh-mark-bg: rgba(217, 174, 72, 0.24);
}

/* 浅色独立阅读器使用温润羊皮纸代码块与浅底高亮，严格限定在 standalone 下以免影响图片导出 */
html[data-reader="standalone"]:not([data-theme="dark"]) {
  --gh-code-bg: #f2efe9;
  --gh-code-header-bg: #eae6de;
  --gh-code-border: #e1dbd0;
  --gh-code-text: #24211d;
  --gh-code-btn-text: #655f56;
  --gh-code-btn-hover: #dfd9ce;
  --gh-hl-comment: #6a645c;
  --gh-hl-keyword: #a63a30;
  --gh-hl-string: #256147;
  --gh-hl-number: #2a589c;
  --gh-hl-title: #1f5d6b;
  --gh-hl-type: #7c4b14;
  --gh-hl-attr: #2a589c;
  --gh-hl-var: #8a4b22;
  --gh-hl-meta: #6b5628;
  --gh-hl-add-fg: #1f5c3e;
  --gh-hl-add-bg: rgba(37, 97, 71, 0.1);
  --gh-hl-del-fg: #9c2f29;
  --gh-hl-del-bg: rgba(166, 58, 48, 0.1);
}

/* 无脚本降级时，独立阅读器在 auto 模式下仍跟随系统暗色偏好 */
@media (prefers-color-scheme: dark) {
  html[data-reader="standalone"][data-theme="auto"] {
    color-scheme: dark;
    --gh-bg: #121417;
    --gh-surface: #181b20;
    --gh-surface-elevated: #1f232a;
    --gh-hover: #232832;
    --gh-border: #272c36;
    --gh-border-strong: #3a4150;
    --gh-text: #e8ecf2;
    --gh-text-secondary: #a7afbe;
    --gh-text-tertiary: #8891a0;
    --gh-primary: #6ea0e6;
    --gh-primary-hover: #8ab6f0;
    --gh-primary-soft: rgba(110, 160, 230, 0.1);
    --gh-primary-soft-border: rgba(110, 160, 230, 0.24);
    --gh-selection-bg: rgba(110, 160, 230, 0.24);
    --gh-shadow-drawer: 0 14px 40px rgba(8, 10, 14, 0.55);
    --gh-backdrop: rgba(8, 10, 14, 0.56);
    --gh-info-bg: rgba(110, 160, 230, 0.09);
    --gh-info-border: rgba(110, 160, 230, 0.26);
    --gh-warn-bg: rgba(217, 162, 86, 0.1);
    --gh-warn-border: rgba(217, 162, 86, 0.28);
    --gh-danger-bg: rgba(224, 108, 102, 0.1);
    --gh-danger-border: rgba(224, 108, 102, 0.28);
    --gh-success: #6ec498;
    --gh-mark-bg: rgba(217, 174, 72, 0.24);
    --gh-code-bg: #161920;
    --gh-code-header-bg: #1c2029;
    --gh-code-border: #282d38;
    --gh-code-text: #e2e7f0;
    --gh-code-btn-text: #8c95a6;
    --gh-code-btn-hover: #252b37;
    --gh-hl-comment: #7d8799;
    --gh-hl-keyword: #e68478;
    --gh-hl-string: #7cc49b;
    --gh-hl-number: #78ace8;
    --gh-hl-title: #6ec5cf;
    --gh-hl-type: #dfb26b;
    --gh-hl-attr: #8bb6e8;
    --gh-hl-var: #e09d6e;
    --gh-hl-meta: #c9b174;
    --gh-hl-add-fg: #8fd6ad;
    --gh-hl-add-bg: rgba(124, 196, 155, 0.13);
    --gh-hl-del-fg: #f09a90;
    --gh-hl-del-bg: rgba(230, 132, 120, 0.14);
  }
}

* {
  box-sizing: border-box;
}

html {
  -webkit-text-size-adjust: 100%;
}

body {
  margin: 0;
  background: var(--gh-bg);
  color: var(--gh-text);
  font-family: var(--gh-font);
  font-size: 16px;
  line-height: 1.78;
  font-optical-sizing: auto;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: optimizeLegibility;
}

html[data-reader="standalone"] body {
  accent-color: var(--gh-primary);
  transition:
    background-color 180ms ease,
    color 180ms ease;
}

html[data-reader="standalone"].is-toc-open,
html[data-reader="standalone"] body.is-toc-open {
  overflow: hidden;
}

::selection {
  background: var(--gh-selection-bg);
  color: inherit;
}

:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: 2px;
}

html[data-reader="standalone"]::-webkit-scrollbar,
.gh-code-wrapper pre code::-webkit-scrollbar,
html[data-reader="standalone"] .gh-table-wrap::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.gh-toc-scroll::-webkit-scrollbar {
  width: 4px;
  height: 4px;
}

html[data-reader="standalone"]::-webkit-scrollbar-button,
.gh-toc-scroll::-webkit-scrollbar-button,
.gh-code-wrapper pre code::-webkit-scrollbar-button,
html[data-reader="standalone"] .gh-table-wrap::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}

html[data-reader="standalone"]::-webkit-scrollbar-corner,
.gh-toc-scroll::-webkit-scrollbar-corner,
.gh-code-wrapper pre code::-webkit-scrollbar-corner,
html[data-reader="standalone"] .gh-table-wrap::-webkit-scrollbar-corner {
  background: transparent;
}

html[data-reader="standalone"]::-webkit-scrollbar-track,
.gh-toc-scroll::-webkit-scrollbar-track,
.gh-code-wrapper pre code::-webkit-scrollbar-track,
html[data-reader="standalone"] .gh-table-wrap::-webkit-scrollbar-track {
  background: transparent;
}

html[data-reader="standalone"]::-webkit-scrollbar-thumb,
.gh-code-wrapper pre code::-webkit-scrollbar-thumb,
html[data-reader="standalone"] .gh-table-wrap::-webkit-scrollbar-thumb {
  background: var(--gh-border-strong);
  border-radius: 999px;
}

.gh-toc-scroll::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.gh-toc-scroll:hover::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--gh-border-strong) 75%, transparent);
}

.gh-toc-scroll::-webkit-scrollbar-thumb:hover,
html[data-reader="standalone"]::-webkit-scrollbar-thumb:hover,
.gh-code-wrapper pre code::-webkit-scrollbar-thumb:hover,
html[data-reader="standalone"] .gh-table-wrap::-webkit-scrollbar-thumb:hover {
  background: var(--gh-text-tertiary);
}

@supports not selector(::-webkit-scrollbar) {
  html[data-reader="standalone"] {
    scrollbar-color: var(--gh-border-strong) transparent;
  }

  .gh-toc-scroll {
    scrollbar-width: thin;
    scrollbar-color: transparent transparent;
  }

  .gh-toc-scroll:hover {
    scrollbar-color: color-mix(in srgb, var(--gh-border-strong) 75%, transparent) transparent;
  }

  .gh-code-wrapper pre code,
  html[data-reader="standalone"] .gh-table-wrap {
    scrollbar-width: thin;
    scrollbar-color: var(--gh-border-strong) transparent;
  }
}

/* 页面网格：宽屏主阅读栏 + 右侧黏性大纲，支持三档宽度切换与短对话自动居中 */
html[data-reader="standalone"] {
  --gh-content-max: 740px;
  --gh-layout-max: 1140px;
}

html[data-reader="standalone"][data-width="wide"] {
  --gh-content-max: 960px;
  --gh-layout-max: 1360px;
}

html[data-reader="standalone"][data-width="full"] {
  --gh-content-max: 1180px;
  --gh-layout-max: 1580px;
}

.gh-layout {
  display: grid;
  grid-template-columns: minmax(0, var(--gh-content-max, 740px)) 268px;
  gap: clamp(40px, 4.5vw, 68px);
  justify-content: center;
  align-items: start;
  max-width: var(--gh-layout-max, 1140px);
  margin: 0 auto;
  padding: 48px 32px 32px;
}

.gh-layout[data-has-outline="false"] {
  grid-template-columns: minmax(0, var(--gh-content-max, 740px));
}

/* 主阅读栏：直接平铺于画布上，无外层卡片框线 */
.gh-shell {
  min-width: 0;
  width: 100%;
  background: transparent;
}

html[data-reader="standalone"] .gh-shell {
  padding-bottom: 56px;
}

/* 文档刊头 */
.gh-doc-header {
  padding: 0 0 24px;
  border-bottom: 1px solid var(--gh-border);
}

.gh-doc-header h1 {
  margin: 0 0 12px;
  font-size: clamp(1.625rem, 2.6vw, 2.25rem);
  font-weight: 700;
  line-height: 1.24;
  letter-spacing: -0.028em;
  color: var(--gh-text);
  text-wrap: balance;
  overflow-wrap: break-word;
}

html[data-reader="standalone"] .gh-doc-header h1 {
  font-family: var(--gh-font-display);
}

html[lang^="zh"] .gh-doc-header h1,
html[lang^="ja"] .gh-doc-header h1,
html[lang^="ko"] .gh-doc-header h1,
html[lang^="zh"] .gh-markdown-preview h1,
html[lang^="zh"] .gh-markdown-preview h2,
html[lang^="zh"] .gh-markdown-preview h3,
html[lang^="zh"] .gh-markdown-preview h4,
html[lang^="zh"] .gh-markdown-preview h5,
html[lang^="zh"] .gh-markdown-preview h6,
html[lang^="ja"] .gh-markdown-preview h1,
html[lang^="ja"] .gh-markdown-preview h2,
html[lang^="ja"] .gh-markdown-preview h3,
html[lang^="ja"] .gh-markdown-preview h4,
html[lang^="ja"] .gh-markdown-preview h5,
html[lang^="ja"] .gh-markdown-preview h6,
html[lang^="ko"] .gh-markdown-preview h1,
html[lang^="ko"] .gh-markdown-preview h2,
html[lang^="ko"] .gh-markdown-preview h3,
html[lang^="ko"] .gh-markdown-preview h4,
html[lang^="ko"] .gh-markdown-preview h5,
html[lang^="ko"] .gh-markdown-preview h6 {
  text-wrap: pretty;
}

.gh-doc-header h1:last-child {
  margin-bottom: 0;
}

.gh-doc-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--gh-text-secondary);
  font-size: 0.8125rem;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.gh-doc-source {
  color: inherit;
  text-decoration: none;
}

.gh-meta-dot {
  color: var(--gh-text-tertiary);
  user-select: none;
}

html[data-reader="standalone"] .gh-doc-time:empty,
html[data-reader="standalone"] .gh-meta-dot[data-empty="true"] {
  display: none;
}

html[data-reader="standalone"] .gh-doc-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--gh-surface);
  border: 1px solid var(--gh-border);
  color: var(--gh-text-secondary);
  font-size: 0.75rem;
  font-weight: 550;
  line-height: 1.4;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.gh-source-ext-icon {
  display: none;
}

html[data-reader="standalone"] .gh-source-ext-icon {
  display: block;
  width: 10px;
  height: 10px;
  color: var(--gh-text-tertiary);
  flex-shrink: 0;
  transition:
    color 140ms ease,
    transform 140ms ease;
}

html[data-reader="standalone"] a.gh-doc-source:hover {
  background: var(--gh-hover);
  border-color: var(--gh-border-strong);
  color: var(--gh-text);
}

html[data-reader="standalone"] a.gh-doc-source:hover .gh-source-ext-icon {
  color: var(--gh-text-secondary);
  transform: translate(1px, -1px);
}

html[data-reader="standalone"] .gh-doc-source:empty {
  display: none;
}

.gh-doc-brand,
.gh-brand-ext-icon {
  display: none;
}

html[data-reader="standalone"] .gh-doc-brand {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  border-radius: 999px;
  border: 1px solid transparent;
  color: var(--gh-text-secondary);
  text-decoration: none;
  line-height: 1.4;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease,
    transform 120ms ease;
}

html[data-reader="standalone"] .gh-doc-brand:hover {
  background: var(--gh-surface);
  border-color: var(--gh-border);
  color: var(--gh-text);
}

html[data-reader="standalone"] .gh-doc-brand:active {
  transform: scale(0.97);
}

html[data-reader="standalone"] .gh-doc-brand:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: 2px;
}

html[data-reader="standalone"] .gh-doc-brand--header {
  margin-left: auto;
  margin-right: -8px;
  padding: 2px 8px 2px 5px;
  font-size: 0.75rem;
  font-weight: 560;
}

html[data-reader="standalone"] .gh-doc-brand--header[data-solo="true"] {
  margin-left: -5px;
  margin-right: 0;
}

html[data-reader="standalone"] .gh-doc-brand--footer {
  gap: 7px;
  margin-left: -6px;
  padding: 4px 10px 4px 6px;
  border-radius: 8px;
  font-size: 0.78125rem;
}

html[data-reader="standalone"] .gh-brand-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  border-radius: 50%;
}

html[data-reader="standalone"] .gh-doc-brand--footer .gh-brand-logo {
  width: 18px;
  height: 18px;
}

html[data-reader="standalone"] .gh-brand-logo svg {
  display: block;
  width: 100%;
  height: 100%;
  transition: transform 320ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

@media (hover: hover) {
  html[data-reader="standalone"] .gh-doc-brand:hover .gh-brand-logo svg {
    transform: rotate(28deg);
  }
}

html[data-reader="standalone"] .gh-doc-brand-name {
  font-weight: 600;
  letter-spacing: -0.005em;
  color: var(--gh-text-secondary);
  white-space: nowrap;
  transition: color 150ms ease;
}

html[data-reader="standalone"] .gh-doc-brand:hover .gh-doc-brand-name {
  color: var(--gh-text);
}

html[data-reader="standalone"] .gh-doc-brand-sep {
  color: var(--gh-border-strong);
  user-select: none;
}

html[data-reader="standalone"] .gh-doc-brand-host {
  color: var(--gh-text-tertiary);
  font-weight: 450;
  white-space: nowrap;
  transition: color 150ms ease;
}

html[data-reader="standalone"] .gh-doc-brand:hover .gh-doc-brand-host {
  color: var(--gh-text-secondary);
}

html[data-reader="standalone"] .gh-brand-ext-icon {
  display: block;
  width: 10px;
  height: 10px;
  color: var(--gh-text-tertiary);
  flex-shrink: 0;
  transition:
    color 150ms ease,
    transform 140ms ease;
}

html[data-reader="standalone"] .gh-doc-brand:hover .gh-brand-ext-icon {
  color: var(--gh-text-secondary);
  transform: translate(1px, -1px);
}

/* 对话流：用户提问用克制浅底带锚定轮次，助手回答无边框直铺画布 */
.gh-conversation {
  margin-top: 36px;
}

.gh-message {
  margin: 0 0 36px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  overflow-wrap: break-word;
}

.gh-message:last-child {
  margin-bottom: 0;
}

.gh-message[data-role="user"] {
  padding: 16px 20px;
  border: 1px solid var(--gh-primary-soft-border);
  border-radius: 12px;
  background: var(--gh-primary-soft);
  box-shadow: none;
}

html[data-reader="standalone"] .gh-message[data-role="user"] {
  padding: 15px 20px 17px;
  border-color: var(--gh-border);
  background: color-mix(in srgb, var(--gh-surface) 84%, var(--gh-primary-soft));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72);
  margin-bottom: 24px;
}

html[data-reader="standalone"][data-theme="dark"] .gh-message[data-role="user"] {
  border-color: var(--gh-border);
  background: var(--gh-surface);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
}

html[data-reader="standalone"] .gh-message + .gh-message[data-role="user"] {
  margin-top: 44px;
}

.gh-message[data-role="assistant"] + .gh-message[data-role="assistant"] {
  padding-top: 28px;
  border-top: 1px solid var(--gh-border);
}

.gh-msg-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
}

html[data-reader="standalone"] .gh-message[data-role="user"] .gh-msg-head {
  margin-bottom: 9px;
}

.gh-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--gh-surface);
  color: var(--gh-text-secondary);
}

html[data-reader="standalone"] .gh-avatar {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  border: 1px solid var(--gh-border);
  background: var(--gh-surface);
  color: var(--gh-text);
}

html[data-reader="standalone"][data-theme="dark"] .gh-avatar {
  background: var(--gh-surface-elevated);
  border-color: var(--gh-border-strong);
}

.gh-avatar svg {
  display: block;
  width: 13px;
  height: 13px;
}

.gh-message[data-role="user"] .gh-avatar {
  background: var(--gh-primary-soft);
  color: var(--gh-primary);
}

html[data-reader="standalone"] .gh-message[data-role="user"] .gh-avatar {
  background: var(--gh-surface-elevated);
  border-color: var(--gh-primary-soft-border);
  color: var(--gh-primary);
  box-shadow: 0 1px 2px rgba(44, 94, 168, 0.08);
}

html[data-reader="standalone"][data-theme="dark"] .gh-message[data-role="user"] .gh-avatar {
  background: color-mix(in srgb, var(--gh-primary) 15%, var(--gh-surface-elevated));
  border-color: var(--gh-primary-soft-border);
  box-shadow: none;
}

.gh-msg-name {
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.005em;
  color: var(--gh-text-secondary);
}

html[data-reader="standalone"] .gh-msg-name {
  font-size: 0.84375rem;
  font-weight: 620;
  color: var(--gh-text);
}

.gh-message[data-role="user"] .gh-msg-name {
  font-size: 0.78125rem;
  color: var(--gh-primary);
}

html[data-reader="standalone"] .gh-message[data-role="user"] .gh-msg-name {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--gh-primary);
}

/* 正文排版 */
.gh-markdown-preview {
  font-size: 1rem;
  line-height: 1.78;
  color: var(--gh-text);
  text-wrap: pretty;
  overflow-wrap: break-word;
}

html[data-reader="standalone"] .gh-message[data-role="user"] .gh-markdown-preview {
  font-size: 0.96875rem;
  line-height: 1.68;
}

.gh-markdown-preview > :first-child {
  margin-top: 0;
}

.gh-markdown-preview > :last-child {
  margin-bottom: 0;
}

.gh-markdown-preview p {
  margin: 15px 0;
}

.gh-markdown-preview h1,
.gh-markdown-preview h2,
.gh-markdown-preview h3,
.gh-markdown-preview h4,
.gh-markdown-preview h5,
.gh-markdown-preview h6 {
  color: var(--gh-text);
  text-wrap: balance;
}

.gh-markdown-preview h1 {
  margin: 2.2em 0 0.75em;
  font-size: 1.375rem;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.02em;
}

.gh-markdown-preview h2 {
  margin: 2em 0 0.7em;
  font-size: 1.2rem;
  font-weight: 680;
  line-height: 1.35;
  letter-spacing: -0.015em;
  padding-bottom: 0.45em;
  border-bottom: 1px solid color-mix(in srgb, var(--gh-border) 68%, transparent);
}

.gh-markdown-preview h3 {
  margin: 1.65em 0 0.55em;
  font-size: 1.0625rem;
  font-weight: 650;
  line-height: 1.4;
  letter-spacing: -0.01em;
}

.gh-markdown-preview h4 {
  margin: 1.4em 0 0.45em;
  font-size: 0.975rem;
  font-weight: 650;
  line-height: 1.45;
}

.gh-markdown-preview h5 {
  margin: 1.25em 0 0.4em;
  font-size: 0.9125rem;
  font-weight: 620;
  line-height: 1.5;
  color: var(--gh-text-secondary);
}

.gh-markdown-preview h6 {
  margin: 1.15em 0 0.35em;
  font-size: 0.85rem;
  font-weight: 600;
  line-height: 1.5;
  color: var(--gh-text-tertiary);
}

.gh-markdown-preview ul,
.gh-markdown-preview ol {
  margin: 14px 0;
  padding-left: 24px;
}

.gh-markdown-preview li {
  margin: 6px 0;
}

.gh-markdown-preview li > p {
  margin: 6px 0;
}

.gh-markdown-preview li > ul,
.gh-markdown-preview li > ol {
  margin: 6px 0;
}

.gh-markdown-preview li::marker {
  color: var(--gh-text-tertiary);
}

.gh-markdown-preview .task-list-item {
  list-style: none;
  margin-left: -22px;
}

.gh-markdown-preview .task-list-item input[type="checkbox"] {
  margin: 0 8px 0 0;
  vertical-align: -2px;
  accent-color: var(--gh-primary);
}

.gh-markdown-preview a {
  color: var(--gh-primary);
  text-decoration: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
  text-decoration-color: color-mix(in srgb, var(--gh-primary) 38%, transparent);
  transition:
    color 150ms ease,
    text-decoration-color 150ms ease;
}

.gh-markdown-preview a:hover {
  color: var(--gh-primary-hover);
  text-decoration-color: var(--gh-primary-hover);
}

.gh-markdown-preview :not(pre) > code:not(.hljs) {
  padding: 0.1em 0.42em;
  border: 1px solid var(--gh-border);
  border-radius: 5px;
  background: var(--gh-surface);
  font-family: var(--gh-mono);
  font-size: 0.86em;
  color: var(--gh-text);
}

.gh-markdown-preview kbd {
  padding: 0.1em 0.42em;
  border: 1px solid var(--gh-border-strong);
  border-radius: 5px;
  background: var(--gh-surface);
  font-family: var(--gh-mono);
  font-size: 0.82em;
  color: var(--gh-text);
}

.gh-markdown-preview blockquote {
  margin: 18px 0;
  padding: 2px 0 2px 18px;
  border-left: 1px solid var(--gh-border-strong);
  background: transparent;
  color: var(--gh-text-secondary);
}

.gh-markdown-preview blockquote > :first-child {
  margin-top: 0;
}

.gh-markdown-preview blockquote > :last-child {
  margin-bottom: 0;
}

.gh-markdown-preview hr {
  margin: 28px 0;
  border: 0;
  border-top: 1px solid var(--gh-border);
}

.gh-markdown-preview img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 18px 0;
  border-radius: 10px;
  border: 1px solid var(--gh-border);
  background: var(--gh-surface-elevated);
}

.gh-markdown-preview mark {
  padding: 0.08em 0.32em;
  border-radius: 4px;
  background: var(--gh-mark-bg);
  color: inherit;
}

.gh-variable-highlight {
  padding: 0.1em 0.45em;
  border-radius: 5px;
  background: var(--gh-primary-soft);
  border: 1px solid var(--gh-primary-soft-border);
  color: var(--gh-primary);
  font-family: var(--gh-mono);
  font-size: 0.86em;
  font-weight: 500;
}

/* 表格：独立阅读器由 .gh-table-box 锚定复制按钮、.gh-table-wrap 承担圆角与横向滚动 */
html[data-reader="standalone"] .gh-table-box {
  position: relative;
  margin: 20px 0;
}

html[data-reader="standalone"] .gh-table-wrap {
  overflow-x: auto;
  margin: 0;
  border: 1px solid var(--gh-border);
  border-radius: 10px;
  background: var(--gh-bg);
  -webkit-overflow-scrolling: touch;
}

.gh-markdown-preview table {
  width: 100%;
  border-collapse: collapse;
  margin: 20px 0;
  font-size: 0.875rem;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}

html[data-reader="standalone"] .gh-table-wrap table {
  margin: 0;
}

.gh-markdown-preview th,
.gh-markdown-preview td {
  padding: 9px 14px;
  border-bottom: 1px solid var(--gh-border);
  text-align: left;
  vertical-align: top;
}

.gh-markdown-preview th {
  background: var(--gh-surface);
  padding: 10px 14px;
  font-weight: 600;
  color: var(--gh-text);
  border-bottom: 1px solid var(--gh-border-strong);
}

html[data-reader="standalone"] .gh-markdown-preview th {
  white-space: nowrap;
  word-break: keep-all;
}

.gh-markdown-preview tbody tr:last-child td {
  border-bottom: 0;
}

@media (hover: hover) {
  html[data-reader="standalone"] .gh-markdown-preview tbody tr:hover td {
    background: color-mix(in srgb, var(--gh-surface) 55%, transparent);
  }
}

/* 思维链折叠块（基础属性严格控制在图片导出 CAPTURE_STYLES 白名单内） */
.gh-thought {
  margin: 14px 0 20px;
  border: 1px solid var(--gh-border);
  border-radius: 10px;
  background: var(--gh-surface);
  overflow: hidden;
}

html[data-reader="standalone"] .gh-thought:not([open]) {
  display: block;
  width: fit-content;
  max-width: 100%;
  border-radius: 8px;
  background: color-mix(in srgb, var(--gh-surface) 78%, transparent);
}

html[data-reader="standalone"] .gh-thought[open] {
  display: block;
  width: 100%;
  background: color-mix(in srgb, var(--gh-surface) 62%, transparent);
}

.gh-thought-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  min-height: 40px;
  font-size: 0.8125rem;
  font-weight: 550;
  color: var(--gh-text-secondary);
  cursor: pointer;
  user-select: none;
  list-style: none;
}

html[data-reader="standalone"] .gh-thought:not([open]) > .gh-thought-summary {
  padding: 6px 12px 6px 10px;
  min-height: 32px;
  gap: 6px;
}

html[data-reader="standalone"] .gh-thought-summary {
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.gh-thought-summary::-webkit-details-marker {
  display: none;
}

html[data-reader="standalone"] .gh-thought-summary:hover {
  background: var(--gh-hover);
  color: var(--gh-text);
}

.gh-thought-summary:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: -2px;
  border-radius: 10px;
}

.gh-thought-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--gh-text-tertiary);
  transform: rotate(0deg);
}

html[data-reader="standalone"] .gh-thought-chevron {
  transition:
    transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1),
    color 150ms ease;
}

.gh-thought-chevron svg {
  display: block;
  width: 14px;
  height: 14px;
}

.gh-thought[open] > .gh-thought-summary {
  border-bottom: 1px solid var(--gh-border);
}

.gh-thought[open] > .gh-thought-summary .gh-thought-chevron {
  transform: rotate(90deg);
  color: var(--gh-text-secondary);
}

.gh-thought-body {
  padding: 4px 0;
}

.gh-thought-body blockquote {
  margin: 0;
  padding: 12px 16px;
  border-left: 0;
  background: transparent;
  font-size: 0.875rem;
  line-height: 1.68;
  color: var(--gh-text-secondary);
}

html[data-reader="standalone"] .gh-thought-body {
  padding: 12px 16px;
  font-size: 0.875rem;
  line-height: 1.68;
  color: var(--gh-text-secondary);
}

html[data-reader="standalone"] .gh-thought-body blockquote {
  margin: 0;
  padding: 0;
  border-left: 0;
  font-size: inherit;
  line-height: inherit;
  color: inherit;
}

html[data-reader="standalone"] .gh-thought-body blockquote + blockquote {
  margin-top: 10px;
}

/* 提示容器：统一 1px 语义全边框 */
.gh-container {
  margin: 18px 0;
  padding: 14px 18px;
  border-radius: 10px;
  border: 1px solid var(--gh-border);
  background: var(--gh-surface);
}

.gh-container > :first-child {
  margin-top: 0;
}

.gh-container > :last-child {
  margin-bottom: 0;
}

.gh-container-info {
  border-color: var(--gh-info-border);
  background: var(--gh-info-bg);
}

.gh-container-warning {
  border-color: var(--gh-warn-border);
  background: var(--gh-warn-bg);
}

.gh-container-danger {
  border-color: var(--gh-danger-border);
  background: var(--gh-danger-bg);
}

/* 代码块 */
.gh-code-wrapper {
  position: relative;
  margin: 20px 0;
  border: 1px solid var(--gh-code-border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--gh-code-bg);
  box-shadow: none;
}

.gh-code-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 38px;
  padding: 0 8px 0 14px;
  background: var(--gh-code-header-bg);
  border-bottom: 1px solid var(--gh-code-border);
}

.gh-code-lang {
  font-family: var(--gh-mono);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.01em;
  color: var(--gh-code-btn-text);
  user-select: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

html[data-reader="standalone"] .gh-code-wrapper[data-has-lang="false"] .gh-code-header {
  position: absolute;
  top: 6px;
  right: 6px;
  height: auto;
  padding: 0;
  background: transparent;
  border-bottom: 0;
  z-index: 1;
}

html[data-reader="standalone"] .gh-code-wrapper[data-has-lang="false"] .gh-code-lang {
  display: none;
}

html[data-reader="standalone"] .gh-code-wrapper[data-has-lang="false"] .gh-code-copy-btn {
  background: color-mix(in srgb, var(--gh-code-bg) 86%, transparent);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}

html[data-reader="standalone"] .gh-code-wrapper[data-has-lang="false"] .gh-code-copy-btn:hover {
  border-color: var(--gh-code-border);
}

html[data-reader="standalone"] .gh-code-wrapper[data-has-lang="false"] pre code {
  padding-right: 48px;
  min-height: 44px;
}

.gh-code-copy-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--gh-code-btn-text);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease,
    transform 120ms ease;
}

.gh-code-copy-btn:hover {
  background: var(--gh-code-btn-hover);
  color: var(--gh-code-text);
}

.gh-code-copy-btn:active {
  transform: scale(0.94);
}

.gh-code-copy-btn:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: 1px;
}

.gh-code-copy-btn svg {
  display: block;
  width: 14px;
  height: 14px;
}

.gh-code-copy-btn .gh-icon-check {
  display: none;
}

.gh-code-copy-btn[data-copied="true"] {
  color: var(--gh-success);
}

.gh-code-copy-btn[data-copied="true"] .gh-icon-copy {
  display: none;
}

.gh-code-copy-btn[data-copied="true"] .gh-icon-check {
  display: block;
}

.gh-code-wrapper pre {
  margin: 0;
}

.gh-code-wrapper pre code {
  display: block;
  padding: 16px 18px;
  overflow-x: auto;
  font-family: var(--gh-mono);
  font-size: 0.85rem;
  line-height: 1.65;
  color: var(--gh-code-text);
  background: var(--gh-code-bg);
  white-space: pre;
  tab-size: 4;
}

/* highlight.js 语义配色（全部走 --gh-hl-* 变量，兼顾浅底/深底/打印/图片导出） */
.hljs {
  display: block;
}

.hljs-comment,
.hljs-quote {
  color: var(--gh-hl-comment);
  font-style: italic;
}

.hljs-keyword,
.hljs-selector-tag,
.hljs-subst,
.hljs-name {
  color: var(--gh-hl-keyword);
}

.hljs-string,
.hljs-doctag,
.hljs-regexp {
  color: var(--gh-hl-string);
}

.hljs-number,
.hljs-literal {
  color: var(--gh-hl-number);
}

.hljs-title,
.hljs-section,
.hljs-selector-id,
.hljs-selector-class {
  color: var(--gh-hl-title);
  font-weight: 600;
}

.hljs-title.function_,
.hljs-function > .hljs-title {
  color: var(--gh-hl-title);
}

.hljs-type,
.hljs-title.class_,
.hljs-class .hljs-title {
  color: var(--gh-hl-type);
}

.hljs-attr,
.hljs-attribute,
.hljs-property {
  color: var(--gh-hl-attr);
}

.hljs-variable,
.hljs-template-variable,
.hljs-built_in,
.hljs-params {
  color: var(--gh-hl-var);
}

.hljs-meta,
.hljs-symbol,
.hljs-bullet,
.hljs-link {
  color: var(--gh-hl-meta);
}

.hljs-addition {
  color: var(--gh-hl-add-fg);
  background: var(--gh-hl-add-bg);
}

.hljs-deletion {
  color: var(--gh-hl-del-fg);
  background: var(--gh-hl-del-bg);
}

.hljs-emphasis {
  font-style: italic;
}

.hljs-strong {
  font-weight: 700;
}

/* 表格与块级公式悬停复制按钮（默认隐藏，仅在独立阅读器内显示，自动与图片导出及打印隔离） */
.gh-block-copy-btn {
  display: none;
}

html[data-reader="standalone"] .gh-block-copy-btn {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 2;
  display: inline-flex;
  background: color-mix(in srgb, var(--gh-surface) 90%, transparent);
  border: 1px solid var(--gh-border);
  color: var(--gh-text-secondary);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  transition:
    opacity 150ms ease,
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease,
    transform 120ms ease;
}

html[data-reader="standalone"] .gh-block-copy-btn:hover {
  background: var(--gh-hover);
  border-color: var(--gh-border-strong);
  color: var(--gh-text);
}

html[data-reader="standalone"] .gh-block-copy-btn[data-copied="true"] {
  color: var(--gh-success);
  border-color: color-mix(in srgb, var(--gh-success) 38%, var(--gh-border));
  opacity: 1;
}

@media (hover: hover) {
  html[data-reader="standalone"] .gh-block-copy-btn {
    opacity: 0;
  }

  html[data-reader="standalone"] .gh-table-box:hover .gh-block-copy-btn,
  html[data-reader="standalone"] .gh-table-box:focus-within .gh-block-copy-btn,
  html[data-reader="standalone"] .gh-math-wrapper:hover .gh-block-copy-btn,
  html[data-reader="standalone"] .gh-math-wrapper:focus-within .gh-block-copy-btn,
  html[data-reader="standalone"] .gh-block-copy-btn[data-copied="true"] {
    opacity: 1;
  }
}

@media (hover: none) {
  html[data-reader="standalone"] .gh-block-copy-btn {
    opacity: 0.78;
  }
}

/* 数学公式（MathML 浏览器原生排版） */
html[data-reader="standalone"] .gh-math-wrapper {
  position: relative;
  margin: 20px 0;
}

.math-block {
  display: block;
  margin: 20px 0;
  overflow-x: auto;
  text-align: center;
}

html[data-reader="standalone"] .gh-math-wrapper .math-block {
  margin: 0;
  padding: 10px 44px;
  border-radius: 10px;
  transition: background-color 150ms ease;
}

@media (hover: hover) {
  html[data-reader="standalone"] .gh-math-wrapper:hover .math-block {
    background: color-mix(in srgb, var(--gh-surface) 55%, transparent);
  }
}

.math-inline {
  white-space: nowrap;
}

math {
  font-family: var(--gh-math);
  font-size: 1.04em;
}

/* 页脚版本说明 */
.gh-doc-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  margin-top: 64px;
  padding-top: 20px;
  border-top: 1px solid var(--gh-border);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  color: var(--gh-text-tertiary);
}

.gh-doc-footer-time {
  white-space: nowrap;
}

/* 窄屏黏性顶栏（宽屏 >= 1180px 隐藏） */
.gh-topbar {
  display: none;
}

.gh-topbar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--gh-text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    transform 120ms ease;
}

.gh-topbar-btn:hover {
  background: var(--gh-hover);
  color: var(--gh-text);
}

.gh-topbar-btn:active {
  transform: scale(0.94);
}

.gh-topbar-btn:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: -2px;
}

.gh-topbar-btn svg {
  display: block;
  width: 18px;
  height: 18px;
}

.gh-topbar-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--gh-text);
  text-align: center;
  opacity: 0;
  transform: translateY(3px);
  pointer-events: none;
  transition:
    opacity 180ms ease,
    transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.gh-topbar[data-has-outline="false"] .gh-topbar-title {
  text-align: left;
  padding-left: 6px;
}

.gh-topbar.is-scrolled .gh-topbar-title {
  opacity: 1;
  transform: translateY(0);
}

#gh-theme-cycle svg {
  display: none;
}

html[data-theme-mode="auto"] #gh-theme-cycle .gh-icon-auto,
html[data-theme-mode="light"] #gh-theme-cycle .gh-icon-sun,
html[data-theme-mode="dark"] #gh-theme-cycle .gh-icon-moon,
html:not([data-theme-mode]) #gh-theme-cycle .gh-icon-auto {
  display: block;
}

/* 宽屏无大纲时的独立工具锚位 */
.gh-reader-tools {
  position: fixed;
  top: 20px;
  right: 24px;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 6px;
}

.gh-toc-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.gh-util-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--gh-text-tertiary);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease,
    transform 120ms ease;
}

.gh-util-btn:hover {
  background: var(--gh-hover);
  color: var(--gh-text);
}

.gh-util-btn:active {
  transform: scale(0.94);
}

.gh-util-btn:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: 1px;
}

.gh-util-btn svg {
  display: block;
  width: 14px;
  height: 14px;
}

.gh-reader-tools .gh-util-btn {
  background: color-mix(in srgb, var(--gh-surface) 72%, transparent);
  border-color: color-mix(in srgb, var(--gh-border) 82%, transparent);
}

.gh-reader-tools .gh-util-btn:hover {
  background: var(--gh-hover);
  border-color: var(--gh-border-strong);
}

.gh-thought-toggle-btn[data-thoughts-open="true"],
.gh-width-btn[data-width-mode="wide"],
.gh-width-btn[data-width-mode="full"] {
  background: var(--gh-primary-soft);
  border-color: var(--gh-primary-soft-border);
  color: var(--gh-primary);
}

.gh-topbar-btn.gh-thought-toggle-btn[data-thoughts-open="true"] {
  border: 0;
}

.gh-width-btn .gh-icon-width-compress {
  display: none;
}

.gh-width-btn[data-width-mode="full"] .gh-icon-width-expand {
  display: none;
}

.gh-width-btn[data-width-mode="full"] .gh-icon-width-compress {
  display: block;
}

/* 三态主题分段开关 */
.gh-theme-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--gh-surface) 72%, transparent);
  border: 1px solid color-mix(in srgb, var(--gh-border) 82%, transparent);
  flex-shrink: 0;
}

.gh-theme-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--gh-text-tertiary);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    box-shadow 150ms ease,
    transform 120ms ease;
}

.gh-theme-seg-btn:hover {
  color: var(--gh-text);
}

.gh-theme-seg-btn:active {
  transform: scale(0.94);
}

.gh-theme-seg-btn:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: 1px;
}

.gh-theme-seg-btn svg {
  display: block;
  width: 13px;
  height: 13px;
}

.gh-theme-seg-btn[aria-checked="true"] {
  background: var(--gh-surface-elevated);
  color: var(--gh-text);
  box-shadow: 0 1px 2px rgba(29, 27, 24, 0.06);
}

html[data-theme="dark"] .gh-theme-seg-btn[aria-checked="true"] {
  box-shadow: 0 1px 2px rgba(8, 10, 14, 0.28);
}

/* 右侧大纲栏（"Quiet Editorial Spine"：宽屏黏性轨道 / 窄屏侧滑抽屉，单份 DOM 复用） */
.gh-toc-backdrop {
  display: none;
}

.gh-toc {
  position: sticky;
  top: 32px;
  max-height: calc(100dvh - 64px);
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: transparent;
}

.gh-toc-header {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--gh-border);
  flex-shrink: 0;
}

.gh-toc-title {
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: -0.005em;
  color: var(--gh-text);
  white-space: nowrap;
}

.gh-toc-count {
  font-size: 0.725rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--gh-text-tertiary);
  margin-right: auto;
}

.gh-toc-close {
  display: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  margin: -8px -8px -8px 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--gh-text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    transform 120ms ease;
}

.gh-toc-close:hover {
  background: var(--gh-hover);
  color: var(--gh-text);
}

.gh-toc-close:active {
  transform: scale(0.94);
}

.gh-toc-close:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: -2px;
}

.gh-toc-close svg {
  display: block;
  width: 18px;
  height: 18px;
}

.gh-toc-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 1.5px;
  overflow: hidden;
  pointer-events: none;
}

.gh-toc-progress-bar {
  display: block;
  width: 100%;
  height: 100%;
  background: var(--gh-primary);
  transform-origin: left center;
  transform: scaleX(0);
  will-change: transform;
}

.gh-toc-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 0 0;
  margin-bottom: 6px;
  border-bottom: 1px solid color-mix(in srgb, var(--gh-border) 65%, transparent);
  flex-shrink: 0;
}

.gh-toc-filter {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  padding: 0;
  border: 0;
  background: transparent;
  min-width: 0;
}

.gh-toc-filter button {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 1px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--gh-text-tertiary);
  font-family: inherit;
  font-size: 0.78125rem;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: color 150ms ease;
}

.gh-toc-filter button::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 1.5px;
  border-radius: 999px;
  background: var(--gh-text);
  opacity: 0;
  transform: scaleX(0.6);
  transition:
    opacity 150ms ease,
    transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.gh-toc-filter button:hover {
  color: var(--gh-text-secondary);
}

.gh-toc-filter button:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: 2px;
  border-radius: 3px;
}

.gh-toc-filter button[aria-pressed="true"] {
  color: var(--gh-text);
  font-weight: 600;
}

.gh-toc-filter button[aria-pressed="true"]::after {
  opacity: 1;
  transform: scaleX(1);
}

.gh-toc-fold-all {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--gh-text-tertiary);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    transform 120ms ease;
}

.gh-toc-fold-all:hover {
  background: var(--gh-hover);
  color: var(--gh-text);
}

.gh-toc-fold-all:active {
  transform: scale(0.94);
}

.gh-toc-fold-all:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: -2px;
}

.gh-toc-fold-all svg {
  display: block;
  width: 14px;
  height: 14px;
}

.gh-toc-fold-all .gh-icon-expand {
  display: none;
}

.gh-toc-fold-all[data-all-collapsed="true"] .gh-icon-collapse {
  display: none;
}

.gh-toc-fold-all[data-all-collapsed="true"] .gh-icon-expand {
  display: block;
}

#gh-toc[data-filter="questions"] .gh-toc-fold-all,
#gh-toc[data-filter="questions"] .gh-toc-children,
#gh-toc[data-filter="questions"] .gh-toc-toggle,
#gh-toc[data-filter="questions"] .gh-toc-item--orphan {
  display: none;
}

.gh-toc-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  padding: 8px 4px 18px 2px;
}

.gh-toc-scroll[data-fade-top="true"] {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, white 14px, white 100%);
  mask-image: linear-gradient(to bottom, transparent 0, white 14px, white 100%);
}

.gh-toc-scroll[data-fade-bottom="true"] {
  -webkit-mask-image: linear-gradient(
    to bottom,
    white 0,
    white calc(100% - 20px),
    transparent 100%
  );
  mask-image: linear-gradient(to bottom, white 0, white calc(100% - 20px), transparent 100%);
}

.gh-toc-scroll[data-fade-top="true"][data-fade-bottom="true"] {
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    white 14px,
    white calc(100% - 20px),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    white 14px,
    white calc(100% - 20px),
    transparent 100%
  );
}

.gh-toc-list {
  position: relative;
  list-style: none;
  margin: 0;
  padding: 2px 0;
  border-left: 1px solid var(--gh-border);
}

.gh-toc-group {
  margin-bottom: 1px;
}

.gh-toc-group:last-child {
  margin-bottom: 0;
}

.gh-toc-group[data-collapsed="true"] .gh-toc-children {
  display: none;
}

.gh-toc-row {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 30px;
  margin-left: 6px;
  border-radius: 6px;
}

html.gh-ready .gh-toc-row {
  transition: background-color 140ms ease;
}

.gh-toc-row:hover {
  background: color-mix(in srgb, var(--gh-hover) 68%, transparent);
}

.gh-toc-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-right: 3px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--gh-text-tertiary);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 140ms ease,
    color 140ms ease,
    transform 120ms ease;
}

.gh-toc-row:hover .gh-toc-toggle {
  color: var(--gh-text-secondary);
}

.gh-toc-toggle:hover {
  background: var(--gh-hover);
  color: var(--gh-text);
}

.gh-toc-toggle:active {
  transform: scale(0.92);
}

.gh-toc-toggle:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: -2px;
}

.gh-toc-toggle svg {
  display: block;
  width: 12px;
  height: 12px;
  transform: rotate(90deg);
  transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.gh-toc-group[data-collapsed="true"] .gh-toc-toggle svg {
  transform: rotate(0deg);
}

.gh-toc-children {
  list-style: none;
  margin: 1px 0 4px;
  padding: 0;
}

.gh-toc-link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  border-radius: 6px;
  color: var(--gh-text-secondary);
  text-decoration: none;
  font-size: 0.8125rem;
  line-height: 1.38;
}

html.gh-ready .gh-toc-link {
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.gh-toc-link:focus-visible {
  outline: 2px solid var(--gh-primary);
  outline-offset: -2px;
}

.gh-toc-link--q {
  min-height: 30px;
  padding: 5px 8px 5px 4px;
  color: var(--gh-text);
  font-weight: 500;
}

.gh-toc-group[data-has-children="true"] .gh-toc-link--q {
  padding-right: 4px;
}

#gh-toc[data-filter="questions"] .gh-toc-group[data-has-children="true"] .gh-toc-link--q {
  padding-right: 8px;
}

.gh-toc-link--h {
  margin-left: 6px;
  min-height: 27px;
  padding: 4px 8px 4px 34px;
  font-size: 0.78125rem;
  font-weight: 400;
  line-height: 1.38;
  color: var(--gh-text-secondary);
}

.gh-toc-link--h:hover {
  background: color-mix(in srgb, var(--gh-hover) 68%, transparent);
  color: var(--gh-text);
}

.gh-toc-link--h[data-depth="0"] {
  padding-left: 34px;
}

.gh-toc-link--h[data-depth="1"] {
  padding-left: 44px;
}

.gh-toc-link--h[data-depth="2"] {
  padding-left: 54px;
  color: var(--gh-text-tertiary);
}

.gh-toc-link--h[data-depth="2"]:hover {
  color: var(--gh-text);
}

.gh-toc-item--orphan .gh-toc-link--h[data-depth="0"] {
  padding-left: 8px;
}

.gh-toc-item--orphan .gh-toc-link--h[data-depth="1"] {
  padding-left: 18px;
}

.gh-toc-item--orphan .gh-toc-link--h[data-depth="2"] {
  padding-left: 28px;
}

.gh-toc-index {
  display: inline-block;
  width: 22px;
  min-width: 22px;
  flex-shrink: 0;
  text-align: right;
  font-size: 0.6875rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: var(--gh-text-tertiary);
  transition: color 140ms ease;
}

.gh-toc-text {
  flex: 1;
  min-width: 0;
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.gh-toc-row::before,
.gh-toc-link--h::before {
  content: "";
  position: absolute;
  left: -7.5px;
  top: 50%;
  width: 2px;
  height: 16px;
  border-radius: 999px;
  background: var(--gh-primary);
  opacity: 0;
  transform: translateY(-50%) scaleY(0.5);
  pointer-events: none;
}

html.gh-ready .gh-toc-row::before,
html.gh-ready .gh-toc-link--h::before {
  transition:
    opacity 160ms ease,
    transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.gh-toc-link--h::before {
  height: 14px;
}

.gh-toc-row.is-active,
.gh-toc-row.is-active:hover {
  background: color-mix(in srgb, var(--gh-primary-soft) 85%, transparent);
}

.gh-toc-row.is-active::before,
.gh-toc-link--h.is-active::before {
  opacity: 1;
  transform: translateY(-50%) scaleY(1);
}

.gh-toc-row.is-active .gh-toc-link--q,
.gh-toc-link--q.is-active {
  color: var(--gh-primary);
  font-weight: 600;
}

.gh-toc-row.is-active .gh-toc-index,
.gh-toc-link--q.is-active .gh-toc-index {
  color: var(--gh-primary);
  font-weight: 600;
}

.gh-toc-row.is-active .gh-toc-toggle {
  color: var(--gh-primary);
}

.gh-toc-row.is-active .gh-toc-toggle:hover,
.gh-toc-group.is-active-ancestor > .gh-toc-row .gh-toc-toggle:hover,
.gh-toc-row.is-active-ancestor .gh-toc-toggle:hover {
  background: color-mix(in srgb, var(--gh-primary) 12%, transparent);
  color: var(--gh-primary);
}

.gh-toc-link--h.is-active,
.gh-toc-link--h.is-active:hover,
.gh-toc-link--h[data-depth="2"].is-active,
.gh-toc-link--h[data-depth="2"].is-active:hover {
  background: color-mix(in srgb, var(--gh-primary-soft) 85%, transparent);
  color: var(--gh-primary);
  font-weight: 600;
}

.gh-toc-group.is-active-ancestor > .gh-toc-row,
.gh-toc-group.is-active-ancestor > .gh-toc-row:hover,
.gh-toc-row.is-active-ancestor,
.gh-toc-row.is-active-ancestor:hover {
  background: color-mix(in srgb, var(--gh-primary-soft) 60%, transparent);
}

.gh-toc-group.is-active-ancestor > .gh-toc-row::before,
.gh-toc-row.is-active-ancestor::before {
  height: 14px;
  opacity: 0.55;
  transform: translateY(-50%) scaleY(1);
}

.gh-toc-group.is-active-ancestor > .gh-toc-row .gh-toc-link--q,
.gh-toc-row.is-active-ancestor .gh-toc-link--q,
.gh-toc-link--q.is-active-ancestor {
  color: var(--gh-primary);
}

.gh-toc-group.is-active-ancestor > .gh-toc-row .gh-toc-index,
.gh-toc-row.is-active-ancestor .gh-toc-index,
.gh-toc-link--q.is-active-ancestor .gh-toc-index {
  color: var(--gh-primary);
}

.gh-toc-group.is-active-ancestor > .gh-toc-row .gh-toc-toggle,
.gh-toc-row.is-active-ancestor .gh-toc-toggle {
  color: var(--gh-primary);
}

/* 锚点定位偏移与到达轻闪 */
[id^="gh-turn-"],
[id^="gh-h-"],
[id^="gh-a-"] {
  scroll-margin-top: var(--gh-scroll-offset, 28px);
}

@keyframes gh-target-flash {
  0% {
    background-color: color-mix(in srgb, var(--gh-primary) 16%, transparent);
    box-shadow: 0 0 0 6px color-mix(in srgb, var(--gh-primary) 12%, transparent);
  }
  100% {
    background-color: transparent;
    box-shadow: 0 0 0 0 transparent;
  }
}

@keyframes gh-user-target-flash {
  0% {
    box-shadow: 0 0 0 3px var(--gh-primary-soft-border);
  }
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}

html[data-reader="standalone"] .gh-target-flash {
  border-radius: 6px;
  animation: gh-target-flash 1100ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

html[data-reader="standalone"] .gh-message[data-role="user"].gh-target-flash {
  border-radius: 12px;
  animation: gh-user-target-flash 1100ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

/* 屏幕阅读器实时播报区 */
.gh-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* 窄屏与平板响应式（< 1180px）：单列阅读 + 黏性顶栏 + 右侧滑出抽屉 */
@media (max-width: 1179px) {
  html[data-reader="standalone"] {
    --gh-scroll-offset: 72px;
  }

  .gh-topbar {
    position: sticky;
    top: 0;
    z-index: 40;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 52px;
    padding: 0 10px;
    background: color-mix(in srgb, var(--gh-bg) 88%, transparent);
    -webkit-backdrop-filter: blur(12px);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--gh-border);
  }

  .gh-reader-tools {
    display: none;
  }

  .gh-layout {
    display: block;
    max-width: 780px;
    padding: 28px 20px 64px;
  }

  html[data-reader="standalone"] .gh-shell {
    padding-bottom: 0;
  }

  .gh-toc-backdrop {
    position: fixed;
    inset: 0;
    z-index: 55;
    display: block;
    background: var(--gh-backdrop);
  }

  .gh-toc-backdrop[hidden] {
    display: none;
  }

  .gh-toc {
    position: fixed;
    inset: 0 0 0 auto;
    top: 0;
    width: min(320px, 86vw);
    height: 100dvh;
    max-height: 100dvh;
    z-index: 60;
    padding: 16px 16px 20px;
    background: var(--gh-surface-elevated);
    border-left: 1px solid var(--gh-border);
    box-shadow: var(--gh-shadow-drawer);
    transform: translateX(100%);
    visibility: hidden;
    transition:
      transform 220ms cubic-bezier(0.16, 1, 0.3, 1),
      visibility 220ms step-end;
  }

  html[data-theme="dark"] .gh-toc {
    background: var(--gh-surface);
  }

  .gh-toc.is-open {
    transform: translateX(0);
    visibility: visible;
    transition:
      transform 220ms cubic-bezier(0.16, 1, 0.3, 1),
      visibility 0s step-start;
  }

  .gh-toc .gh-toc-actions,
  .gh-toc .gh-theme-seg {
    display: none;
  }

  .gh-toc-close {
    display: inline-flex;
  }

  .gh-toc-row {
    min-height: 44px;
  }

  .gh-toc-link {
    min-height: 44px;
    padding-top: 10px;
    padding-bottom: 10px;
  }

  .gh-toc-toggle {
    width: 44px;
    height: 44px;
    margin-right: 0;
  }

  .gh-toc-fold-all {
    width: 44px;
    height: 44px;
  }

  .gh-toc-filter button {
    height: auto;
    min-width: 44px;
    min-height: 44px;
    padding: 0 4px;
  }
}

/* 移动端紧凑节奏 */
@media (max-width: 640px) {
  .gh-layout {
    padding: 20px 16px 56px;
  }

  html[data-reader="standalone"] .gh-message[data-role="user"] {
    padding: 14px 16px;
  }

  html[data-reader="standalone"] .gh-message + .gh-message[data-role="user"] {
    margin-top: 36px;
  }

  .gh-doc-footer {
    margin-top: 48px;
  }
}

/* 粗指针触控设备保证 >= 44px 点击热区 */
@media (pointer: coarse) {
  html[data-reader="standalone"] a.gh-doc-source {
    position: relative;
  }

  html[data-reader="standalone"] a.gh-doc-source::after,
  html[data-reader="standalone"] .gh-doc-brand::after {
    content: "";
    position: absolute;
    inset: -10px -4px;
  }

  html[data-reader="standalone"] .gh-thought-summary,
  html[data-reader="standalone"] .gh-thought:not([open]) > .gh-thought-summary {
    min-height: 44px;
  }

  html[data-reader="standalone"] .gh-code-header {
    height: 44px;
    padding-right: 4px;
  }

  html[data-reader="standalone"] .gh-code-copy-btn {
    width: 44px;
    height: 44px;
  }

  html[data-reader="standalone"] .gh-code-wrapper[data-has-lang="false"] .gh-code-header {
    top: 0;
    right: 0;
  }

  html[data-reader="standalone"] .gh-code-wrapper[data-has-lang="false"] pre code {
    padding-right: 52px;
  }

  html[data-reader="standalone"] .gh-block-copy-btn {
    top: 2px;
    right: 2px;
    width: 44px;
    height: 44px;
  }

  html[data-reader="standalone"] .gh-math-wrapper .math-block {
    padding: 12px 48px 12px 12px;
  }

  .gh-toc-row {
    min-height: 44px;
  }

  .gh-toc-link {
    min-height: 44px;
  }

  .gh-toc-fold-all {
    width: 44px;
    height: 44px;
  }

  .gh-toc-toggle {
    width: 44px;
    height: 44px;
    margin-right: 0;
  }

  .gh-toc-filter button {
    height: auto;
    min-width: 44px;
    min-height: 44px;
    padding: 0 4px;
  }
}

/* 减少动效偏好 */
@media (prefers-reduced-motion: reduce) {
  html[data-reader="standalone"] *,
  html[data-reader="standalone"] *::before,
  html[data-reader="standalone"] *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}

/* 打印：强制浅色纸面、浅底代码高亮、隐藏交互控件、避免长回答整块留白 */
@media print {
  :root,
  html[data-theme="dark"],
  html[data-reader="standalone"],
  html[data-reader="standalone"][data-theme="dark"],
  html[data-reader="standalone"]:not([data-theme="dark"]) {
    color-scheme: light;
    --gh-bg: #ffffff;
    --gh-surface: #f6f5f2;
    --gh-surface-elevated: #ffffff;
    --gh-hover: #f6f5f2;
    --gh-border: #dcd8d0;
    --gh-border-strong: #bfb9ae;
    --gh-text: #1a1917;
    --gh-text-secondary: #4a4640;
    --gh-text-tertiary: #6e6961;
    --gh-primary: #1f4e8c;
    --gh-primary-hover: #1f4e8c;
    --gh-primary-soft: rgba(31, 78, 140, 0.05);
    --gh-primary-soft-border: rgba(31, 78, 140, 0.22);
    --gh-info-bg: #f4f7fb;
    --gh-info-border: #c5d4ea;
    --gh-warn-bg: #fbf8f2;
    --gh-warn-border: #dfd0b8;
    --gh-danger-bg: #fbf4f4;
    --gh-danger-border: #e3c5c3;
    --gh-success: #246b47;
    --gh-mark-bg: rgba(214, 168, 42, 0.25);
    --gh-code-bg: #f6f5f2;
    --gh-code-header-bg: #efede8;
    --gh-code-border: #dcd8d0;
    --gh-code-text: #1a1917;
    --gh-code-btn-text: #57524a;
    --gh-hl-comment: #6a645c;
    --gh-hl-keyword: #a63a30;
    --gh-hl-string: #256147;
    --gh-hl-number: #2a589c;
    --gh-hl-title: #1f5d6b;
    --gh-hl-type: #7c4b14;
    --gh-hl-attr: #2a589c;
    --gh-hl-var: #8a4b22;
    --gh-hl-meta: #6b5628;
    --gh-hl-add-fg: #1f5c3e;
    --gh-hl-add-bg: rgba(37, 97, 71, 0.1);
    --gh-hl-del-fg: #9c2f29;
    --gh-hl-del-bg: rgba(166, 58, 48, 0.1);
  }

  body {
    font-size: 10.5pt;
    line-height: 1.65;
    background: #ffffff;
    color: #1a1917;
  }

  .gh-layout {
    display: block;
    max-width: none;
    margin: 0;
    padding: 0;
  }

  .gh-shell,
  html[data-reader="standalone"] .gh-shell {
    max-width: none;
    margin: 0;
    padding: 0;
    border: 0;
    box-shadow: none;
  }

  .gh-topbar,
  .gh-toc,
  .gh-toc-backdrop,
  .gh-reader-tools,
  .gh-source-ext-icon,
  .gh-brand-ext-icon,
  .gh-code-copy-btn,
  .gh-code-wrapper[data-has-lang="false"] .gh-code-header {
    display: none !important;
  }

  html[data-reader="standalone"] .gh-doc-brand {
    border-color: transparent;
    background: transparent;
    padding-left: 0;
    padding-right: 0;
  }

  html[data-reader="standalone"] .gh-doc-brand--header {
    margin-right: 0;
  }

  html[data-reader="standalone"] .gh-doc-brand--header[data-solo="true"],
  html[data-reader="standalone"] .gh-doc-brand--footer {
    margin-left: 0;
  }

  .gh-code-header {
    height: 28px;
    padding: 0 12px;
  }

  .gh-code-wrapper pre code {
    white-space: pre-wrap;
    overflow-wrap: break-word;
    word-break: break-word;
    overflow: visible;
  }

  html[data-reader="standalone"] .gh-table-box {
    margin: 16px 0;
  }

  html[data-reader="standalone"] .gh-table-wrap {
    overflow: visible;
  }

  html[data-reader="standalone"] .gh-math-wrapper {
    margin: 16px 0;
  }

  html[data-reader="standalone"] .gh-math-wrapper .math-block {
    padding: 0;
  }

  html[data-reader="standalone"] .gh-markdown-preview th {
    white-space: normal;
    word-break: normal;
  }

  .gh-doc-header h1,
  .gh-markdown-preview h1,
  .gh-markdown-preview h2,
  .gh-markdown-preview h3,
  .gh-markdown-preview h4,
  .gh-markdown-preview h5,
  .gh-markdown-preview h6,
  .gh-msg-head {
    break-after: avoid;
    page-break-after: avoid;
  }

  .gh-message[data-role="user"],
  .gh-markdown-preview blockquote,
  .gh-markdown-preview figure,
  .gh-markdown-preview img,
  .gh-markdown-preview tr,
  .gh-container {
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .gh-brand-logo,
  .gh-message[data-role="user"],
  .gh-code-wrapper,
  .gh-container,
  .gh-thought,
  .gh-markdown-preview th,
  .gh-markdown-preview mark {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
}
`

export const EXPORT_HTML_CSS = /*#__PURE__*/ getExportHtmlCss()
