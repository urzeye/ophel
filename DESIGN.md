---
# 官方 DESIGN.md frontmatter（impeccable document 刷新，2026-11-28）
# 取值 = 默认浅色主题基准（src/styles/theme-variables.css :root 与 google-gradient 预置）；24 套预置主题在运行时覆盖对应 --gh-* 变量
name: Ophel Atlas
description: AI 对话结构化与导航工具——实时大纲、对话文件夹与 Prompt 词库，让对话成为可组织、可复用的工作流
colors:
  primary: "#4285f4"
  primary-text: "#1a73e8"
  secondary: "#34a853"
  danger: "#ef4444"
  danger-bg: "#fef2f2"
  bg: "#ffffff"
  bg-secondary: "#f9fafb"
  bg-tertiary: "#f3f4f6"
  text: "#1f2937"
  text-secondary: "#6b7280"
  text-tertiary: "#8d94a1"
  text-on-primary: "#ffffff"
  border: "#e5e7eb"
  input-bg: "#ffffff"
  input-border: "#d1d5db"
  hover: "#f3f4f6"
  card-bg: "#ffffff"
  overlay: "rgba(0, 0, 0, 0.5)"
typography:
  headline:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.4
  title:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
  body:
    fontFamily: "Inter, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
  button:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "13px"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  container: "16px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.text-on-primary}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    typography: "{typography.button}"
  button-secondary:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    typography: "{typography.button}"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.danger}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    typography: "{typography.button}"
  button-header-icon:
    backgroundColor: "transparent"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.sm}"
    size: "26px"
  button-quick:
    backgroundColor: "transparent"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.pill}"
    size: "38px"
  button-quick-panel:
    backgroundColor: "rgba(66, 133, 244, 0.12)"
    textColor: "{colors.primary}"
    rounded: "{rounded.pill}"
    size: "38px"
  input-text:
    backgroundColor: "{colors.input-bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
    typography: "{typography.body}"
  card-settings:
    backgroundColor: "{colors.card-bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.xl}"
    padding: "20px"
  tab-segmented-active:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    typography: "{typography.button}"
  tab-panel-active:
    textColor: "{colors.primary}"
    rounded: "10px 10px 0 0"
    padding: "8px 10px 9px"
    typography: "{typography.body}"
---

# Design System: Ophel Atlas

Ophel Atlas 项目级设计规范。此文档服务于现有浏览器扩展与油猴脚本界面，不是营销页规范。它综合了 `design-taste-frontend`、`redesign-existing-projects`、`ui-ux-pro-max`、`stitch-design-taste` 四个 skill，并按现有代码、主题系统和双平台约束裁剪。目标是让后续 UI、交互、主题和样式改动在不破坏现有能力的前提下保持一致、克制、可维护。

文档结构遵循官方 DESIGN.md 格式规范：frontmatter 是机器可读 token 层（取值 = 默认浅色主题基准，24 套预置主题在运行时覆盖），正文为 8 个 canonical 章节，项目特有的执行约定与实现硬约束收在文末附录。

## Overview

**Creative North Star: "The Ordered Console（有秩序的操作台）"**

### 设计定位

- 产品类型：高频 AI 工作流工具，不是展示型网站。
- 主要界面：内容面板、设置弹窗、独立 Options 页面、主题选择器，以及挂载于宿主页的确认/审查/导出等 Portal 弹窗。
- 用户心智：用户依赖它快速浏览、定位、整理对话内容，优先级是清晰、稳定、可扫读、可操作。
- 重设计模式：`preserve`。默认保留信息架构、核心布局与现有功能入口，只升级视觉层级、操作反馈和主题表达。现有动效、品牌口号和表情徽标同样在保留范围内（清单见「交互与动效」的保留的动效、「文案与信息表达」的品牌位）；清单外但代码注释写明"保留"的，改动前先问。

### 总体原则

- 优先做工具型产品的秩序感，不做营销页式戏剧化表达。
- 允许轻度不对称和层次变化，但不做实验性布局。
- 保留有目的的过渡、悬停和切换动画；新增动效不做持续炫技，已有的品牌动效按「保留的动效」清单处理。
- 信息密度偏高，但必须靠分组、留白和对齐维持可读性。
- 先解决层级、间距、状态和主题一致性，再考虑装饰性升级。
- 默认做针对性重构，不做整页推倒重来。
- 所有视觉优化都要与 24 套预置主题兼容。

**Key Characteristics:**

- 工具型秩序感：高密度但可扫读，靠分组、留白、对齐维持秩序
- 单一主题源：颜色与状态只通过 `--gh-*` 变量表达，24 套预置主题全部成立
- 有目的的动效：150-300ms，尊重 `prefers-reduced-motion`
- 双平台双浏览器：Shadow DOM 注入链路不可绕开，Chrome / Firefox 都成立

## Colors

主题色板由 24 套预置主题承载，运行时覆盖 frontmatter 中的默认基准值；颜色、边框、阴影、背景、交互态都通过 `--gh-*` 变量表达。

### 色彩角色（以默认浅色基准为例，具体值以 frontmatter 为准）

- **Primary**：主题主强调色（`--gh-primary`）与可读主色文字（`--gh-primary-text`，浅色主色预置会单独加深以保障小字、链接和图标对比度），用于主操作按钮、激活页签、聚焦描边与状态指示。
- **Secondary**：品牌辅助色（`--gh-secondary`），与主色构成品牌渐变（`--gh-brand-gradient`）和选中项轻渐变（`--gh-selected-gradient`），不单独抢占主强调位。
- **Tertiary / Semantic**：危险语义色（`--gh-danger` / `--gh-text-danger` / `--gh-bg-danger`）仅用于删除、清空、重置等不可逆风险提示；大纲定位与同步高亮使用独立的翡翠绿语义组（`--gh-outline-locate-*` / `--gh-outline-sync-*`）。
- **Neutral & Surface 层级**：主次背景（`--gh-bg` / `--gh-bg-secondary` / `--gh-bg-tertiary`）、文字三阶（`--gh-text` / `--gh-text-secondary` / `--gh-text-tertiary`）、边框与输入表面（`--gh-border` / `--gh-input-*`），以及设置页的画布/面派生层（`--gh-canvas` 在下、`--gh-surface` 在上；浅色下卡片白面亮于微灰画布，深色下通过 `color-mix` 维持面比画布亮）。面板头部使用同调微染表面（`--gh-header-bg` / `--gh-header-text`）配合玻璃态控制变量（`--gh-glass-text` / `--gh-glass-bg` / `--gh-glass-bg-hover`）。

### 主题系统：当前事实

- 项目当前内置 `24` 套主题预置：
  - `12` 套浅色主题，定义于 `src/utils/themes/light/index.ts`
  - `12` 套深色主题，定义于 `src/utils/themes/dark/index.ts`
- 主题注入由 `src/core/theme-manager.ts` 负责。
- 扩展端首屏基础样式与对话 Tab 样式通过 `src/contents/ui-entry.tsx` 的 `getStyle()` 同步注入 Shadow DOM（并预注入 `localStorage` 缓存主题防 FOUC）；设置（`settings.css`）、发布说明（`release-notes.css`）等非首屏大块样式通过 `~utils/panel-lazy-styles` 以 Shadow DOM `<link>` 延迟加载，插在 `#gh-theme-vars` 之前。油猴端由 `src/platform/userscript/entry.tsx` 注入合并样式资源并预注入缓存主题。
- 站点原生主题同步（「同步站点页面颜色」）由 `src/styles/native-theme-adapters/`（当前覆盖 ChatGPT、DeepSeek、Gemini、Grok、Kimi、NotebookLM、Qianwen）按站点把宿主页变量绑定到 `--gh-*`，同样由 `ThemeManager` 调度；新增语义变量时检查是否有适配器引用它。

### 主题变量优先级

- 颜色、边框、阴影、背景、交互态优先使用 `--gh-*` 变量。
- 非必要不要直接写死十六进制颜色。
- 如果现有变量不够表达新组件，再新增语义变量。
- 新增语义变量时必须同步：
  - `src/utils/themes/types.ts`
  - `src/styles/theme-variables.css`：给出默认值，能从现有变量派生的就派生；深色派生要在 `html[data-theme="dark"]` 和 `:host([data-theme="dark"])` 两处都写
  - `src/utils/themes/light/index.ts`、`src/utils/themes/dark/index.ts`：只在默认值不成立的预置里覆盖，不要求 24 套都写
  - 使用该变量的组件样式

**The Single Theme Source Rule.** 颜色、边框、阴影、背景、交互态只通过 `--gh-*` 变量表达，由 `ThemeManager` 统一注入；不要把主题兼容建立在多个硬编码 fallback 上，不要在组件内部绕过 `ThemeManager` 再造一套主题源。

### 主题表达规则

- 主题差异必须通过以下维度体现，而不只是主色变化：
  - 背景主次层级
  - 边框与分隔强度
  - 头部或品牌区背景
  - 交互态色彩
  - 阴影或玻璃感
  - 可选纹理与背景动画
- 主题预览必须尽量呈现真实界面语义，不要退化成纯色块集合。

**The One Theme Per Surface Rule.** 每个界面一次只表达一套主题，不允许同一页面突然插入反相深浅块。

### 色彩使用

- 单个界面的强调色以当前主题的 `--gh-primary` 为核心。
- 中性色保持同一温度，不要混搭冷暖灰。
- 纯黑 `#000000` 和纯白 `#ffffff` 只用于必要对比，不作为大面积默认底色。
- 不要只改浅色或只改深色，除非需求明确限定；不要新增无法在 24 套预置上成立的局部样式规则。

## Typography

**Body Font:** Inter（扩展端由 `src/contents/ui-entry.tsx` 的 `getStyle()` 注入可变字体 `assets/fonts/InterVariable.woff2`；`src/style.css`、`src/styles/settings.css` 与 `src/utils/font.ts` 同时以受限 `unicode-range` 声明本机 `local("Inter")`，油猴端不打包字体文件、自动回退本机 Inter 或系统栈）。中文与东亚字符排除在 Inter 的 `unicode-range` 之外，由 `applyOphelPlatformFontClass()` 按平台挂载 `.gh-platform-macos` 等类名，在 macOS 上优先回退 Hiragino Sans SC / PingFang SC / Apple SD Gothic Neo，其他平台回退系统栈。
**Mono Font:** `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` 栈，用于代码、变量模板（`PlaceholderInput`）、备份文件名等数据文本场景。

**Character:** 稳定、紧凑、好扫读的工具型无衬线排版；层级靠字号、字重、间距，不靠颜色。

### 字号与层级

- **Headline**（`600`，`16px`，`1.4`）：弹窗主标题、模态对话框标题（侧边栏品牌标题为 `17px / 600`）。
- **Title**（`600`，`15px`）：设置卡片标题、导览步骤标题、区块分组标题。
- **Button**（`500`，`14px`）：主次按钮与设置页分段项文字；行内小按钮用 `13px`。
- **Body**（`400`，`13px`，`1.5`）：面板列表、设置项描述、对话框正文的默认字号；部分独立输入和基础正文用 `14px`。
- **Label**（`500`，`12px`）：辅助说明、元信息、徽章、副标题与标签。
- 计数、倒计时秒数与同步进度数字使用 `font-variant-numeric: tabular-nums` 防止跳动；长标识符（如备份文件名）使用等宽字并允许断行（`word-break: break-all`）。
- 标题通过字号、字重、间距拉开层级，不靠过多颜色切换。
- 正文和说明文字单行长度控制在易读范围内，避免一整行横跨内容区。
- 面向用户的文案使用句式大小写或自然大小写，不用全大写标签堆叠。
- 不新增装饰性表情符号。保留项：大纲提问行的 💬 徽标、关于页口号两侧的 ✨；用户自选的文件夹图标等 emoji 属于用户内容，不受此限。

**The Quiet Hierarchy Rule.** 标题层级通过字号、字重、间距拉开，不靠颜色切换；不用全大写标签堆叠，不新增装饰性表情符号。

## Layout

### 通用布局

- 优先稳定网格和垂直流布局，不用花哨拼贴。
- 内容区需要明确的主列宽度和节奏，不允许无限制横向拉伸。
- 高密度设置页靠"卡片内分组 + 行级对齐 + 一致留白"建立秩序。
- 同类控件的宽度、按钮对齐和字段起始线要尽量统一。

### 面板 `MainPanel`

- Header、Tabs、Content、Footer 四段结构保持稳定，主容器最小高度 `500px`，圆角 `12px`。
- Header 是品牌区加高频控制区，采用同调微染表面（`--gh-header-bg`），整条支持拖拽（`cursor: grab`），视觉上比内容区更紧凑、更明确。
- Tabs 必须一眼可辨当前激活项（主题色底部 `2px` 指示线 + 加粗文字 + 半透明高亮底），支持拖拽排序，且点击目标足够大。
- Footer 动作按钮属于工具动作，不要做成营销 CTA。
- 吸附、展开、悬浮三种位置状态要共享同一套视觉骨架。

### 快捷按钮组 `QuickButtons` 与悬浮控制岛

- 宽度恒定为 `52px`（外壳圆角 `36px`，双层高饱和毛玻璃 `blur(28px) saturate(190%)`），在展开与折叠态之间保持两端水平宽度一致，消除展开时的横向位移抖动；悬停时内部 `::before` 渲染跟随光标纵坐标的微光反射层（`--qb-spotlight-y`）。
- 内部空间律动：
  - 顶部拖拽手柄：`24px × 4px` 居中圆角条，悬停时展宽至 `28px`，长按充能时展宽至 `32px` 并以主色进度条填充，进入拖拽态后收敛为 `18px` 主题色指示条。
  - 面板主按钮：位于顶端独立入口位，与下方工具按钮组保持清晰间距（底部留白与分割线区分）。
  - 工具功能区与导航区：组内按钮间距统一为 `4px`。
  - 渐隐微光分割线：`24px` 宽度的向两侧渐隐 `linear-gradient` 线，代替生硬实线。
- 液态折叠（`liquid-collapsed`）：失焦感应后平滑收缩为 `52px × 52px`（圆角 `26px`）的单图标品牌水滴，外层容器接管 `12%` 主色浅底与高光边框，内部 Logo 按钮背景变透明，避免双层同心圆。
- 工具箱浮层（`quick-menu-popover`）：朝向屏幕中心展开，`16px` 大圆角毛玻璃微卡片（`blur(24px) saturate(180%)`），打开期间临时抬升控制岛层级至 `z-index: 10000`（高于面板 `9999`、低于对话框），避免被面板遮挡。

### 设置弹窗与 Options

- 侧边栏定宽 `228px`，负责一级导航，与卡片同处 `--gh-surface` 面层；右侧内容区位于 `--gh-canvas` 画布层，负责扫描和操作，侧栏不在视觉上抢主内容。
- 二级标签组（`.settings-tab-group-container`）支持粘性吸顶与 `blur(14px)` 磨砂背景，确保长页面滚动时切换上下文顺手。
- 侧边栏动效和装饰应低干扰：除未读红点等状态提示外，不加持续性脉冲、旋转或喧闹反馈。
- 卡片之间的层级要清晰，低频设置项收进卡片底部的折叠高级区（`.settings-card-advanced`），避免所有设置项和卡片一样重。
- 弹窗和独立页面虽然载体不同，但应共享同一套设计语言。

### 主题选择器

- 主题网格采用响应式自适应列（`repeat(auto-fill, minmax(168px, 1fr))`，`14px` 间距，窄屏 `<= 720px` 收缩至 `144px`），优先强调差异识别，而不是仅强调"能点"。
- 主题卡片必须同时传达：
  - 大背景
  - 头部或品牌色
  - 内容面
  - 按钮或强调态
  - 可选纹理
- 选中态依靠边框、轻度底色、阴影和标识，不要依赖大幅缩放或夸张虚线。

### 响应式断点（代码现状）

- 现有样式表中的视口断点：
  - `480px`：同步进度浮条（`.gh-conversation-sync-notice`）转为双列栅格换行。
  - `520px`：关于页头图、更新日志弹窗、对话同步审查弹窗切换为紧凑布局与全宽按钮。
  - `720px`：主题卡片网格最小列宽从 `168px` 收紧至 `144px`。
  - `760px`：站点绑定表单纵向堆叠；图片导出弹窗切为贴边全屏尺寸。
  - `900px`：自定义样式列表项切单列；图片导出弹窗配置侧栏缩窄至 `296px`。
- 触屏判定 `(hover: none) and (pointer: coarse)`、面板抽屉上限 `767px`、设置窄屏上限 `640px` 统一定义在 `src/constants/ui.ts`，由 JS 挂载 `.is-touch` / `.is-drawer` / `.is-compact` 类，样式只认类名，不在 CSS 里重复写这几个断点。
- 设置弹窗内容区比视口窄，视口断点对弹窗不生效：设置页二级标签放不下时单行横向滚动（两端渐隐并出现 `26px` 箭头按钮，鼠标滚轮可横向滚动，激活项自动滚入可视区），表单列数用 grid 轨道最小宽度控制，不依赖视口断点。
- 能力媒体查询：`@media (hover: hover) and (pointer: fine)` 用于仅限精确指针的 hover 增强；`@media (hover: none)` 与 `@media (pointer: coarse)` 用于触屏交互回退与放大触控热区至 `44px`；`@media (prefers-reduced-motion: reduce)` 用于减弱动效。

### 触屏与窄屏

按设备能力自动切换形态，不新增设置项：设置会在多设备间同步，形态必须跟随当前设备。

- 触屏窄屏（触屏且视口不超过 `767px`）：面板改为侧边抽屉，全高贴默认侧边、带遮罩、不可拖动，不区分悬浮/吸附；由快捷按钮组的面板按钮开合，点遮罩、收起按钮或 Esc 关闭；在面板内跳转（大纲、切换会话、使用提示词、页面滚动）后自动收起。抽屉开合不写回设置，每次加载都从收起开始。
- 宽屏触屏：保留悬浮/吸附。吸附收起时整块面板移出视口，改由贴边把手点按展开，展开后保持到点按面板外或跳转为止；顶栏拖拽走 Pointer Events。
- 设置弹窗与 Options 页（视口不超过 `640px`）：全屏单栏两级导航，导航屏选项、页面屏顶部返回；设置行放不下「说明 + 控件」时控件换行。
- 新增交互不要只靠悬停暴露入口或信息；触屏上的点按目标不小于 `44px`，过窄的可见区域用伪元素扩大热区。

## Elevation & Depth

内容表面在静止态保持平坦，靠边框与留白分层；阴影服务于浮层面板、模态弹窗与状态反馈，且优先跟随主题色调，不用死黑阴影覆盖所有主题。

- 允许非常轻的径向渐变、噪点、纹理和玻璃层。
- 装饰只作为氛围层，不能压过信息和交互。
- 项目已有主题自带 `--gh-bg-image` 或 `--gh-bg-animation` 时，优先复用，不另外叠加无关装饰。

### Shadow Vocabulary（默认浅色主题基准）

- **ambient-sm**（`0 1px 3px rgba(0, 0, 0, 0.1)`）：最轻分层，分段选中项、箭头按钮、徽章与同步浮条（`--gh-shadow-sm`）。
- **panel**（`0 10px 40px rgba(0, 0, 0, 0.15)`）：主面板浮层，悬浮于站点页面之上（`--gh-shadow`）。
- **floating-pill**（`0 14px 36px -2px color-mix(in srgb, var(--gh-text) 10%, transparent), 0 4px 12px -1px color-mix(in srgb, var(--gh-text) 5%, transparent), inset 0 1px 1.5px color-mix(in srgb, #ffffff 45%, transparent), inset 0 -1px 1px color-mix(in srgb, var(--gh-text) 4%, transparent)`）：快捷按钮组双层天光玻璃拟态，深色主题切为冷光倒角与主色内高光。
- **levitation-drag**（`0 24px 52px -4px color-mix(in srgb, var(--gh-primary) 28%, transparent), 0 8px 24px -2px color-mix(in srgb, var(--gh-text) 14%, transparent), inset 0 1px 1.5px color-mix(in srgb, #ffffff 60%, transparent)`，伴随 `scale: 1.035`）：长按拖拽充能（`scale: 1.025`）与浮空飞行态。
- **popover-glass**（`0 12px 32px color-mix(in srgb, var(--gh-text) 10%, transparent), inset 0 1px 1px color-mix(in srgb, #ffffff 30%, transparent)`）：悬浮工具箱多层毛玻璃浮层。
- **overlay-lg**（`0 20px 60px rgba(0, 0, 0, 0.3)`）：模态弹窗、首装导览浮卡与导出对话框（`--gh-shadow-lg`）。
- **button-rest / button-hover**（`0 2px 6px rgba(0, 0, 0, 0.15)` / `0 4px 12px rgba(0, 0, 0, 0.2)`）：浮动按钮静止态与 hover 抬升（`--gh-btn-shadow` / `--gh-btn-shadow-hover`）。
- **brand**（`0 4px 12px rgba(66, 133, 244, 0.3)`）：品牌色元素的染色阴影（`--gh-shadow-brand`）。
- **focus-ring**（`0 0 0 2px rgba(66, 133, 244, 0.1)`）：输入框聚焦外环，跟随 `--gh-input-focus-shadow`。

**The Flat-By-Default Rule.** 表面在静止态保持平坦，靠边框与留白分层；阴影只服务于浮层、弹窗与状态反馈，并优先跟随主题色调而非死黑。

## Shapes

- 全项目保持统一圆角体系（阶梯与现有代码实际用量对齐）：
  - 微型控件（图标按钮、输入框、小徽章）：`4px` 到 `6px`
  - 常规控件（按钮、分段项、菜单）：`8px`
  - 分组与卡片：`10px` 到 `12px`（导览浮卡 `14px`）
  - 大容器（面板、弹窗、毛玻璃浮层）：`12px` 到 `16px`（悬浮控制岛外胶囊 `36px`，液态折叠水滴 `26px`）
  - 胶囊型（`999px`）仅用于分段选择、标签、进度指示点、计数、滑块轨道和悬浮提示条
  - 正圆（`50%`）仅用于快捷按钮、滑块圆点、状态圆点、头像等真正的圆形元素
- 能用留白分组时，少用厚重卡片。
- 卡片存在的理由必须是分层，不是为了把每一块内容都装进盒子里。

## Components

- 通用控件优先复用 `src/components/ui/` 共享控件库（`Button`、`Dialog`、`Input`、`NumberInput`、`PlaceholderInput`、`SafeSvgMarkup`、`SelectDropdown`、`Slider`、`Switch`、`Tooltip`），不要在业务组件里重造同名基础控件。

### 按钮

- 主按钮使用主题强调色（`--gh-primary`）配 `--gh-text-on-primary`。
- 次按钮使用中性表面配细边框，不与主按钮争夺注意力。
- 危险按钮只在删除、清空、重置等危险语义出现：
  - **设置页危险按钮（`.settings-btn-danger`）**：采用透明底 + 45% 危险色描边 + `--gh-text-danger` 文字，避免在单色主题（如 `mono-pro`）中因危险色与主色相近而和主按钮撞色。
  - **模态确认弹窗危险提交按钮（`.gh-dialog-btn-danger`）**：处于高注意力确认上下文中，采用实心 `--gh-danger` 填充配 `--gh-text-on-primary` 明确警示。
- 所有按钮都要有 `hover`、`active`、`focus-visible`、`disabled` 状态；`active` 推荐使用 `translateY(1px)` 或 `scale(0.96)` / `scale(0.92)` 的轻微触感反馈。
- **面板头部图标按钮（`.gh-header-icon-btn`）**：`26px × 26px`（`6px` 圆角），使用 `--gh-glass-text` 图标色，悬停切 `--gh-glass-bg-hover` 与 `--gh-header-text`，按压 `scale(0.96)`。
- **快捷按钮（`.quick-prompt-btn`）**：
  - 规格：外包围尺寸统一为 `38px × 38px` 正圆（`50%`），保证图标居中与触控面积；禁用态降为 `opacity: 0.32`。
  - 触感反馈：`hover` 触发 `scale(1.05)` 伴随 `8%` 文字色微光底；`active` 使用 `scale(0.92)` 提供明确物理回弹感。
  - 面板主按钮（`.panel-btn`）：顶置视觉锚点，采用 `12%` 主色浅底（`color-mix(in srgb, var(--gh-primary) 12%, transparent)`）+ 主色图标与轻染色阴影，悬停升至 `22%` 主色底与 `scale(1.04)`；液态折叠时将背景交给外层容器承接，自身变透明消除双环。
  - 状态指示：已标记锚点等持久状态（`.has-anchor`）通过 `::after` 渲染 `5px` 品牌色圆点，图标同步高亮为主色；未读更新红点（`.gh-quick-btn-unread`）为 `7px` 危险色圆点配 `2px` 背景描边；展开态（`.active`）保持主色浅底常驻高亮。

### 标签页与分段切换

- 面板页签（`.gh-panel-tab-btn`）使用底部 `2px` 主题色指示线、半透明底面与加粗文字标识激活项，支持拖拽排序状态反馈。
- 设置页二级标签组（`.settings-tab-group`）、设置项分段控件（`.settings-segmented`）与侧栏主题切换（`.settings-theme-segmented`）共用同一套「画布凹轨 + 面层凸起选中项」配色：轨道取 `--gh-canvas` 混入 `6%` `--gh-text`，选中项取提亮后的 `--gh-surface` 加 `--gh-shadow-sm`，确保深浅 24 套主题下凹槽与凸块关系一致。
- 非激活项保持可读，不使用过低透明度；切换动效控制在 `150ms` 到 `250ms`。

### 表单

- 标签、说明、输入框和错误信息保持固定顺序。
- 输入框、下拉、文本域和代码编辑器（含 `PlaceholderInput` 等宽模板输入框）的边框、圆角（`6px`）和聚焦环语言要统一。
- 不用漂浮标签，不做多余动画。

### 卡片、折叠区与列表

- 设置卡片（`.settings-card`）使用 `--gh-surface` 底色、`1px` 细边框、`12px` 圆角与 `20px` 内边距；标题、描述、操作区之间保持清晰间距节奏。
- **高级选项折叠区（`.settings-card-advanced`）**：低频设置项收进卡片底部的原生 `<details>` 折叠区；展开时整组（标题行 + 设置行）共享 `5%` 主题主色浅底与顶部细分隔线，左侧 `16px` 圆形指示片内的 chevron 旋转 `90°`，全局搜索定位到折叠项时自动展开祖先 `<details>`。
- 操作列表优先使用规则对齐，不要用大量内联样式临时拼装；列表项中的主信息、元信息和操作按钮要有固定层次。

### 对话框与特征交互模式

- **Portal 弹窗骨架（`DialogOverlay` / `.gh-dialog-frame`）**：Portal 渲染至 `document.body`，内置初始聚焦、最顶层 Tab 焦点循环、穿透 Shadow DOM 的关闭焦点恢复以及可编辑区键盘守卫；同时修正宿主站点全局 `appearance: none` 对原生 checkbox 的影响。复杂功能弹窗（批量队列、Chain 编辑器、对话同步审查 `ConversationSyncReview`、图片分享导出 `ImageExportDialog`）共用「固定头部 / 可滚动主体 / 固定页脚」三段式骨架，窄屏自动折行并放大触控热区至 `44px`。
- **非阻塞状态提示与可撤销倒计时条**：
  - 同步进度悬浮条（`.gh-conversation-sync-notice`）：顶部居中 `12px` 圆角中性卡片，携带逆时针旋转图标、`tabular-nums` 计数与紧凑操作按钮，不阻断页面阅读。
  - 同步差异提示与本地清理撤销条（`.gh-sync-review-notice` / `.gh-cleanup-undo-notice`）：嵌入面板工具栏下方的单行紧凑提示；清理后在撤销按钮前置 `24px` 主题色缩减倒计时环与等宽秒数，悬停、聚焦或页面隐藏时暂停计时。
- **首装导览聚光灯（`PanelOnboardingTour` / `.gh-tour-overlay`）**：挂载于应用根级（`z-index: 99999`），通过聚光灯超大阴影自然挖空目标区域，配 `320px` 浮卡（`14px` 圆角）、胶囊形进度点与末步主按钮的一次性发现流光；遵循 `prefers-reduced-motion`。

### 图标

- 复用 `src/components/icons/` 内现有图标体系；外部或自定义 SVG 渲染统一通过 `SafeSvgMarkup`。
- 同一块区域尽量保持统一笔触和视觉重量。
- 不使用 emoji 代替功能图标。

### 可访问性

- `icon-only` 按钮必须有可访问名称，点击区域不应小于 `32px × 32px`（触屏及窄屏下不小于 `44px × 44px`）。
- 焦点态不能只靠颜色变化，必须有清晰可见的轮廓、底色或阴影反馈。
- 次级文字可以弱化，但不能弱化到在深浅主题下都难以辨认。
- 面板、弹窗和设置页的键盘焦点流保持自然，不制造隐藏焦点或键盘陷阱。

### 交互与动效

- 动效只服务于以下场景：进入与退出、悬停反馈、点击反馈、展开与折叠、主题切换、状态确认，以及下方的保留动效。
- 默认时长：
  - 微交互：`150ms` 到 `200ms`
  - 面切换：`200ms` 到 `300ms`
  - 主题切换：沿用 `ThemeManager` 的过渡策略
- 默认缓动：微交互用柔和 `ease`；位移动作用 `cubic-bezier(0.2, 0.8, 0.2, 1)`；减速入场动作使用指数减速曲线 `cubic-bezier(0.16, 1, 0.3, 1)`。
- 新增动效不加无目的的常驻循环；常驻动画只用于状态提示（加载、未读、更新、运行中、导览目标锁定）和下方的保留动效。
- 禁止每个图标都在 hover 时剧烈旋转或跳跃。
- 禁止用动画掩盖布局和层级问题。
- 必须尊重 `prefers-reduced-motion`，保留动效也不例外。
- **快捷悬浮岛动力学微交互**：
  - 逐级瀑布落入（`quick-btn-drop-in`）：展开时每个按钮以 `18ms` 递增延迟按序坠入，配合指数减速曲线，消除机械式僵硬感。
  - 滚动冲势反馈：点击置顶/置底触发单次箭头冲刺并弹性回位（`quick-scroll-shoot-up` / `quick-scroll-shoot-down`），视觉化表达滚动势能。
  - 主题切换倾角微动（`quick-theme-tilt`）：伴随模式变换触发一次小角度倾摆，表达光影翻转触感。
  - 专注模式呼吸辉光（`zen-pulse`）：触发单次柔和呼吸发光，传达环境沉浸感。
  - 拖拽长按充能反馈：按住手柄时长按充能浮起（`scale: 1.025`，手柄展宽至 `32px`），拖拽中升至 `scale: 1.035` 伴随扩散柔光阴影（`levitation-drag`）。

**保留的动效**：产品刻意保留的品牌与反馈动效，视觉清理时不要删除或弱化，除非用户明确要求。

- 主题切换的圆形扩散过渡（View Transitions，`ThemeManager`）。
- 工具箱按钮展开时持续旋转（`tools-spin`）：必须具备最高选择器优先级并附带 `!important`，入场动画（`quick-btn-drop-in`）必须使用 `:not(.active)` 隔离，确保展开旋转不被任何伪类或状态动画重置。
- Logo 悬停旋转：关于页大 logo、欢迎弹窗 logo；底栏锚点图标悬停旋转。
- 导出按钮：首次发现时的流光（用过导出后停用），悬停时下载箭头弹跳。
- 「更多」图标的三点轮流跳动。
- 状态提示：面板 logo、设置导航和更新日志的未读红点脉冲，更新提示图标脉冲，队列生成中状态点脉冲。
- 主题背景动画（`--gh-bg-animation`，如 Retro Terminal 扫描线、雾气漂移）。
- 大纲定位高亮的外圈呼吸、锚点按钮点按回弹（`gh-anchor-tap`）、Popup 主按钮悬停流光。

### 状态设计

所有交互组件至少考虑以下状态：默认态、Hover、Active、Focus-visible、Disabled。

所有内容模块至少考虑以下状态：Loading、Empty、Error、Success 或 Applied。

要求：

- 不用 `alert()` 作为错误交互。
- Loading 优先使用骨架或局部占位，不用笼统转圈。
- Empty 状态要说明当前为空以及下一步能做什么。

### 文案与信息表达

- 文案直接、简短、面向操作结果。
- 功能标题、设置项、按钮和说明文字不用营销腔、口号式标题和 AI 套话。
- 品牌口号只放在品牌位：欢迎弹窗标题（`welcomeSlogan`）和关于页口号徽章（`aboutPageDesc`，两侧带 ✨）这两处保留，README、商店介绍等对外页面也可以用。
- 不堆叠小标签、编号标签或全大写眉题。
- 用户已经知道在滚动，不需要"向下滚动查看"类提示。
- 设置说明优先解释影响和结果，不解释内部实现。

## Do's and Don'ts

### Do:

- **Do** 颜色、边框、阴影、交互态优先使用 `--gh-*` 变量，并提供合理 fallback。
- **Do** 通用控件复用 `src/components/ui/`，图标复用 `src/components/icons/`。
- **Do** 为所有按钮补齐 `hover`、`active`、`focus-visible`、`disabled` 状态，`icon-only` 按钮提供可访问名称。
- **Do** 首屏必需的面板样式（含可作为首个标签的对话 Tab）通过 `getStyle()` + `data-text:` 注入；设置、发布说明等非首屏大块样式通过 `url:` + `registerPanelLazyStyles()` 注入 Shadow DOM，避免进入入口 JS bundle。
- **Do** 深浅两套主题都验证后再交付；Shadow DOM 内深浅选择器统一用 `:host([data-theme="dark"])`。
- **Do** 主题预览同时呈现大背景、头部品牌色、内容面、按钮强调态与可选纹理。

### Don't:

- **Don't** 引入第二套平行主题系统。
- **Don't** 在设置页和面板里混用两种明显不同的设计语言。
- **Don't** 用 emoji 作为正式 UI 的主要信息承载。
- **Don't** 靠 dashed 边框、夸张缩放、常驻 pulse 来制造"设计感"（状态提示和「保留的动效」除外）。
- **Don't** 只优化单个主题后假定其他 23 套也成立。
- **Don't** 在没有检查 Shadow DOM 注入链路的情况下新增样式文件。
- **Don't** 在主题相关组件中写死浅色假设。

## 附录 A：使用方式与代理执行约定

### 使用方式

- 触及 UI、交互、主题、排版、动效时，先读 Overview、Colors、附录 B（实现约束）、Do's and Don'ts、附录 C（交付检查清单）。
- 如果任务只涉及某个局部界面，也仍然要遵守全局主题规则、状态规则和 Do's and Don'ts。
- 纯逻辑、适配器、数据、文案翻译等不涉及界面渲染的改动不需要通读本文档，只需遵守 Do's and Don'ts 中与之相关的条目。
- 若本文档与用户当前明确要求冲突，以用户要求为准；若与实现现状冲突，以不破坏 24 套主题兼容和双平台构建为先。

### 代理执行约定

- `design read` 的行为协议定义在 `AGENTS.md` 的"工作方式"一节，本文档不重复定义。
- 如果任务涉及主题系统、Shadow DOM、样式注入或平台差异，再同时检查：
  - `src/core/theme-manager.ts`
  - `src/contents/ui-entry.tsx`
  - `src/styles/theme-variables.css`
  - `docs/developer/css-architecture.md`
- 交付 UI 任务时，至少说明：
  - 本次主要遵循了哪些 DESIGN 章节
  - 验证了哪些状态、主题兼容或样式注入路径
  - 是否保留了现有信息架构和双平台行为

## 附录 B：实现约束

### 样式来源

- 面板及弹窗样式优先落在 `src/style.css`、`src/styles/*.css`。
- Options 页面样式优先落在 `src/styles/settings.css` 和 `src/tabs/options.css`。
- Portal 到宿主页的独立复杂弹窗样式（如 `src/styles/conversation-sync-review-inline.ts`、`src/styles/image-export-inline.ts`）以共享内联样式模块方式供扩展和油猴双端按需注入 `document.head`。
- 新增面板样式文件必须纳入 Shadow DOM 注入链路：首屏必需样式走 `getStyle()`，非首屏大块样式走 `registerPanelLazyStyles()`。
- 需要作用于主文档或第三方 Shadow DOM 的样式，继续按 `docs/developer/css-architecture.md` 的机制处理。

### 组件实现

- 优先提炼可复用 CSS 类，不要在 JSX 中堆大量内联样式。
- 只有运行时几何、过渡起点或单次动态值适合内联样式。
- 组件结构先语义化，再谈装饰。
- 新视觉规则优先通过现有变量体系表达。
- `Tooltip` 会给子元素包一层 `inline-flex` 触发层：直接子选择器（`>`）会失效；包住单行省略文字时触发层会按全文撑宽，要用 `triggerStyle` 让它可收缩（如 `minWidth: 0`，或改成块级）；包住绝对定位元素时把定位挪到触发层。改 `display` 只能用 `triggerStyle`，写在 `triggerClassName` 里会被内联的 `inline-flex` 覆盖。

### 主题兼容实现

- 预览、卡片、按钮等若使用主题背景，优先支持纯色与渐变两种情况。
- 若组件读取主题变量，应兼容 `--gh-bg-image`、`--gh-header-bg`、`--gh-selected-gradient` 这类复合值。
- 自定义样式能力不能被新规范削弱。
- portal 到宿主页 body 的弹窗（`DialogOverlay` 等）不在 Shadow DOM 里，拿不到 `theme-variables.css` 的默认值，必须通过 `createOphelPortal`（`src/utils/portal.ts`，ESLint 强制约束）挂载以自动写入 `data-ophel-portal="true"`，从而命中 `ThemeManager` 的 `#gh-portal-theme-vars` 变量作用域；直接挂到宿主页的非 React 浮层应调用 `markOphelPortalElement`；读派生变量时仍需写完整回退链，如 `var(--gh-primary-text, var(--gh-primary, #4285f4))`。

### Shadow DOM 与样式注入

- 面板运行在 Plasmo Shadow DOM 中；普通 CSS import 不会自动作用于面板。
- 面板样式必须注入 Shadow DOM：首屏必需 CSS 由 `getStyle()` 同步注入，非首屏 CSS 通过 `panel-lazy-styles` 的 `<link>` 延迟注入，并保持在 `#gh-theme-vars` 之前。
- 动态主题变量由 `ThemeManager` 注入到 Shadow Root 末尾，避免被静态变量覆盖。
- `::view-transition-*` 等文档根伪元素样式必须注入主文档 `document.head`，不能放在 Shadow DOM CSS 里。
- Gemini Enterprise 等第三方 Shadow DOM 场景，样式要注入目标 shadowRoot，而不是只注入页面或插件 Shadow DOM。
- CSS 类名延续 `gh-` 前缀，颜色优先使用 `--gh-*` 变量并提供合理 fallback。

### 浏览器兼容

- 样式必须同时兼容 Chrome 与 Firefox，新增 CSS 前先确认特性在两端的支持情况（参考 MDN）。
- 禁止使用 Firefox 未实现的选择器/特性，典型如 `:host-context()`：Firefox 不支持，且选择器列表中含任何一个无效选择器会导致整条规则被丢弃，连累同规则内其他有效选择器。
- Shadow DOM 内的深浅主题选择器统一使用 `:host([data-theme="dark"])`（`ThemeManager` 会向 host 写入 `data-theme`），不要用 `:host-context()` 或 `body[data-gh-mode]` 这类 Shadow 内不可达/不兼容的写法。
- 浏览器表现不一致的选择器不要与通用选择器合并在同一条规则里，应拆成独立规则分别声明。

## 附录 C：交付检查清单

进行 UI、交互、主题相关改动时，默认按以下顺序执行：

1. 按 `AGENTS.md` 的协议给出本次 `design read`，并确认改动属于哪个界面：面板、设置弹窗、独立 Options 页面，还是主题系统/主题预览。
2. 检查对应源码和样式入口：
   - `src/components/`
   - `src/tabs/options/`
   - `src/style.css`
   - `src/styles/settings.css`
   - `src/utils/themes/`
   - `src/core/theme-manager.ts`
3. 先复用现有 `--gh-*` 变量和组件结构，不够再扩展。
4. 至少静态检查以下内容：
   - 浅色和深色都能成立
   - 自定义样式不会失效
   - Shadow DOM 注入路径没有被绕开
   - Hover、focus、disabled 等状态完整
   - 键盘焦点和文字对比没有明显退化
5. 交付前对照完成标准自查并说明结果：
   - 不改变信息架构和核心行为，除非需求明确要求
   - 不破坏扩展和油猴双平台
   - 不破坏 24 套预置主题与自定义样式
   - 不新增明显的视觉噪音、主题硬编码或分叉逻辑
   - 代码落点清晰，可继续维护
