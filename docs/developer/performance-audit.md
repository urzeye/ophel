# ChatGPT / Gemini 长对话与流式生成性能诊断与优化方案

> **版本状态**：已结合两轮交叉代码审核完成修订（v3），所有源码行号、架构约束（含 `DESIGN.md`）与回归边界均已二次核对。
>
> **审计基线**：仅聚焦默认开启功能（以 `src/constants/default-settings.ts` 为准），排除默认关闭项（如 `readingHistory.persistence`、`features.outline.showWordCount`、`usageMonitor`、`content.watermarkRemoval`、`content.markdownFix`、`layout.pageWidth/userQueryWidth/zenMode/autoHideInput`、`features.prompts.promptQueue`、`panel.resizeOnHover` 等）；**特例**：按排查要求显式纳入 Gemini 流式生成期的 `content.assistantMermaid`（默认关闭）与 `content.userQueryMarkdown`（默认开启），并指出默认关闭项中存在“未真正停用”的泄漏路径。

---

## 1. 结论总览

Ophel 在长对话下的卡顿并非单一热点函数所致，而是三条放大链叠加在 ChatGPT / Gemini 超大 DOM（8k–80k+ 节点）与高分屏（实测 `2195×1074 @ 1.75x = 3841×1880` 物理像素）合成管线上的系统性问题：

1. **根级样式与 `<head>` 样式表高频失效**：
   - 拖拽期间 `panelAvoidance` 未跳过 `.dragging` 及 `edge-snap` 松手动画，每帧重写 `#gh-panel-avoidance-styles`（含 `:has()` 与 `[class*="--thread-..."]`）导致整页回流（ChatGPT 真机均值 **123.2 ms/帧**；CDP A/B 对照关闭后 `UpdateLayoutTree` 降低 **94.5%**，>50ms 卡顿帧从 **28 → 1**）。
   - 拖拽起手/松手改 `document.body.style.userSelect`，触发全树继承重算（ChatGPT 真机 **283 ms + 273 ms**，Gemini **92.1 ms**）。
   - 主题切换因 `html[data-gh-vt] *` + 向 `<html>` 写入 `--theme-x/--theme-y` 与 67 个可继承 `--gh-*` 变量 + `user-query-markdown-inline.ts` 的千问通配规则，每次点击触发 **3 次完整全文档 `SubtreeStyleChange`**（CDP 轨迹实测 `elems=9133 / 9136 / 9148`），且 `:host([data-gh-vt])` 与隐藏态 `.quick-btn-group` 漏关 `backdrop-filter`，导致 380ms 圆形 `clip-path` 动画本身严重掉帧。
   - Gemini 流式期 `LayoutManager.upsertStyle()` 因 `hasFollowingStylesheet()` 在 6 秒内将内容未变的 `#gh-panel-avoidance-styles` 反复搬移至 `document.head` 末尾 **10 次**。
2. **流式期 14–17 个并发 `MutationObserver` + 高频 `isGenerating()` 强制回流**：
   - Gemini 默认活跃 **14–15 个 `MutationObserver`**（开 Mermaid **16–17 个**），ChatGPT 活跃 **13–15 个**（其中多达 **8 个 `subtree: true`** 全部挂在 `document.body`）。
   - Gemini `UserQueryMarkdownRenderer` 在每次提问发送 + 流式首包替换乐观 `<user-query>` 节点时**同步渲染两次**；`AssistantMermaidRenderer` 未拆分主题重绘与流式扫描队列，流式期每 200ms 强制回流并扫全量代码块，生成尾段集中渲染多图（临时节点直挂 `document.body` + `zoom=1` 冗余 `getBoundingClientRect` 写回）触发 **560.3 ms** 连续主线程阻塞。
3. **面板交互的状态与 DOM 级联放大**：
   - 点击任意大纲项 → `OutlineManager.clearForceVisible()` **无条件调用 `this.notify()`** → 同时触发 `OutlineTab` 全树重算、`InlineBookmarkManager` 全对话书签重扫、以及 `anchorStore` → `useShortcuts` → **4,265 行 `<App>` 全树重渲染（无 `React.memo`）** 并拆装 `useDraggable` 全部 5 个事件监听。

```mermaid
flowchart LR
  A["用户交互 / 流式输出<br/>拖拽 · 切主题 · 点面板 · Gemini 流式"] --> B["根级样式与 &lt;head&gt; 样式表频繁失效<br/>panelAvoidance 每帧重写/搬移 &lt;style&gt;<br/>html[data-gh-vt] * / 67 个 --gh-* / body.userSelect"]
  A --> C["14~17 个并发 Observer 与强回流<br/>document.body 全树监听 + :has()<br/>isGenerating() / getClientRects() / cloneNode(true)"]
  A --> D["面板 React 与状态风暴<br/>clearForceVisible 无条件 notify<br/>anchorStore 触发 4265 行 App 重渲染"]
  B --> E["整页 RecalculateStyle + Layout<br/>击穿 ChatGPT content-visibility: auto<br/>单帧 100~1000ms"]
  C --> E
  D --> F["点击 INP 飙升 + 360KB Shadow CSS 重算"]
```

---

## 2. 测试方法与环境说明

为兼顾**真实站点复杂 DOM/CSS 压力**与**Chrome DevTools 底层管线分解**，本次采用双轨实测：

### 2.1 真机实测（已登录桌面 Chrome）

- **环境**：本机 Google Chrome（`2195×1074 @ 1.75x DPR`，已加载本地 Ophel 扩展）。
- **观测手段**：页面内注入 `PerformanceObserver`（`long-animation-frame` LoAF、`event` INP、`longtask`）、`MutationObserver`（`documentElement` / `head` / `body` / `plasmo-csui.shadowRoot`）以及受控同步样式回流探针与样式表 A/B 禁用消融。
- **实测样本**：
  - **ChatGPT 既有长对话**：`长对话大纲导航解释`（`/c/6b1d29d0-ead0-83e8-8ee8-3e2e29589595`，8,636–13,511 DOM 节点，303 代码块，701 SVG，31 KaTeX）。
  - **Gemini 既有对话**：`Markdown、LaTeX与Mermaid示例集`（3,790 节点）与 `AI 活动平台 PRD 研究方案-深度`（4,376 节点）。
  - **Gemini 实时流式生成**：在 Gemini 临时对话中提交带标题/代码块/公式的 Markdown 提问，要求流式生成多小节 + 2–3 个 Mermaid 图表 + TypeScript 代码块 + Markdown 表格，分别实测默认配置与开启 `assistantMermaid: true` 两组过程。

### 2.2 原生 Chrome DevTools CDP Trace（控制变量对照）

- **环境**：本地 Playwright Chromium（`chromium-1234`，`1600×960 @ 1.5x DPR`，关闭后台节流），加载真实生产包 `build/chrome-mv3-prod`。
- **采集手段**：通过 CDP `Tracing.start`（`devtools.timeline` / `disabled-by-default-devtools.timeline*` / `v8.execute`）与 `Profiler.start`（200µs 采样）采集与 Chrome DevTools Performance 面板一致的 `UpdateLayoutTree` / `Layout` / `PrePaint` / `Paint` / `Commit` 及扩展隔离世界 V8 CPU 热点，并构建匹配选择器的 ChatGPT（45 轮，8,220 节点）与 Gemini（35 轮，5,699 节点 + 60-chunk 流式回放）页面做 **开启 vs 关闭 `panelAvoidance`** 与 **无 Ophel 基线 vs 默认 Ophel vs Ophel + Mermaid** 对比。
- **解读边界**：真机中的单点探针数据（如 `body.userSelect` 283ms、`data-gh-vt` 955ms）反映同步强制刷新上限，真实合并帧会存在一定合并；而合成页面没有宿主页完整 CSS/CodeMirror/KaTeX 体量，绝对毫秒数低于真机，但两者在**倍率、事件次数、调用栈归因与阶段占比**上完全一致。

---

## 3. 场景一：长对话下「拖动面板移动位置」卡顿

### 3.1 实测数据

#### 真机同步样式/回流成本

| 触发动作 | ChatGPT 真机（8,636 节点） | Gemini 真机（4,376 节点） |
|---|---:|---:|
| `panelAvoidance` 单帧重写 `#gh-panel-avoidance-styles` | **均值 123.2 ms**（`[105.9, 99.7, 102.7, 135.1, 155.8, 140.2]`） | **88.2 ms** |
| `document.body.style.userSelect = "none"`（`pointerdown`） | **283.0 ms**（禁用全部 Ophel 样式后仍为 **329 ms**） | **92.1 ms** |
| `document.body.style.userSelect = ""`（`pointerup`） | **272.6 ms** | — |
| `MainPanel` 11 选择器 `document.body.querySelector` 单次 | **2.14 ms** | — |
| 仅改 Shadow DOM 面板 `left/top`（不触发避让） | **0.1–0.5 ms**（仅布局项，不含重绘） | — |

#### CDP DevTools Trace：ChatGPT 30 帧拖拽 A/B 对照（`panelAvoidance` ON vs OFF）

| Chrome DevTools 指标 | 默认开启 `panelAvoidance` | 关闭 `panelAvoidance` | 变化幅度 |
|---|---:|---:|---:|
| 总耗时（30 步移动） | **3,752 ms** | 1,581 ms | **-57.9%** |
| 平均帧率 / 最大单帧 | **36.6 FPS / 150.0 ms** | 57.7 FPS / 66.7 ms | **+21.1 FPS** |
| >50ms 严重卡顿帧数 | **28 帧** | **1 帧**（`body.userSelect` 造成） | **-96.4%** |
| `UpdateLayoutTree`（样式重算） | **1,403.7 ms**（173×，max 49.2 ms） | **76.8 ms**（100×，max 30.3 ms） | **-94.5%** |
| `Layout`（布局回流） | **328.9 ms**（65×，max 66.1 ms） | **25.0 ms**（34×，max 1.3 ms） | **-92.4%** |
| `PrePaint` | **295.5 ms** | **35.3 ms** | **-88.1%** |
| V8 CPU 热点 | `querySelector` 108.6ms、`getBoundingClientRect` 36.5ms、`isPanelAvoidanceViewportTooNarrow` 19.0ms、`upsertStyle` 6.0ms、`getClientRects` 4.5ms | `getBoundingClientRect` 29.8ms | — |

Gemini 30 帧拖拽（默认开启）CDP 同样复现：**最大帧 166.7 ms**，`Style 147.5ms + Layout 246.3ms (max 66.4ms) + PrePaint 227.4ms + Paint 156.0ms + Commit 38.9ms = 816.1ms`，V8 CPU 热点同样指向 `getBoundingClientRect`（25.5ms）、`querySelectorAll`（22.0ms）、`isPanelAvoidanceViewportTooNarrow`（18.9ms）、`upsertStyle`（4.9ms）。

#### CDP 轨迹时间线摘录（`chatgpt-drag-default.json`）

```text
+  86ms | UpdateLayoutTree   | 34.6ms elems=8671       <- pointerdown: body.style.userSelect = "none"
+ 149ms | FireAnimationFrame |  5.7ms                  <- LayoutManager.syncPanelAvoidanceStyle()
+ 155ms | UpdateLayoutTree   | 41.4ms elems=138        <- 重算 #gh-panel-avoidance-styles (:has + [class*=...])
+ 197ms | PrePaint           |  7.2ms
+ 256ms | FireAnimationFrame |  5.6ms                  <- 下一拖拽帧重复
+ 261ms | UpdateLayoutTree   | 45.5ms elems=138
+ 408ms | FunctionCall       | 91.4ms                  <- ResizeObserver -> OutlineTab -> getClientRects()
+ 432ms | Layout             | 66.1ms dirty=152/21083  <- 21,083 个布局对象回流
...（连续 28 帧重复上述锯齿）
```

### 3.2 源码根因拆解

1. **[P0] `LayoutManager` `panelAvoidance` 在拖拽与吸附动画期间逐帧重写 `<style>` 引发整页回流**
   - `DEFAULT_PANEL_AVOIDANCE.enabled = true`（`src/constants/default-settings.ts:44-46`）。
   - `src/core/layout-manager.ts:1775-1788` 的 `panelAvoidancePanelObserver` 监听 `.gh-main-panel` 的 `["class", "style", ...]`。
   - `src/core/layout-manager.ts:1684-1710` 的 `isPanelHoverWidthAvoidanceSuppressed()` 在 `panel.classList.contains("dragging")` 时**显式返回 `false`**，未抑制拖拽态。
   - 拖拽每移动一帧 → `useDraggable.ts:152-153` 写 `panel.style.left/top` → `handlePanelAvoidancePanelMutation()` → `schedulePanelAvoidanceUpdate()`（`layout-manager.ts:2021-2039`）→ rAF 执行 `syncPanelAvoidanceStyle()` / `syncPanelAvoidanceEachScope()`（`layout-manager.ts:1858-1963`）→ 清空 `panelAvoidanceScopeCache` → 重查带 `:has(...)` 的作用域 + `getComputedStyle` / `getBoundingClientRect` → 按新坐标拼出新的 `padding-right` / `max-width` 规则 → `upsertStyle()` 改写 `document.head` 中 `#gh-panel-avoidance-styles` 的 `textContent`（`layout-manager.ts:2163-2169`）。
   - 此外，`edge-snap` 模式下松手会先 `panel.classList.remove("dragging")`，再跑 250ms 的 `animateToPosition()` 逐帧写 `left/top`（`src/hooks/useDraggable.ts:217-244`），同样会每帧触发避让重算。
   - ChatGPT 注入的 `#gh-panel-avoidance-styles` 包含大量 `[data-gh-panel-avoidance-scope="pane-1"] :is(main[data-app-shell-main-surface]:has(...) [class*="--thread-..."])`（`src/adapters/chatgpt-config.ts:92-141`），仅重算 138 个匹配节点就消耗 41–48 ms（真机 100–156 ms）。

2. **[P0] 避让改宽连锁触发 `OutlineTab` `ResizeObserver` → 全大纲 `getClientRects()` 击穿 `content-visibility`**
   - 避让样式改变对话区宽度后，`src/components/OutlineTab.tsx:1715-1720` 的 `ResizeObserver` 立即调用 `manager.markScrollPositionsStale()` 与 `handleScroll()` → rAF `runScrollSync()` 读取 `scrollContainer.scrollHeight` 并调用 `OutlineManager.updateScrollPositions()`（`src/core/outline-manager.ts:1672-1789`），对 `flatNodes` 中**每个已连接节点执行 `element.getClientRects()`**。
   - 真机 ChatGPT 控制台因此连续输出 **30+ 条** `[verbose] Rendering was performed in a subtree hidden by content-visibility`，迫使 Blink 放弃 ChatGPT 对屏外对话轮次的渲染跳过优化。

3. **[P0] 拖拽起手/松手修改 `document.body.style.userSelect` 触发全树继承重算**
   - `src/hooks/useDraggable.ts:114`（`handlePointerDown`）写 `document.body.style.userSelect = "none"`，`src/hooks/useDraggable.ts:214`（`handlePointerUp`）写回 `""`。
   - 因宿主页本身样式表与 DOM 庞大，**即使关闭所有 Ophel 样式表，修改 `body` 继承属性在 ChatGPT 仍耗时 277–329 ms**；同时还会触发 `LayoutManager.panelAvoidanceHostObserver`（`layout-manager.ts:288-294, 2005`，`target === document.body` 不在 `contentSelector` 内 → 判定 `affectsLayout = true`）。

4. **[P1] 拖拽热路径未使用 GPU 合成属性，且 `resizeOnHover: false` 泄漏全局监听与 `MutationObserver`**
   - `src/hooks/useDraggable.ts:152-153` 直接在原始 `pointermove`（无 rAF 合帧）修改 `left`/`top`（且 `src/style.css:2471-2475` 显式写有 `.gh-main-panel.dragging { transform: none !important; }`）；`.gh-main-panel` 无 `contain` 与 `will-change`，且含 `background-blend-mode: overlay`、40px `box-shadow` 及常驻 `backdrop-filter: blur(12px)` 子节点 `.gh-panel-header-hint`（`src/style.css:427-442, 615-616`）。
   - `src/components/MainPanel.tsx:1115-1124` 的 `handlePanelPointerEnter` 未判断 `resizeOnHover` 开关（默认 `false`），鼠标移入面板即调用 `setPanelHoveredState(true)` 与 `setIsHoverWidthRetained(true)` → 触发 `MainPanel` + 当前标签重渲染，并激活 `MainPanel.tsx:426-460` 的 `MutationObserver`（监听 `document.body` 和 `shadowRoot` 全子树），每次 DOM 变动遍历 11 选择器 `document.body.querySelector(OPHEL_HOVER_WIDTH_RETAIN_LAYER_SELECTOR)`（`src/utils/dom-toolkit.ts:151-163, 238-248`）。
   - 同源泄漏：`src/components/MainPanel.tsx:412-424` 还无条件注册了仅服务于 hover-width 的两个全局捕获监听器 `window.addEventListener("pointermove" / "pointerdown", ..., true)`。

---

## 4. 场景二：切换主题与圆形 `clip-path` ViewTransition 动画卡顿

### 4.1 实测数据：单次切换触发三次全文档 `SubtreeStyleChange`

#### 真机实测

| 测量项 | ChatGPT 真机（8,636 节点） | Gemini 真机（4,376 节点） |
|---|---:|---:|
| 设置 `html[data-gh-vt="expand"]`（旧快照前） | **955–1,006.5 ms**（禁 `#gh-global-styles` 降至 **538 ms**，该样式净增 **+417 ms**） | 探针 **249.7 ms**；真实点击 LoAF #1：**208.1 ms**（`click` INP **240 ms**，其中 JS 仅 **3.8 ms**，呈现延迟 **232.6 ms**） |
| 写 67 个 `--gh-*` 到 `<html>` + 切换宿主页亮/暗类（新快照） | 写变量 **547.7 ms** + 切 `.dark`/`.light` **503.6 ms** | 真实点击 LoAF #2：**171.4 ms**（`t=8178ms` 瞬间 67 次 `HTML[style]` 变更 + `BODY` class/style） |
| 移除 `html[data-gh-vt]`（380ms 尾帧） | **567.8 ms** | 探针 **157.1 ms**；真实点击 LoAF #3：**140.8 ms**（`t=8867ms` 与移除属性同毫秒触发 2 次 `BODY[class]` 变更） |

#### CDP DevTools Trace 时间线（`chatgpt-theme-shrink.json`，8,220 节点 `light -> dark`）

```text
+   6ms | UpdateLayoutTree | 98.9ms elems=9133   <- Recalc #1（旧快照前：html[data-gh-vt] * 全树失效）
+ 106ms | PrePaint         |  6.4ms
+ 130ms | UpdateLayoutTree | 91.4ms elems=9136   <- Recalc #2（新快照：67 个 --gh-* + html.dark + 6.6KB <style>）
[... 380ms 圆形 clip-path 动画窗口，raf.maxMs = 233.4ms，2 帧 >100ms ...]
+ 642ms | UpdateLayoutTree | 39.6ms elems=9148   <- Recalc #3（尾帧：移除 html[data-gh-vt] 全树失效）
+ 690ms | FunctionCall     |  5.5ms              <- ThemeManager.emitChange() 第 1 次全 <App> 重渲染
+ 696ms | TimerFire        |  7.1ms              <- setTimeout(0) setSettings() + 第 2 次全 <App> 重渲染
```

### 4.2 源码根因拆解

1. **[P0] `html[data-gh-vt] *` 造成进入与退出各一次额外全树重算**
   - `src/core/theme-manager.ts:593-609` 注入的 `#gh-global-styles` 使用 `html[data-gh-vt] *, html[data-gh-vt] *::before, html[data-gh-vt] *::after`，Blink 将 `[data-gh-vt]` 标记为 `SetWholeSubtreeInvalid()`。
   - `theme-manager.ts:1537` 在 `startViewTransition` 之前设置 `data-gh-vt`（Recalc #1，仅为了拍静止的旧快照！）与 `theme-manager.ts:1507` 在尾帧移除 `data-gh-vt`（Recalc #3）迫使全部节点及伪元素重算两遍；此前 `theme-manager.ts:1693-1694` 还在 `<html>` 写入可继承变量 `--theme-x`/`--theme-y`（实际上 `L623` 初始半径为 `0px` 本身不可见，随后 `L1756-L1760` 会直接用 JS 传入真实坐标）。

2. **[P0] 向 `<html>` 写入 67 个继承型 `--gh-*` 变量 + 宿主侧叠加开销**
   - `src/core/theme-manager.ts:1075-1083` 将全部 **67 个** `--gh-*` 主题变量写入 `document.documentElement.style`（历史原因是兼容挂在 `document.body` 的 Portal 弹窗，见 `DESIGN.md:509`）。但宿主页原生主题适配器中 ChatGPT 仅引用 **11 个**、Gemini 仅引用 **9 个**；其余 ~56 个仅用于 Ophel 面板与弹窗。
   - **收益边界说明**：在**亮 ↔ 暗切换**时，宿主页自身切换 `html.dark`/`body.dark-theme` 本身就会触发 1 次不可避免的 Recalc #2；但剥离这 ~56 个根变量 + 清理 `src/styles/user-query-markdown-inline.ts:100-117` 中 4 条挂在 `html.dark`/`body.dark` 下、以 `*:not(pre)...` 结尾的千问规则，既能**降低 Recalc #2 的单节点传播与 `color-mix()` 计算成本**，更能**彻底消除同亮暗模式下切换 24 套预置主题时的全文档样式重算**。
   - **ChatGPT 回调内叠加开销**：
     - 同步 `document.cookie` 读写 IPC（`src/adapters/chatgpt.ts:816-854, 7107`）；
     - 首次切换在 VT 回调内同步插入 6,622 B 的 `#gh-chatgpt-theme-toggle`，其中包含属性子串扫描 `[style*="--color-background-primary"]`（`src/styles/native-theme-adapters/chatgpt.ts:93, 128, 270-276`）；
     - 回调内（`chatgpt.ts:292 → 189-195`）与尾帧恢复监控时（`theme-manager.ts:1803 → 1365 → chatgpt.ts:260-267`）**两次**执行全页 `document.body.querySelectorAll('[data-theme="light"], [data-theme="dark"]')`。

3. **[P0] 为什么 380ms 圆形 `clip-path` 动画本身也卡？**
   - 按 View Transitions 规范，`::view-transition-new(root)` 是**活文档实时渲染图层**，不是静态位图。在 `3841×1880` 物理分辨率下，两层全屏 RenderPass 做圆形 `clip-path` 遮罩合成，同时长对话新主题的视口外滚动兴趣区域瓦片仍在后台异步光栅化。
   - **Shadow DOM 与隐藏态 `backdrop-filter` 未抑制**：
     - 默认 `hideWhenPanelOpen: true` 时，`.quick-btn-group.group-hidden` 仅靠 `opacity: 0; pointer-events: none` 隐藏（`src/components/QuickButtons.tsx:1479, 1500-1501`），依然保持 `backdrop-filter: blur(28px) saturate(190%) contrast(102%)` + 4 层 `box-shadow`（`src/style.css:2892-2900`）；
     - `:host([data-gh-vt])`（`src/style.css:5392-5402`）未关闭面板及气泡上的 `backdrop-filter`（如 `.gh-panel-header-hint` 的 `blur(12px)`），外加 ChatGPT 原生毛玻璃（`disableBackdropBlur` 默认 `false`）；（注：若切换至 5 套带 SVG `<feTurbulence>` 噪点滤镜的非默认预置主题，还会额外引入 CPU 滤镜光栅化）。
   - `#gh-global-styles` 未对 `::view-transition-group(root)` 设置 `animation: none`（UA 默认并行运行 250ms group 动画）。
   - **动画期内仍有未暂停的后台活动强迫活图层重提交**：ChatGPT `nestedThemeObserver` 在 VT 回调内即重新挂载（`native-theme-adapters/chatgpt.ts:293`）；`OutlineManager` 的 2s 周期刷新（`outline-manager.ts:593-596`）与 `ChatGptPerfManager` 250ms 检测无 `isThemeTransitionActive()` 检查；`QuickButtons` 鼠标移动事件（`QuickButtons.tsx:1463-1471`）仍会读 `getBoundingClientRect()` 并写 `--qb-spotlight-y`。

4. **[P1] 尾帧（`t = 380ms`）多重任务堆叠**
   - `theme-manager.ts:1507-1520, 1803, 1833, 1842` 在动画结束帧同一时刻执行：移除 `data-gh-vt`（Recalc #3）+ ChatGPT 第二次全页 `querySelectorAll` / Gemini 派发 `StorageEvent("Bard-Color-Theme")`（`src/adapters/gemini.ts:6522-6530`，在真机 `t=8867ms` 实测触发 Angular Zone.js 变更检测并两次改写 `body.class`）+ `emitChange()` 触发第 1 次全 `<App>` 重渲染 + 下一个 `setTimeout(0)` 中 `setSettings()` 触发 `normalizeSettings`、`subscribeModuleUpdates` 10+ 次 `JSON.stringify`（`src/core/modules-init.ts:590-800`）以及第 2 次全 `<App>` 重渲染。

---

## 5. 场景三：「点击面板进行操作」卡顿

CDP Trace `chatgpt_panel_clicks`（点击 2 个大纲项 + 切换 3 次标签）实测：`EventDispatch 121.0ms (max 29.7ms)`、`FunctionCall 126.3ms`、`Layout 50.2ms (max 23.8ms)`、`Paint 56.8ms`，V8 CPU 热点直接出现 `injectBookmarkIcons`、`querySelector`、`getBoundingClientRect`。

1. **[P0 点大纲项] `clearForceVisible()` 无条件 `this.notify()` 触发四重连锁风暴**
   - 点击大纲项（`src/components/OutlineTab.tsx:1849-1853`）→ `clearLocateHighlight({ clearForceVisible: true })`（`:1356-1375`）→ `OutlineManager.clearForceVisible()`（`src/core/outline-manager.ts:1991-2015`）遍历 `this.tree`，**即使零个节点拥有 `forceVisible === true`，仍在第 2014 行无条件调用 `this.notify()`**。
   - **连锁 ①（`OutlineTab` 全树重算）**：`OutlineTab.tsx:1106` 执行 `setTree([...state.tree])` 生成新数组引用，重算 `buildVisibilityMaps` / `flattenVisibleOutlineTree` / `buildOutlineVirtualMetrics` / JSX 内的 `tree.filter`/`tree.some`/`hasBookmarkedNode`；同时行内回调 `ref={(el) => setItemRef(node.index, el)}`（`OutlineTab.tsx:683`）每次渲染把全部 ~30–40 个可见行 ref 先解绑再重绑（高亮项还会跑 `listRef.current.querySelectorAll`）。
   - **连锁 ②（`InlineBookmarkManager` 全对话重扫）**：`src/core/inline-bookmark-manager.ts:97-107` 订阅了 `outlineManager`，因此**每点击一次大纲项，就会触发 `injectBookmarkIcons()` 遍历整段长对话的全部标题与提问**（已由 CDP V8 Profiler 直接证实）。
   - **连锁 ③（`anchorStore` 触发 4,265 行 `<App>` 全树重渲染）**：跳转前 `saveAnchor()` 调用 `anchorStore.set()`；由于 `App.tsx:3229` → `useShortcuts.ts:126` → `useOutlineNavigation.ts:18-20` 通过 `useSyncExternalStore` 将 `<App>` 绑定到了 `anchorStore` 和 `outlineManager`（而 `useShortcuts` 甚至未使用 `anchorPosition`！），每次点击大纲/顶部/底部/锚点都会重渲染整个 `<App>` → `<MainPanel>` → `<OutlineTab>` → `<QuickButtons>` → `<SettingsModal>` → `<DisclaimerModal>`（全无 `React.memo`）；此外 `MainPanel.tsx:946-952` 也订阅了原始数值 `anchorPosition: number`。
   - **连锁 ④（`useDraggable` 事件监听反复拆装）**：`App.tsx:3733-3737` 传入内联箭头函数 `onEdgeSnap`/`onUnsnap`，导致每次 `<App>` 重渲染都命中 `useDraggable.ts:345-368` 的依赖变化，拆装全部 5 个 DOM/window 监听器。

2. **[P1 悬停与 `<Tooltip>` 放大]**
   - Gemini 真机实测鼠标移入面板即产生 `pointerover 96ms`（`presDelay 77.6ms`）。
   - 每行大纲挂 3 个 `<Tooltip>`；悬停大纲行时 `Tooltip.tsx:211-225` 调用 `hasTruncatedText()`（`src/utils/dom-tooltip.ts:434-458`）执行 `root.querySelectorAll("*")` + 逐个 `getComputedStyle()`；点击时卸载 Tooltip Portal 修改 ShadowRoot `childList`，随即唤醒 `MainPanel.tsx:433-450` 误挂的 `MutationObserver`，再扫一遍 11 选择器 `document.body.querySelector`。

3. **[P1 切标签、改设置与 360KB Shadow CSS]**
   - `MainPanel.tsx:1669-1701` 条件卸载非激活标签：切回 `OutlineTab` 同步调用 `manager.setActive(true)` → `refresh()` → 全量 `getClientRects()` + 每个 `<Tooltip>` 在 `useEffect` 里 `setPortalContainer` 二次渲染（`Tooltip.tsx:287-293`）；`PromptsTab` 完全未虚拟化（`PromptsTab.tsx:3483-3669`），每张卡片含 `transition: "all 0.2s"` + 6–7 个 `<Tooltip>`。
   - 点击任何改设置按钮都会跑全量 `normalizeSettings()` 重建所有切片对象引用（`settings-store.ts:166, 206, 229`），唤醒 6 处无 selector 的 `useSettingsStore()`（`MainPanel.tsx:179`、`QuickButtons.tsx:146`、`OutlineTab.tsx:937`、`SettingsModal.tsx:93`、`DisclaimerModal.tsx:9` 等）并同步 `JSON.stringify` 整份设置落盘。
   - ShadowRoot 内常驻 ~360 KB CSS（`style.css` 134KB + `conversations.css` 34KB + 经 `requestIdleCallback({ timeout: 1500 })` 预载的 `settings.css` 180KB + `release-notes.css` 12KB，`src/utils/panel-lazy-styles.ts:59-75`），且全仓库 CSS 零 `contain` 声明。（注：`settings.css` 仅位于 ShadowRoot 内且按 `.settings-*` 桶哈希索引，不影响宿主页计算，保留空闲预载即可，见第 8 节。）

---

## 6. 场景四：Gemini 流式生成期间卡顿（含用户提问 Markdown 与 Mermaid）

### 6.1 实测数据

#### Gemini 真机临时对话实时流式实测

| 实测阶段 | 关键指标 |
|---|---|
| **默认配置流式 6 秒**（1 轮，1,172 节点） | **23 个 LoAF、12 个 LongTask**；峰值 **166.3 ms（`forcedLayout 67.8ms`）**、**146.2 ms（`forcedLayout 53.0ms`）**、**139.6 ms**、**118.2 ms**；流式过程连续 11 帧 50–62ms，每帧 `forcedLayout 8–10ms`；**`#gh-panel-avoidance-styles` 被重复插回 `<head>` 末尾 10 次**；同一条 `<user-query>` 在 `t=9051ms` 与 `t=12443ms` **被 Markdown 渲染 2 次**；同一张 4 行表格被叠插 **8 个**“表格复制 Markdown”按钮 |
| **开启 Mermaid 首次渲染 2 图** | `assistant-mermaid-vendor.js`（1.95 MB）Parse/Compile/Eval + 2 图渲染连续 3 个 LoAF：**129.2 + 106.2 + 86.8 = 322.2 ms**（349 次 body 变更 / 287 新增节点），并再次触发 `#gh-panel-avoidance-styles` 搬移 |
| **开启 Mermaid 新一轮流式（3 图）** | 提问与首包双次 `user-query-markdown` 触发 **199.2 ms（`forcedLayout 121.9ms`）+ 156.2 ms（`forcedLayout 103.9ms`）**；流式收尾 3 图集中渲染触发连续 4 个 LoAF：**90.7 + 161.6 + 249.7 + 58.3 = 560.3 ms**（`forcedLayout 64.8ms`，`document.body` 730+ 次变更） |

#### CDP Trace 三路严格对照（同一 35 轮 / 60-chunk Gemini 流式模拟）

| Chrome DevTools 指标 | 无 Ophel 基线 | Ophel 默认开启 | Ophel + `assistantMermaid` |
|---|---:|---:|---:|
| 主线程总任务 `RunTask` | 217.5 ms (920×) | **789.3 ms（3.6×）** | **917.4 ms（4.2×, 3,076×）** |
| JS `FunctionCall` / `EvaluateScript` | 10.1 ms / 0 ms | **370.9 ms（36.7×）** / 0 ms | **319.3 ms / 43.9 ms** |
| 样式重算 `UpdateLayoutTree` | 1.8 ms (60×) | **35.2 ms (372×, 19.6×)** | **54.5 ms (470×, 30.3×)** |
| 布局次数 `Layout` | 60× | **96×** | **162×（2.7×）** |
| 最大单帧时间 | 16.9 ms（60 FPS） | **33.3 ms** | **66.7 ms** |
| V8 CPU 火焰图 Top 热点 | 无 DOM 查询 | `querySelector` 115.6ms、`querySelectorAll` 33.2ms、`generateSignature` 10.9ms、`injectBookmarkIcons` 10.2ms、`cloneNode` 9.7ms、`getClientRects` 6.7ms | `querySelectorAll` 43.9ms、`querySelector` 41.1ms、GC 20.2ms、`isPanelAvoidanceViewportTooNarrow` 17.6ms、`cloneNode` 11.3ms、`generateSignature` 9.5ms、`injectBookmarkIcons` 8.9ms、`getBoundingClientRect` 8.7ms、`getClientRects` 7.0ms |

### 6.2 源码根因拆解

1. **[P0 用户提问 Markdown 渲染] 同步阻塞 + Gemini 乐观节点替换导致双重渲染 + `SharedObserverManager` 连坐放大**
   - `src/core/user-query-markdown.ts:142-144, 444-597` 挂在 `DOMToolkit.each()` → 全局 `SharedObserverManager`（`document`, `childList + subtree`，`src/utils/dom-toolkit.ts:431-462`），在 `MutationObserver` 微任务内**完全同步执行**：`textContent` → `cloneNode(true)`（`src/adapters/gemini.ts:2884`）→ `markdown-it` + 6 插件 + `highlight.js` + `KaTeX` → `setSafeHTML` → `textContainer.after(rendered)`（`gemini.ts:6138`）→ 向 `<head>` 注入 16.3KB `#gh-user-query-markdown-style`（立即唤醒全页重算与两个 `<head>` 观察者）。
   - **真机实测确认的双重渲染**：Gemini 发送提问时先挂载乐观 `<user-query>`，流式首包到达时 Angular 替换为正式 `<user-query>`，导致同一条提问在 `t=0` 和流式首帧各同步渲染一次；历史长对话加载/上滑补加载时则会在单个微任务中同步渲染全部 N 条 Markdown 提问。
   - **同处 `SharedObserverManager` 的放大器**：Gemini 默认注册的 `startGeminiCanvasPanelActions()`（`src/adapters/gemini-config.ts:192-197`）含 **4 个 `:has(...)` 选择器（其中 `immersive-panel extended-response-panel:has(canvas-create-button)` 重复书写了两遍）**，流式期**每插入一个 DOM 节点**都要对全部 4–5 个回调执行 `matches + querySelectorAll`，直接占据 V8 火焰图首位（148.8ms）。

2. **[P0 Mermaid 渲染] 未拆分流式与主题队列 + 双重入队 + `document.body` 临时节点风暴 + `zoom=1` 冗余强回流**
   - **流式期全量重扫**：`src/core/assistant-mermaid-renderer.ts:741-758, 831-841` 为了兼容“流式生成期间切换主题时立即重绘历史已渲染块”（`isThemeOnlyUpdateForRenderedBlock`），没有在批次头按 `batchGenerating` 早退，而是对所有流式新增/变更响应照常执行 `processResponseElement()`：
     1. 每 **200ms（5×/s）**调用 `GeminiAdapter.isGenerating()`（`src/adapters/gemini.ts:6401-6413, 2474-2491`）→ 祖先 `getComputedStyle` 循环 + `element.getBoundingClientRect()`（**强制回流 5×/s**）；
     2. `src/adapters/gemini-config.ts:339` 的 `export.assistantResponseSelector = "model-response, .model-response-container .markdown"`（与导出共用）被 Mermaid 复用，导致外层 `<model-response>` 与内层 `.markdown` **双重入队**，每个代码块被扫描两遍；
     3. `findAssistantMermaidBlocks()`（`src/adapters/base.ts:435-467`）对所有代码块（包括 Python/TS/JSON）执行 9 分支 `querySelectorAll`、提取完整 `textContent` 并按行拆分正则归一化，直到第 838 行才延迟。
   - **加载与渲染爆卡（已修正 `script.async` 与 runner 归因）**：
     1. 首次加载 1.95 MB `assets/assistant-mermaid-vendor.js` 产生 ~129ms LoAF 属于 V8 主线程同步 **Parse + Compile + Evaluate** 成本（`mermaid-runtime.ts:37` 的 `script.async = false` 仅保证动态脚本顺序执行，动态插入脚本本身已是异步下载，改 `async = true` 无收益）；
     2. `assets/assistant-mermaid-runner.js:7-8, 375-453` 虽已内置串行 `renderQueue` + 16ms 让帧，但单次 `mermaid.render()` 耗时本身高达 90–250ms，且将临时 `<div id="d...">` + `<svg>` 直接挂在 **`document.body`** 下，瞬间唤醒 `LayoutManager.panelAvoidanceHostObserver` 与 `SharedObserverManager`（对整棵 SVG 树跑 4 个 `:has()`）；
     3. 渲染完成后 `assistant-mermaid-renderer.ts:891` 无条件调 `applyPreviewZoom(panel, DEFAULT_PREVIEW_ZOOM)`（`1`）→ `L1153-L1172` 读 `svg.getBoundingClientRect()` 并立刻写 `svg.style.width`，实际上 `zoom === 1` 靠 CSS 自适应即可，无需在多图连渲时制造读写交替布局抖动。

3. **[P0 流式期 `<head>` 样式表 10 次重复搬移]**
   - `src/core/layout-manager.ts:2167-2169` 的 `upsertStyle()` 判断 `if (style.parentElement !== document.head || this.hasFollowingStylesheet(style)) document.head.appendChild(style)`。
   - Gemini Angular 在流式期间持续向 `<head>` 插入组件 `<style>`，而输入区加载动画/按钮类变更不断触发 `panelAvoidanceHostObserver`（`layout-manager.ts:2005` 凡不在 `contentSelector` 内的属性变更均视为 `affectsLayout = true`），导致每次 rAF 即使避让 CSS 内容完全一致，也反复把 `#gh-panel-avoidance-styles` 从 `<head>` 摘下重插到末尾，引发整页样式级联重算。
   - 此外，Gemini 的 `panelAvoidanceLayoutSelector` 未去重，重复拼接了 3 遍 `body:not(:has(bard-sidenav-content)) main.chat-app`（`layout-manager.ts:196-206, 2010-2015`）。

4. **[P0 流式期高频强制回流 & O(N) 深克隆]**
   - **`InlineBookmarkManager` 流式策略过重**：`src/core/inline-bookmark-manager.ts:524-530, 617-631` 有意使用 `!this.injectScheduledDuringGeneration` 实现“流式期重置防抖 + 1200ms 兜底”，但在流式输出标题或紧邻段落时，每个 token 都会触发 `adapter.isGenerating()`（`:603` 强制回流），且每 ≤1.2s 全量调用一次 `extractOutline(6, true, false)`。
   - **Gemini `extractOutline()` 全对话 `cloneNode(true)`**：`src/adapters/gemini.ts:6319-6330 → 2884-2896` 每次提取大纲都对**全部历史 `<user-query>`** 执行 `element.cloneNode(true)`；叠加 `InlineBookmarkManager`（1.2s）与 `OutlineManager`（2s），流式期每秒以上执行全对话深克隆。
   - **`OutlineTab` 流式防抖全量 `getClientRects()` + Effect 拆装**：`src/components/OutlineTab.tsx:171-196` 通过 `MutationObserver` + 流式 300ms / 非流式 120ms 防抖（含 `!isPanelVisible() || document.hidden` 早退）调度 `runScrollSync()`，在流式持续变动期间频繁触发 `isSiteGenerating()` + `scrollHeight` + 全节点 `getClientRects()`；且 `OutlineTab.tsx:1545-1774` 依赖 `tree.length`，每多一个新标题就拆装整套 Observer/滚动监听并同步重算一次。
   - **ChatGPT 专属流式/空闲放大**：`ChatGPTAdapter.getObserveTarget()` 返回 `document.body`（`src/adapters/chatgpt.ts:1792-1794`），导致 `OutlineManager`、`InlineBookmarkManager`、`QuickQuoteRenderer` 等共 8 个观察者全挂在 `document.body`；`traits.periodicOutlineRefresh: true`（`chatgpt-config.ts:200`）使大纲面板打开时即便空闲也每 2s 全量刷新；`TabManager` 每 3s 扫 `querySelectorAll("[data-message-model-slug]")`（`chatgpt.ts:6885-6905`），思考模式每 350ms 轮询 `isGenerating()`；`ChatGptPerfManager` 另挂 `document.body` 观察者每 250ms 调 `isGenerating()`（且缺少 `isThemeTransitionActive()` 守卫）。

5. **[P1 顺带发现的流式 Bug] Gemini 表格复制按钮重复注入**
   - `src/core/copy-manager.ts:474-487` 中，命中 `target` 分支时有 `if (container.querySelector(":scope > .gh-table-copy-btn")) return`，但 Gemini `<table-block>` 走的 `else` 分支遗漏了该判重，导致流式增量替换 `<table>` 时同一容器叠加注入 8 个复制按钮。

---

## 7. 并发监听与定时任务全景清点（默认配置）

| 类型 | Gemini（默认） | Gemini（+Mermaid） | ChatGPT（默认） | 主要位置 |
|---|---:|---:|---:|---|
| **`MutationObserver`** | **14–15**（7–8 个 `subtree`，4 个 `characterData`，2 个 `head`） | **16–17**（5 个 `characterData`） | **13–15**（首 30s 16 个；切主题后 +1 永久 `body` 观察者；最多 **8 个 `body/document` 全子树**） | `dom-toolkit.ts:431`, `layout-manager.ts:288/1775`, `inline-bookmark-manager.ts:523`, `outline-manager.ts:558/606`, `OutlineTab.tsx:168`, `QuickQuoteActions.tsx:685`, `tab-manager.ts:495`, `gemini-title-guard.ts:101`, `theme-manager.ts:1306`, `conversation/manager.ts:1183`, `assistant-mermaid-renderer.ts:523/535`, `chatgpt-perf-manager.ts:132`, `native-theme-adapters/chatgpt.ts:211` |
| **`ResizeObserver`** | **5** | **5** | **5** | `layout-manager.ts:1792/1825`, `OutlineTab.tsx:1715/1785`, `QuickButtons.tsx:714` |
| **`scroll` 监听** | **3**（含 1 个非 passive `window` capture） | **3** | **2** | `OutlineTab.tsx:1710/1781`, `QuickQuoteActions.tsx:905` |
| **全局 `pointer/mousemove`** | **3** | **3** | **3** | `MainPanel.tsx:417`, `App.tsx:1385`, `QuickButtons.tsx:441` |
| **常驻/流式定时器** | **5–6** | **7–8** | **6–7** | `page-url-change-broadcaster.ts:71`(1s), `tab-manager.ts:282`(3s)/`:721/777`(350ms), `outline-manager.ts:588`(ChatGPT 2s)/`:613`(Gemini 500ms)/`:648`(2s), `OutlineTab.tsx:179`(防抖 300/120ms), `inline-bookmark-manager.ts:617`(450/1200ms), `chatgpt-perf-manager.ts:25`(250ms), `assistant-mermaid-renderer.ts:14/764`(200ms/2s) |
| **主世界原型 Hook** | `fetch`/`XHR`（克隆并消费完整 SSE 流）、`watermark` `fetch` 包装、`document.title`、`scroll*`、`addEventListener` | 同左 + 渲染期改写 `Element.prototype.innerHTML` | `fetch`/`XHR`、`Node.prototype.appendChild`（全站每次插节点执行）、`scroll*`、`addEventListener` | `network-monitor.ts:278`, `gemini-watermark-main.ts:92`, `gemini-title-guard.ts:67`, `chatgpt-cm-batch-mount.ts:173`, `scroll-lock-main.ts`, `keyboard-guard-main.ts` |

---

## 8. 已排除的误判项（避免重复投入）

- **`OutlineTab` 列表 DOM 数量**：已实现定高 38px 虚拟列表（`VirtualizedOutlineTree`，`OutlineTab.tsx:871-918`），滚动高亮走直接 DOM class 切换；大纲卡顿主因是 `clearForceVisible()` 无条件 `notify()`、`updateScrollPositions()` 全量 `getClientRects()` 与 `anchorStore` 触发 `<App>` 重渲染。
- **拖拽期间写 Zustand / `chrome.storage`**：`useDraggable.ts` 拖拽过程中零 React `setState`、零存储写入。
- **关闭状态的全局搜索索引**：`useGlobalSearchData.ts:1236-1445` 与 `App.tsx:216-221` 已做关闭短路。
- **默认悬浮模式下的边缘吸附控制**：`useEdgePeekController.ts:122-125` 在 `panelMode: "floating"` 下直接早退。
- **面板展开时的 `QuickButtons` 接近检测**：`QuickButtons.tsx:441` 在 `isPanelExpanded === true` 时早退不调 `getBoundingClientRect()`（但隐藏元素仍挂 `backdrop-filter: blur(28px)` 的问题依然存在）。
- **`ConversationsTab` 列表渲染**：已使用 `React.memo(ConversationItem)` 与 30 条分批渲染（仅 `PromptsTab` 未虚拟化）。
- **空闲预载 `settings.css`（180KB）与 `release-notes.css`（12KB）**：虽然体积较大，但它们仅注入在 `plasmo-csui.shadowRoot` 内（~200–700 个节点），对 ChatGPT/Gemini 宿主页（8k–80k 节点）的样式重算为 **0 ms 影响**；在 Shadow DOM 内，Blink 按最右类名哈希分桶（`RuleSet`），未打开弹窗时 `.settings-*` / `.release-notes-*` 规则在 O(1) 查表阶段即被跳过，实际样式匹配开销 <0.5ms、仅占约 1–2MB CSSOM 内存。反之取消预载会在首次打开设置弹窗时引入 FOUC 闪烁风险，且在油猴端可能增加网络等待延迟，**收益远小于体验风险，明确保留不改**。

---

## 9. 修订后的分批落地计划（Batch 1 → Batch 2 → Batch 3）

为控制回归面并便于逐批用 CDP Trace 与真机对照验收，按 ROI 与风险拆分为 3 个独立批次：

### Batch 1：快赢止血 + 拖拽降载（高 ROI、极低回归风险）

1. **`LayoutManager` 拖拽与流式止血**（`src/core/layout-manager.ts`）
   - 拖拽中（`panel.classList.contains("dragging")`）以及 `edge-snap` 松手动画期间（`data-edge-snap-transitioning="true"`）均跳过 `syncPanelAvoidanceStyle()`，仅在拖拽/吸附结束时结算一次避让布局。
     - **明确声明的 UX 行为变更**：拖拽与吸附动画过程中，对话区不再实时跟手缩放，而是在松手/动画结束时一次性平滑结算到位（以此换取拖拽帧率从 ~8–36 FPS 提升至接近满帧）。
   - **`upsertStyle()` 拆分两步，Batch 1 只做零风险止血**：
     - **Step A（Batch 1 执行）**：当 `style.parentElement === document.head && style.textContent === css`（已挂载且内容一字未变）时直接早退，**不再因 `hasFollowingStylesheet(style)` 触发 `<head>` DOM 搬移**——仅此一步即可将 Gemini 流式期 10 次无效搬移降为 **0 次**，且首次挂载/避让值变化时仍保留原有保序语义；
     - **Step B（独立可选，不在 Batch 1 捆绑）**：仅当后续观测到宿主页后插同权重 `!important` 样式真实覆盖避让规则时，再单独验证针对性提权方案。
   - 对 Gemini `panelAvoidanceLayoutSelector` 去重，消除 3× 重复的 `:has(bard-sidenav-content)`。
2. **`useDraggable` 零整页重算 + rAF 合帧**（`src/hooks/useDraggable.ts`）
   - 删除 `document.body.style.userSelect = "none"` / `""`，改为拖拽期临时绑定捕获阶段 `document.addEventListener("selectstart", preventSelect, true)`（**0 ms 样式重算**，跨 Chrome/Firefox 与 Shadow DOM 边界防误选）；解绑路径必须完整覆盖 **`pointerup`、`pointercancel`、组件卸载清理（`useDraggable.ts:363-367`）以及拖拽中途 `disabled` 清理（`useDraggable.ts:372-380`）** 四处出口。
   - 对 `handlePointerMove` 的 `panel.style.left/top` 写入增加 `requestAnimationFrame` 合帧（把 125–1000Hz 原始鼠标上报收敛到每帧最多写 1 次，且不破坏现有 `left/top` 真值源）；`edge-snap` 松手动画期间挂 `data-edge-snap-transitioning="true"`。
   - （注：原 v2 中的 `setPointerCapture` 条目经核实 `useDraggable.ts` 本身无此调用，已移除；`transform: translate3d` 改造因与 `style.css:2471-2475` 冲突且仅省 0.1–0.5ms 布局时间，移至 Batch 3 按需评估。）
3. **面板点击与默认关闭项止血**（`src/core/outline-manager.ts`、`src/hooks/useShortcuts.ts`、`src/components/MainPanel.tsx`）
   - `OutlineManager.clearForceVisible()` 记录 `changed` 标记，仅在确实清除了至少一个 `forceVisible` 节点时才调用 `this.notify()`（已逐一核实全部 4 处调用点 `OutlineTab.tsx:1294, 1321, 1370, 2232`，均不依赖无节点变更时的强制 `notify()` 副作用）。
   - 将 `useOutlineNavigation(outlineManager)` 从 `useShortcuts.ts:126` 移出（快捷键触发时按需读取 `anchorStore.get()` / `outlineManager`），断开点击大纲 → `<App>` 重渲染链。
   - `MainPanel` 在 `!canResizeOnHover`（即 `resizeOnHover === false`）时彻底短路悬停态 `setIsHoverWidthRetained`、`MutationObserver`（`MainPanel.tsx:426-460`）以及 2 个全局捕获 `pointermove`/`pointerdown` 监听器（`MainPanel.tsx:412-424`）。
4. **明确 Bug 修复与低风险微优化**
   - `src/core/copy-manager.ts:479-487`：`else` 分支（Gemini `<table-block>`）补齐 `if (container.querySelector(":scope > .gh-table-copy-btn")) return` 判重，根治流式期重复注入 8 个复制按钮。
   - `src/adapters/gemini-config.ts:192-197`：删除重复的 `immersive-panel extended-response-panel:has(canvas-create-button)`（改动后按规范跑 `pnpm adapters:validate`）。
   - `src/styles/user-query-markdown-inline.ts:100-117`：将 4 条千问规则从 `html.dark .gh-user-query-markdown-qianwen *:not(...)` 收窄为精确子元素选择器。
   - `src/components/ui/Tooltip.tsx:287-293` & `src/utils/dom-tooltip.ts:434-458`：将 `portalContainer` 延迟到 `isVisible` 首次为 `true` 时解析（或从顶层 Context 透传 ShadowRoot），消除挂载期二次渲染；精简 `hasTruncatedText()` 避免 `querySelectorAll("*")` 全子树遍历。
   - `src/core/chatgpt-cm-batch-mount.ts:104-112`：将 `child.nodeType !== 1 || (child as Element).childElementCount !== 2` 提前为首个快路径判断。

### Batch 2：主题切换重构 + Gemini / ChatGPT 流式深度优化

1. **`ThemeManager` 消除 3× 全树重算并完整兼容 `body` Portal 弹窗**（`src/core/theme-manager.ts`、`src/style.css`、`src/styles/native-theme-adapters/`）
   - 删除 `theme-manager.ts:1693-1694` 写 `--theme-x/--theme-y`，`L623` 改 `clip-path: circle(0px at 0px 0px)`；补齐 `::view-transition-group(root) { animation: none; }`。
   - **拆分 `--gh-*` 作用域（严守 `DESIGN.md:509`）**：
     - `<html>` 上仅保留当前站点原生主题适配器实际引用的 **9–11 个** `--gh-*` 变量（`syncNativePageTheme === false` 时可零写入）；
     - 完整 67 个变量写入 ShadowRoot `:host`，同时在 `<head>` 维护 `<style id="gh-portal-theme-vars">` 精确作用域到统一标记 `[data-ophel-portal], .gh-toast, .ophel-tooltip`；
     - **全仓直接 `createPortal(..., document.body)` 精确清点（共 12 处，分布在 9 个文件）**，为各根容器统一加 `data-ophel-portal="true"`：
       1. `src/components/ui/Dialog.tsx:417`（`DialogOverlay`，复用覆盖多个业务弹窗）
       2. `src/components/ConversationDialogs.tsx:248`
       3. `src/components/ConversationMenus.tsx:187`
       4. `src/components/LoadingOverlay.tsx:181`
       5. `src/components/prompts/ImportDialog.tsx:25`（target L99）
       6. `src/components/prompts/PromptEditorDialog.tsx:460`（target L732）与 `:659`（target L850）
       7. `src/components/prompts/PromptPreviewModal.tsx:295`（target L385）
       8. `src/components/PromptsTab.tsx:2942`（target L3051）与 `:3798`（target L3826）
       9. `src/components/QueueOverlay.tsx:892` 与 `:924`（`targetContainer = document.body`，L874）
       - 另含条件挂载 `body` 的 `src/components/ui/Tooltip.tsx:425` 与非 React DOM 浮层（`toast` / `QuickQuote` / `UsageCounter`）。
   - **消除 Recalc #1 且避免内部矛盾**：
     - 静止旧快照不需要提前禁用 `transition`，将 `transition: none` 移入 `startViewTransition` 回调内与宿主页 `.dark` / `body.dark-theme` 变更同帧合并；
     - 实测核查 ChatGPT / Gemini 中实际带 `view-transition-name` 的具体元素，以精准选择器替代 `html[data-gh-vt] *`，彻底消除进入/退出两轮全树重算；
     - 仅在 Shadow DOM `:host([data-gh-vt])` 关闭 `backdrop-filter`，不在主文档引入 `html[data-gh-vt] *`；`.quick-btn-group.group-hidden` 改为追加 `backdrop-filter: none; -webkit-backdrop-filter: none; box-shadow: none;`（保留 0.3s `opacity` 淡出动画，不改 `display: none`）；严格遵守 `DESIGN.md:411-413` 保留圆形 ViewTransition 动效。
   - **ChatGPT / Gemini 尾帧去拥堵与防竞态**：
     - 预注入 `#gh-chatgpt-theme-toggle`（移出首次切换回调）并消除 `[style*="--color-background-primary"]` 全树子串扫描；
     - 若将 ChatGPT `document.cookie`、第二次 `syncNestedThemeSubtree` 及 Gemini `StorageEvent("Bard-Color-Theme")` 延后到 `requestIdleCallback`，**必须同步延后 `startThemeMonitoring()` 或在写入窗口显式屏蔽自触发**，杜绝 `hostThemeObserver` / `cookieStoreListener` 误判闪回；
     - 合并尾帧 `emitChange()` 与 `setSettings()`，消除两次全 `<App>` React 重渲染。
2. **`isGenerating()` 双向 TTL 缓存 + 结束沿即时失效/旁路**（`src/adapters/base.ts`、`src/adapters/gemini.ts`、`src/adapters/chatgpt.ts`）
   - 为 `isGenerating()` 的 `true` 与 `false` 结果均引入 **200–250ms TTL 缓存**，并在非 DOM 确认轮询路径上复用 `base.ts:789-796` 已经由 `TabManager` 确认过的 `this.networkGenerationActive`（不盲信未确认的原始 `NetworkMonitor` 事件，亦不盲换同样触发样式计算的 `checkVisibility()`）。
   - **消除 `true → false` 结束沿 250ms 延迟**：适配器暴露 `invalidateGeneratingCache()`，在 `EVENT_MONITOR_COMPLETE` / `EVENT_MONITOR_START` 与停止按钮移除观测时立即失效；同时提供 `isGenerating({ bypassCache: true })` 供 `TabManager` DOM 确认、`InlineBookmarkManager` 结束补扫、`AssistantMermaidRenderer` 终态渲染直接读取实时状态。
3. **`AssistantMermaidRenderer` 队列拆分 + 离屏沙箱 + `zoom=1` 懒测量**（`src/core/assistant-mermaid-renderer.ts`、`assets/assistant-mermaid-runner.js`）
   - 将“主题变更触发的历史块重绘”与“Mutation 触发的流式扫描”拆分队列/打标记：`batchGenerating && !isThemeRefresh` 时真正跳过扫描并延后到流式结束信号再执行，完整保留流式期切主题重绘历史图能力。
   - 在 `AssistantMermaidRenderer` 侧对 `queueResponses` 做祖先节点去重（或优先读 `adapter.getAssistantResponseSelector()`），**不动 `gemini-config.ts:339` 导出共用选择器**。
   - 在 `runner.js` 中为 `mermaid.render(renderId, source, sandbox)` 传入固定宽度离屏沙箱（`position: fixed; left: -99999px; visibility: hidden; width: 1200px; contain: layout style; data-ophel-mermaid-sandbox="1"`，**禁用 `contain: strict` 以防 `0×0` 塌缩**），并在 `SharedObserverManager` 与 `LayoutManager.panelAvoidanceHostObserver` 中显式忽略该沙箱节点；复用 `runner.js` 已有的串行让帧队列。
   - `applyPreviewZoom(panel, zoom)` 在初始 `zoom === 1` 时直接靠 CSS `max-width: 100%; height: auto` 呈现，延迟 `getPreviewBaseWidth(svg)`（`svg.getBoundingClientRect()`）到用户点击缩放按钮时再测。
4. **`UserQueryMarkdownRenderer`、`GeminiAdapter.extractUserQueryText`、`InlineBookmarkManager` 与 `ChatGptPerfManager`**
   - `UserQueryMarkdownRenderer`：将渲染移出 `MutationObserver` 微任务至 rAF 分批调度，并按提问文本哈希缓存渲染 HTML，消除 Gemini 乐观节点替换导致的重复解析；收窄 `startGeminiCanvasPanelActions` 监听范围。
   - `GeminiAdapter.extractUserQueryText()`：改用 `TreeWalker` 跳过 `.cdk-visually-hidden` 直接拼接文本，替代每次大纲刷新对全部 `<user-query>` 执行 `cloneNode(true)`。
   - `InlineBookmarkManager`：将 `inline-bookmark-manager.ts:525` 改为固定节流（`if (this.injectDebounceTimer !== null) return`），流式期不再每 token 重置定时器与调 `isGenerating()`，配合生成结束监听补齐终态。
   - `ChatGptPerfManager`：补充 `isThemeTransitionActive()` 守卫并复用 `isGenerating()` TTL 缓存（保留 `html.gh-cgpt-streaming [data-message-author-role] *`，见第 10 节裁决说明）。

### Batch 3：长尾架构优化（超长对话 >20k 节点压平）

1. **`OutlineTab` 滚动同步与 Effect 稳定化**（`src/components/OutlineTab.tsx`、`src/core/outline-manager.ts`）
   - 用 `IntersectionObserver` 或局部可见区间二分测算替代 `updateScrollPositions()` 全量 `getClientRects()`（避免击穿 ChatGPT `content-visibility: auto`）。
   - 移除 `OutlineTab.tsx:1545-1774` Effect 依赖数组中的 `tree.length`，改为 ref 读取，消除流式期每新增标题就拆装整套 Observer/滚动监听。
2. **`MainPanel` & `<App>` 重渲染隔离**（`src/components/MainPanel.tsx`、`src/components/App.tsx`）
   - 将 Footer 锚点按钮拆为独立叶子组件且仅订阅 `anchorPosition !== null` 布尔值；稳定 `App.tsx:3714-3752` 传入 `MainPanel` 的内联回调并加 `React.memo`；将各组件无 selector 的 `useSettingsStore()` 拆为细粒度 selector。
3. **长尾资源与选择器清理**
   - `PromptsTab` 补齐虚拟列表并移除卡片内联 `transition: "all 0.2s"`；
   - 收窄 `ChatGPTAdapter.getObserveTarget()`（`src/adapters/chatgpt.ts:1792-1794`）至实际消息容器，并在流式期暂停 `periodicOutlineRefreshTimer`；
   - 为 `.gh-main-panel` 增加 `contain: layout style`（实施前核查面板子树无未走 Portal 的 `position: fixed` 子元素）；
   - **可选评估 `useDraggable` `transform: translate3d`**：仅当 Batch 1 上线后高分屏拖拽仍观测到明显重绘掉帧时再实施，且必须同步移除 `src/style.css:2471-2475` 的 `.gh-main-panel.dragging { transform: none !important; }` 并核对 `clampToViewport` / `animateToPosition` / `positionRatioRef` 三条路径。

---

## 10. 交叉审核分歧裁决记录

| 议题 | 裁决 | 依据 |
|---|---|---|
| 删 `<html>` 上 ~56 个 `--gh-*` 变量 | **采纳风险并改进** | 违反 `DESIGN.md:509` 会破坏 12 处直连 `document.body` 的 Portal 弹窗（9 文件）及 DOM 浮层；改为 `<html>` 保留宿主页子集 + `[data-ophel-portal]` 统一作用域样式 |
| 拖拽删除 `body.style.userSelect` 的替代方案 | **用 `selectstart` 捕获兜底 + 四路径清理，删掉不存在的 `setPointerCapture`** | `useDraggable.ts` 本身无 `setPointerCapture`；仅靠 `pointerdown` `preventDefault` 跨 Firefox/Shadow DOM 不保险；临时 `selectstart` 捕获 0ms 样式重算，且需覆盖 `pointerup`/`pointercancel`/卸载/`disabled` 四出口 |
| `useDraggable` 改 `transform: translate3d` 的批次 | **移出 Batch 1（保留 rAF 合帧），降为 Batch 3 可选** | 与 `style.css:2473` `transform: none !important` 冲突，牵涉 `clampToViewport`/`animateToPosition`/`positionRatioRef`，且仅省 0.1–0.5ms 布局时间 |
| `LayoutManager.upsertStyle` 停搬 `<style>` | **拆两步：Batch 1 仅在内容不变时跳过搬移** | 内容不变且已在 `<head>` 时早退零风险且直接消灭流式 10× 搬移；不与“改保序+提权”捆绑 |
| `isGenerating()` TTL 缓存与结束沿延迟 | **双向缓存 `true/false` + 显式失效/旁路** | 仅缓存 `true` 仍会延迟结束沿且空闲期 `false` 无缓存；改为双向 200–250ms 缓存 + `EVENT_MONITOR_COMPLETE` 主动 `invalidateGeneratingCache()` + 终态确认入口 `bypassCache: true` |
| 清理 `ChatGptPerfManager` 的 `html.gh-cgpt-streaming ... *` | **不采纳删 `*`** | 每轮流式仅首尾切 2 次且 Blink 按类名隔离 `InvalidationSet`，不污染日常交互；删 `*` 反而易因 ChatGPT 类名变动破坏流式降动效，仅补 `isThemeTransitionActive()` 守卫 |
| Mermaid `script.async = true` / `contain: strict` / 删 `gemini-config.ts:339` | **全部采纳审核方纠偏** | 动态脚本本就异步下载（129ms 为 V8 Parse/Eval）；`contain: strict` 会塌缩测量盒；`gemini-config.ts:339` 与导出共用不可删 |
| 主题切换移除 `html[data-gh-vt] *` 与异步化 Cookie/`StorageEvent` | **采纳防竞态与保留动效约束，补充 Recalc #1 合并方案** | `transition: none` 移入 VT 回调内与 `.dark` 同帧合并即可直接省去 Recalc #1；宿主页 `view-transition-name` 实测精准替换 `*`；异步收尾必须同步延后 `startThemeMonitoring()` 防闪回 |
| 取消空闲预载 `settings.css`（180KB） | **明确忽略，保留预载** | 仅注入 ShadowRoot 且按 `.settings-*` 哈希分桶，对宿主页 0ms 影响、对面板 <0.5ms；取消反而引入首次打开设置 FOUC 与油猴端加载延迟 |

---

## 11. 回归验收指标

每批落地后复用同一套 CDP Trace 脚本与真机长对话探针验证，并按 `.github/workflows/ci.yml` 顺序跑完 `pnpm format:check`、`pnpm lint:check`、`pnpm typecheck`、`pnpm adapters:validate`（涉及站点配置时）及三端构建（`pnpm build` / `pnpm build:firefox` / `pnpm build:userscript`）：

- **长对话拖拽（30 帧）**：`UpdateLayoutTree` 总耗时下降 ≥ 90%，>50ms 帧数 = **0**，平均帧率 ≥ 55 FPS；`edge-snap` 松手动画无整页回流；**明确预期 UX 变更：拖拽及 `edge-snap` 动画期间对话区不实时跟手避让，松手/动画结束时一次性结算到位**；顶栏 Logo 点击与双击模式切换正常；拖入正文无误选，组件卸载或切屏 `disabled` 后无残留 `selectstart` 监听。
- **主题切换（8k–20k 节点）**：`UpdateLayoutTree` 从 3 次全树降至 ≤ 1 次（或 2 次极轻）；圆形 ViewTransition 动效保留且动画期无 >50ms 帧；Batch 2 清单内 9 个文件的代表性 `body` Portal 弹窗在 4 套代表性主题（默认浅/深 + 渐变浅 + 暗色定制）下配色完整一致；ChatGPT / Gemini 无主题闪回与局部穿帮。
- **大纲点击**：零触发 `InlineBookmarkManager.injectBookmarkIcons()`，零触发 `<App>` 重渲染与 `useDraggable` 监听拆装。
- **Gemini 流式生成（60 chunks + 2–3 Mermaid + Markdown 提问）**：`<head>` 中 `#gh-panel-avoidance-styles` 搬移次数 = **0**；表格复制按钮数 = **1/表**；同一 `<user-query>` 仅解析 **1 次**；流式期非主题切换场景 `AssistantMermaidRenderer` 零扫描代码块、初始 `zoom=1` 零回流；生成结束沿无 250ms 额外延迟；主线程 `RunTask` 相对基线增幅压缩至 < 1.5×。
