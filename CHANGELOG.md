# Changelog

All notable changes to this project will be documented in this file.

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
versioning follows [Semantic Versioning](https://semver.org/).

> 中文版本: [CHANGELOG.zh-CN.md](./CHANGELOG.zh-CN.md)

## [Unreleased]

### 🐛 Bug Fixes

- **Sending messages on ChatGPT new chat** — Fixed an issue on ChatGPT's new chat page where Ctrl + Enter did not send the first message in Ctrl + Enter mode and one-click prompt sending could stall or fail. (#1162, #1163)

---

## [1.3.15][1.3.15] - 2026-12-29

### 🐛 Bug Fixes

- **Repeated initial conversation sync** — Fixed an issue where large accounts restarted initial conversation sync from scratch on every reload after hitting the sync limit or clicking "Stop sync". (#1159, #1160)
- **Hidden quick buttons intercepting input** — Fixed an issue where hidden quick buttons could still show tooltips, block page clicks, or be dragged while the panel was open with "Hide quick buttons when panel is open" enabled. (#1151, #1161)

---

## [1.3.14][1.3.14] - 2026-12-25

### 🚀 New Features

- **Vietnamese interface support** — Added Vietnamese across the browser extension and userscript, with automatic browser language matching and manual selection in the language menu. (#1152, #1155, @vuducmynh)

### 🐛 Bug Fixes

- **Truncated replies in Gemini new UI** — Fixed an issue where enabling Markdown Bold Fix on Gemini's new interface could leave paragraphs incomplete during streaming. (#1150, #1153)
- **Violentmonkey userscript compatibility** — Fixed an issue in Violentmonkey where the panel and welcome modal disappeared right after opening a page, alongside WebDAV automatic backup and remote site config errors. (#1157, #1158)

---

## [1.3.13][1.3.13] - 2026-12-22

### 🐛 Bug Fixes

- **Tab status and notifications when switching chats** — Fixed an issue where switching to another conversation mid-reply left the tab stuck on the completed icon or missed background completion notifications. (#1145)
- **Newline on Enter in Gemini new UI** — Fixed an issue where pressing Enter to insert a newline cleared the input box in Ctrl + Enter send mode on Gemini's new interface. (#1146, #1147)

---

## [1.3.12][1.3.12] - 2026-12-17

### ✨ Improvements

- **Disable redundant Mermaid rendering on Gemini and AI Studio** — Both sites now render Mermaid diagrams natively, so Ophel no longer runs its fallback renderer there to avoid conflicting with native charts. (#1141)

### 🐛 Bug Fixes

- **Gemini new UI compatibility** — Adapted to Gemini's new interface to restore outlines, top and bottom scrolling, inline bookmarks, prompt insertion and clearing, Page Width, Clean Mode, host theme sync, and conversation export. (#1140, #1141)
- **Gemini new UI sidebar sync and completion status** — Fixed sidebar conversation sync stalling as incomplete and tab titles staying stuck on the generating indicator after replies finish on Gemini's new interface. (#1141)
- **Batch Add to Queue preview numbering** — Fixed an issue where the Preview list in Batch Add to Queue did not display item numbers on Claude, ChatGPT, and similar sites. (#1121, #1142)

---

## [1.3.11][1.3.11] - 2026-12-16

### ✨ Improvements

- **Long-conversation and streaming performance** — Reduced redundant layout and update work during panel dragging, theme switching, streaming replies, and long-list scrolling, easing frame drops and lag in long ChatGPT and Gemini chats. (#1138)

### 🐛 Bug Fixes

- **ChatGPT Zen Mode and disclaimer hiding** — Fixed an issue where Zen Mode failed to collapse the sidebar and Clean Mode no longer hid the bottom disclaimer after ChatGPT's interface update. (#1136)
- **Grok theme, width, and outline** — Fixed an issue where theme switching, Page Width, Smart Avoidance composer alignment, sidebar theme background, and reply export stopped working after Grok's rewrite, and removed the stray "You" label on user questions in the outline. (#1136)
- **DeepSeek send and generation detection** — Fixed an issue where send button availability and in-progress stop detection stopped matching after DeepSeek's button update. (#1136)
- **Gemini thinking blocks** — Fixed an issue where Gemini's updated thinking blocks did not follow Page Width and were not excluded from outlines and conversation export. (#1136)
- **AI Studio Run button and thinking steps** — Fixed an issue where the Run button could not be matched when submitting and updated thinking steps affected word counts and exported replies. (#1136)
- **Z.ai layout and Clean Mode** — Fixed an issue where new-chat Smart Avoidance, home input width, User Query Width, and Clean Mode footer hiding stopped working after Z.ai's update. (#1136)
- **Qwen Studio model lock and sidebar scrolling** — Fixed an issue where current model detection, automatic model locking, and sidebar auto-scrolling stopped working after Qwen Studio's model selector update. (#1136)
- **Yuanbao model switcher and stop detection** — Fixed an issue where the model selector trigger and in-progress stop detection stopped working after Yuanbao's interface update. (#1136)
- **Doubao sidebar conversation titles** — Fixed an issue where conversation titles could no longer be extracted reliably after Doubao updated its sidebar list markup. (#1136)
- **ChatGLM new chat entry and avoidance** — Fixed an issue where opening a new chat jumped to an outdated page that triggered verification, and updated Smart Avoidance for the new home page. (#1136)
- **Qianwen stop button detection** — Fixed an issue where the in-progress stop button and generation status could no longer be detected after Qianwen's interface update. (#1136)
- **Claude Page Width and Zen Mode** — Fixed an issue where Page Width adjustment, Zen Mode sidebar collapse, and reply recognition stopped working after Claude's interface update. (#1136)
- **Kimi Sidebar Conversations and Input Width** — Fixed an issue where sidebar conversation titles and composer width adjustment stopped working after Kimi's interface update. (#1136)
- **Muse side chat panel** — Fixed an issue where the Muse SitePack only activated on the main chat and did not show the panel in side chats. (#1137, #1139)

---

## [1.3.10][1.3.10] - 2026-12-13

### 🚀 New Features

- **Google AI Mode SitePack** — Added a SitePack for Google Search AI Mode with outlines, top and bottom scrolling, clean conversation export, prompt insertion, and path-scoped custom domain bindings. (#1117)

### ✨ Improvements

- **Prompt Queue removal undo** — Removing a queued prompt or clearing the queue now shows a 5-second countdown undo bar to restore removed prompts in their original order. (#1123)

### 🐛 Bug Fixes

- **ChatGPT New Chat lingering draft** — Fixed an issue where sending a message from a new ChatGPT chat via the send shortcut or prompt actions left the previous prompt in the input box on the next new chat. (#1040, #1118)
- **ChatGPT conversation export** — Fixed missing earlier messages and incomplete replies when exporting long ChatGPT conversations. (#1125, #1127, @fgyuuang)
- **ChatGPT long-conversation outline and navigation** — Fixed missing outline entries, jump drift or bounce-back, and highlight mismatches in long ChatGPT conversations so jumping stays locked on the target as replies load. (#1063, #1131)
- **Prompt queue sending and failure recovery** — Fixed an issue where queued prompts on Gemini and other sites could send out of order, misclick overlay or stop buttons, or stall midway, and failed items now stay visible with retry support. (#1121, #1122, #1124)

---

## [1.3.9][1.3.9] - 2026-12-10

### 🚀 New Features

- **Mi Browser extension support** — Ophel now runs on Mi Browser for phones and tablets with responsive popup layouts, touch-friendly controls, and tab-based permission authorization. (#1108)
- **ChatGPT Dots support** — Added outline extraction, scroll navigation, inline bookmarks, Page Width, Smart Avoidance, Zen Mode, host theme sync, and conversation export for ChatGPT Dots chat pages. (#1113)

### ✨ Improvements

- **HTML export layout and outline navigation** — Redesigned exported HTML light and dark themes and reading layout, adding a right-side outline, reading width modes, one-click expand or collapse for thinking blocks, and copy buttons for tables and formulas. (#1114)
- **Search, scroll performance, and touch prompt actions** — Reduced repeated work during long-chat scrolling, conversation search, and Global Search; added a Global Search clear button, quick copy/edit in prompt preview, and touch-friendly prompt card actions. (#1115)

### 🐛 Bug Fixes

- **Grok bookmark and copy button overlap** — Fixed an issue where the inline bookmark icon overlapped the native copy button next to user messages on Grok. (#1106, #1107)
- **Claude interface update** — Restored Page Width, User Query Width, Smart Avoidance, Zen Mode, host theme sync, and sidebar conversation titles after Claude's interface update. (#1112)
- **Dialogs, menus, and IME input fixes** — Fixed unresponsive tag checkboxes, the quick toolbox reopening on a second click, IME composition keys closing dialogs, empty export ranges clearing selections, and inverted prompt import button emphasis. (#1115)
- **Theme contrast and localization fixes** — Fixed unreadable white button text on light-primary themes, inverted About version badges, mislabeled optional permission buttons, and hardcoded or mistranslated strings across locales. (#1115)
- **Qianwen theme switching** — Fixed an issue where switching themes on Qianwen bounced back to the previous theme, turned the sidebar white-on-white, or failed to sync system and code block themes. (#1116)

---

## [1.3.8][1.3.8] - 2026-12-02

### ✨ Improvements

- **Chat and panel performance** — Reduced repeated page and outline updates during AI replies and stopped background work while the panel is collapsed or Global Search is closed, easing lag in long chats and diagram-heavy pages. (#1094)
- **Theme switching smoothness** — Shortened theme transitions and paused competing page updates during switching, while applying cross-mode preset changes in one step without stutter or double flashes. (#1095)
- **Advanced Features Access and Site Pack authorization** — Added a "Strongly Recommended" badge and clearer description to Advanced Features Access, with one-click setup in Site Packs and per-site prompts to avoid repeated site grants and update auto-disabling. (#1096)
- **Tooltip interactions and positioning** — Tooltips now hide when scrolling lists or opening menus, show only one at a time without lingering on touch taps, open away from neighboring controls, and fix dark popup contrast plus misplaced or redundant hints. (#885, #1097)
- **ChatGPT outline performance in long chats** — With "Show Word Count" on, refreshing the outline during streaming replies no longer recounts the whole conversation, easing lag in long chats. (#1103)

### 🐛 Bug Fixes

- **Console warning on some sites** — Fixed an "unload is not allowed" permissions policy warning logged on sites that restrict unload handlers. (#1100)
- **ChatGPT theme switching** — Fixed an issue where switching themes on ChatGPT left reply text unreadable, failed to persist across reloads, or went out of sync with the page. (#1104)

---

## [1.3.7][1.3.7] - 2026-11-28

### 🚀 New Features

- **Image export** — Share conversations as PNG/JPG images with automatic themes, custom watermarks, adjustable content and appearance, preview zoom, and saved export preferences. (#1073, #1078, #1084)
- **Muse SitePack** — Adds outlines, basic export, prompt insertion, width controls, and Zen Mode to Muse main and side chats, and fixes return anchors when scrolling in reverse. (#1083)

### ✨ Improvements

- **Markdown export and outline heading hierarchy** — Exported and copied Markdown chats and outlines now use top-level headings for turns, place metadata in a quote block, and shift message headings down when needed so outlines stay nested. (#1085, #1087)

### 🐛 Bug Fixes

- **Kimi table copying and Markdown export** — Fixed duplicate table copy buttons, incomplete copied tables, and broken tables and paragraph breaks in exported conversations. (#1079, #1080)
- **Kimi interface update** — Restored outline jumps, scroll to top/bottom, reading position restore, page width controls, and full Markdown export with thoughts for tool-call answers after Kimi's interface update. (#1089, #1090, #1091)

---

## [1.3.6][1.3.6] - 2026-11-26

### 🚀 New Features

- **WebDAV automatic backups** — Schedule backups without reading history, keep the latest seven automatic backups per device, and restore manually. (#246, #1062)

### ✨ Improvements

- **Conversation sync and cleanup** — Missing chats remain local for review, selective cleanup, and timed undo, while initial sync shows stoppable progress once chats are found. (#1064, #1067, #1068, #1070)
- **Conversation navigation** — Built-in sites now switch chats within the page, ChatGPT project and GPT chats retain their original links, and starting a new chat no longer reloads a slowly rendering page. (#1066, #1075)

### 🐛 Bug Fixes

- **Account and workspace chat isolation** — Chats stay separate across accounts and workspaces, and switching ChatGPT workspaces no longer mixes previously synced personal chats into team history. (#1069, #1071, #1075)
- **Claude interface update** — Restored full conversation sync, outline jumps, message sending, thought export, and panel avoidance after Claude's interface update. (#1071)
- **Grok interface redesign** — Fixed the current conversation title missing, Zen Mode failing to hide the sidebar, and the new-chat shortcut reloading the page after Grok's interface update. (#1065)
- **ChatGLM interface update** — Restored the outline, Smart Avoidance, Clean Mode, and Page Width controls after chatglm.cn's interface redesign. (#1074, #1076)

---

## [1.3.5][1.3.5] - 2026-11-19

### 🚀 New Features

- **WorkBuddy support** — Added support for WorkBuddy (workbuddy.cn / workbuddy.ai), with outlines, export, prompt insertion, panel avoidance, and host theme sync. (#1050, #1051)
- **First-run tour** — After accepting the disclaimer, new users go straight into a guided tour starting with Outline, followed by Conversations, Prompts, and Settings. (#1057)

### ✨ Improvements

- **Settings layout and icons** — Site Packs now uses the same content width as other settings pages, with updated navigation and page title icons. (#1052)
- **Layered settings** — Low-frequency options in cards like Export and Notifications now sit under an "Advanced options" toggle at the bottom of each card, keeping everyday options in focus. (#1055, #1058)

### 🐛 Bug Fixes

- **ChatGPT theme switching** — Fixed an issue where switching between light and dark mode in Ophel did not change ChatGPT's page colors after its interface update. (#1060)

---

## [1.3.4][1.3.4] - 2026-11-16

### 🚀 New Features

- **Dola support** — Added support for Dola (dola.com), Doubao's international version, with the same outlines, export, and panel features as Doubao. (#1046)

### 🐛 Bug Fixes

- **ChatGPT table distortion** — Fixed an issue where tables in ChatGPT answers were stretched and misaligned after opening the panel or changing the site width; tables now stay as wide as the content. (#1037, #1042)
- **Clean Mode hiding chat input** — Fixed Clean Mode hiding the input box on Qianwen's new chat page; disclaimer hiding on Qianwen and DeepSeek now matches content instead of element position, and Qianwen's "AI-generated content" notice is hidden again. (#1041, #1043, #1045)
- **Multi-domain site data isolation** — Kimi, Doubao/Dola, and Z.ai now separate local data by domain while sharing settings; existing local data is not migrated, so resync conversations to rebuild the list. (#1047)
- **Site adaptation updates not applying** — Fixed an issue where pushed site adaptation updates were silently rejected by over-strict validation and never took effect; updates now apply as expected. (#1048)

---

## [1.3.3][1.3.3] - 2026-11-11

### 🚀 New Features

- **Experimental Safari support** — Added desktop Safari experimental adaptation, retaining core functions. It does not currently support system notifications, automatic top tabs after AI generation, and Gemini watermark removal. (#1030)

### ✨ Improvements

- **Send shortcut** — Shortcuts now shows the current send-message key with a link to its setting, which also explains how sending and line breaks work. (#1032)
- **Panel and outline UI refinement** — Refined panel header chrome, outline toolbar interactions, and empty-state presentation for a cleaner look. (#1038)

### 🐛 Bug Fixes

- **Hover preview triggering smart avoidance** — Fixed an issue where using outline jump in the hover preview panel activated smart avoidance and made the page jitter when the preview closed. (#1036)

---

## [1.3.2][1.3.2] - 2026-11-09

### 🚀 New Features

- **Gemini Notebook Adaptation** — Added Gemini Notebook (formerly NotebookLM) support with outline navigation, theme switching, panel avoidance, prompt insertion, and per-column export. (#546, #1025)

### ✨ Improvements

- **Theme switching animation** — Switching from dark to light mode now shrinks the dark view into the clicked spot, while switching from light to dark still expands outward. (#1024)
- **Sites without chat management** — The Chats tab is now hidden on unsupported sites, while the global switch remains available and is marked as unsupported on the current site. (#1026)
- **Gemini Deep Research document navigation** — Scroll to Top, Scroll to Bottom and anchors now target the active document instead of the chat. (#1027)

---

## [1.3.1][1.3.1] - 2026-11-05

### 🚀 New Features

- **Customizable quick access in the popup** — Drag to reorder sites in the popup or in Adapter Center's built-in site list; disabled sites no longer appear, and quick access now shows on every site. (#1019)

### 🐛 Bug Fixes

- **ChatGPT settings page squeezed** — Fixed an issue where enabling Page Width or Smart Avoidance also squeezed ChatGPT's own settings page; only chat pages are adjusted now. (#1020)
- **Tab title issues** — Fixed the original title not returning after turning off Auto Rename Tab or Hide Tab Title, Hide Tab Title alone not taking effect, and multiple ✅ icons appearing in the title after disabling and re-enabling Ophel on some pages. (#1020)
- **Perplexity page update adaptation** — Fixed Perplexity's page update breaking the outline and export (missing questions and replies) and preventing prompts from being inserted into the input box. (#1021)
- **Multi-line prompt insertion issues** — Fixed multi-line prompts losing line breaks or getting scrambled on Perplexity and Kimi, Perplexity wrongly reporting "Insert failed", and the clear button not fully clearing the input box. (#1022)
- **LongCat AI logged-out page update adaptation** — Fixed the outline and page width settings not working on LongCat AI's redesigned logged-out pages; both logged-in and logged-out pages now work normally. (#1023)

---

## [1.3.0][1.3.0] - 2026-11-01

### 🚀 New Features

- **Hide Ophel on specific pages** — Site Settings can now hide the panel and quick buttons on pages that match a path rule, so you no longer have to disable a whole site for a few pages. (#995, #998)
- **Turn off Global Search** — Features settings has a new "Enable Global Search" switch; when it's off, Ctrl/⌘+K goes back to the website's own feature. Also fixed outline results in the search popup running their title into the text after it. (#1005)
- **Export other chats from the list** — Export in a chat's menu now works for chats you haven't opened; on some sites Ophel opens the chat for you first. (#1007)
- **Qwen Studio conversation management and full export** — Qwen Studio conversations now sync into Conversation Manager, and export or outline generation can use the full conversation history. (#1011, #1016)

### ✨ Improvements

- **Settings reorganized** — Once you pick a site in Site Settings, all of its settings are on one page; the settings menu goes from 10 entries to 8, with repeated descriptions removed and plainer wording. (#987, #988, #989, #996, #999, #1006)
- **Panel look and theme contrast** — The panel, settings and dialogs are restyled: low-contrast text in the preset themes is fixed, and hover hints now use the app's own tooltip. (#989, #991)
- **Phone and tablet support** — On phones, the panel slides in from the side; on tablets, tap the edge handle to expand a docked panel. (#990)
- **Conversation sync and prompt queue** — Conversation sync says which folder it syncs into; the prompt queue accepts prompts with variables, and the chained prompt editor can search prompts. (#1000, #1001)

### 🐛 Bug Fixes

- **Doubao scroll to top not sticking** — Fixed an issue where clicking Scroll to Top right after refreshing a Doubao chat reached the top and then jumped back to the bottom. (#983)
- **Shortcut recording conflict** — Fixed an issue where a key combination pressed while recording a shortcut in settings also triggered the website's own action; Esc now only cancels the recording instead of closing settings. (#988, #989)
- **Desktop notifications not showing on Firefox** — Fixed an issue on Firefox-based browsers where desktop notifications did not appear when AI replies finished. (#1003, #1004)
- **No notifications with Auto Rename Tab off** — Fixed an issue where desktop notifications and the notification sound did not fire when AI replies finished with Auto Rename Tab turned off; switching chats also no longer changes the tab title in that case. (#1012)
- **Export error on new chat pages** — Fixed an issue where exporting from a new chat page showed "Export failed"; it now shows "Please open the chat first". (#1013)
- **Advanced Model Usage Estimate misplaced** — Fixed an issue on Gemini, AI Studio and Doubao where the usage estimate panel was squeezed to the right of the input box with vertical text; it now sits above the input box again. (#986)

---

## [1.2.13][1.2.13] - 2026-10-21

### ✨ Improvements

- **Gemini unified layout adaptation** — Adapted to Gemini's unified layout so task (formerly Spark) conversations sync into chat management normally, and restored auto-hide input on redesigned conversation pages. (#977)
- **Z.ai new domain and input width fix** — Added support for Z.ai's new domain `zchat.z.ai`, and fixed an issue where enabling panel avoidance squeezed the input box on new chat pages. (#979)
- **Popup quick access and site pack navigation** — The popup now supports multi-entry domain switching with cleaner tile alignment, and clicking unbound site packs jumps directly to the corresponding settings card. (#979, #982)

### 🐛 Bug Fixes

- **Grok page layout update adaptation** — Fixed issues after Grok's page update where the outline failed to generate, panel avoidance covered the chat area, and scroll-to-top/bottom buttons scrolled the sidebar instead of the conversation. (#980)
- **Missing questions in Doubao long-chat outline** — Fixed an issue in long Doubao conversations where earlier questions went missing from the outline and could not be jumped to. (#981)

---

## [1.2.12][1.2.12] - 2026-10-12

**⚠️ Notice — Our GitHub account is still suspended and the appeal is ongoing. Until it is restored, GitHub links (repository, issue tracker) and the online adapter library in the Adapter Center may be unavailable. If you run into any problems, please let us know on [Discord](https://discord.gg/rmPzb6Cx9u).**

**📢 Notice — ChatGPT's redesigned web interface is now rolling out alongside the old version and is gradually replacing it. This release already adapts to the redesigned pages, but the new interface itself is not yet feature-complete, so in some cases the extension may be unable to retrieve the full conversation outline. If you notice anything off, please let us know on [Discord](https://discord.gg/rmPzb6Cx9u).**

### 🐛 Bug Fixes

- **ChatGPT redesigned pages adaptation** — Fixed page width, Zen Mode, outline, theme switching, and conversation export on ChatGPT's redesigned pages. (#971, @urzeye, @mrpops2ko)
- **DeepSeek outline entry jumping to top** — Fixed an issue on DeepSeek where, after sending several messages without refreshing the page, clicking a message in the outline could suddenly move it to the top of the outline list. (#972)
- **Export jumping to the top** — Fixed an issue where exporting a conversation on DeepSeek, Claude, Grok, or AI Studio scrolled the page to the top first; the complete conversation is now fetched directly without moving the page. (#973)

---

## [1.2.11][1.2.11] - 2026-09-30

**⚠️ Notice — Our GitHub account has been temporarily suspended in error, and we are actively appealing. Until it is restored, GitHub links (repository, issue tracker) and the online adapter library in the Adapter Center may be unavailable. If you run into any problems, please let us know on [Discord](https://discord.gg/rmPzb6Cx9u).**

**📢 Notice — ChatGPT is currently rolling out a major web redesign to select accounts, significantly restructuring the sidebar history, composer, and chat layout, which causes the extension's existing selectors to stop functioning. As none of our developer accounts have received this rollout yet, dynamic interactions cannot be tested and full adaptation is temporarily blocked until our accounts receive the update, ChatGPT rolls it out globally, or a community member can grant temporary account access for debugging. If you have a test account on the new interface and are willing to assist, please reach out to us on [Discord](https://discord.gg/rmPzb6Cx9u).**

### ✨ Improvements

- **Chats tab improvements** — Improved filters, search, batch actions, and drag-and-drop reordering in conversation management. (#965)
- **Outline tab improvements** — The level slider now supports drag adjustment, the toolbar automatically compacts on narrow panels, row alignment is improved, and the export button shimmer stops after the first click. (#966)
- **Prompts tab improvements** — Improved category filtering, variable tags, and empty-state guidance for prompts. (#967)

### 🐛 Bug Fixes

- **Attachment-only questions missing from outline and export** — Fixed an issue where questions containing only images or files were missing from the outline on DeepSeek and Claude, or omitted from AI Studio exports; the outline now shows the attachment file name and exports include the attachments. (#970)

---

## [1.2.10][1.2.10] - 2026-09-28

**⚠️ Notice — Our GitHub account has been temporarily suspended in error, and we are actively appealing. Until it is restored, GitHub links (repository, issue tracker) and the online adapter library in the Adapter Center may be unavailable. If you run into any problems, please let us know on [Discord](https://discord.gg/rmPzb6Cx9u).**

**📢 Notice — ChatGPT is currently rolling out a major web redesign to select accounts, significantly restructuring the sidebar history, composer, and chat layout, which causes the extension's existing selectors to stop functioning. As none of our developer accounts have received this rollout yet, dynamic interactions cannot be tested and full adaptation is temporarily blocked until our accounts receive the update, ChatGPT rolls it out globally, or a community member can grant temporary account access for debugging. If you have a test account on the new interface and are willing to assist, please reach out to us on [Discord](https://discord.gg/rmPzb6Cx9u).**

### ✨ Improvements

- **AI Studio and Grok long conversation outline, export, and reading history** — Outline headings in long conversations now stay complete while scrolling and jump accurately when clicked; exporting captures the full conversation at once without scrolling, keeping reasoning, attachments, and images; refreshing returns you to where you left off reading. (#962, #963)
- **Switch conversations without reloading** — Switching between conversations from the Chats tab now happens in place instead of reloading the entire page, jumping faster while keeping your reading state. (#960)
- **Hide quick buttons when panel is open** — "Hide quick buttons when panel is open" is now enabled by default, automatically hiding the floating button group when the main panel expands to keep the screen uncluttered and restoring them when collapsed. (#964)

### 🐛 Bug Fixes

- **Grok user questions missing** — Adapted to Grok's redesigned conversation page; user questions appear in the outline again, and copying outline or exporting conversations includes complete questions and replies. (#961)
- **Grok sync with collapsed sidebar** — Fixed an issue where syncing conversations while Grok's sidebar was collapsed reported no conversations detected; the sidebar is now automatically expanded during sync. (#963)
- **Gemini auto-hide input** — Adapted to Gemini's new page structure; the "Auto-hide Input" feature is restored, collapsing the input box when idle and bringing it back when the cursor nears the bottom or the input is focused. (#959)

---

## [1.2.9][1.2.9] - 2026-09-24

### ✨ Improvements

- **Claude, DeepSeek outline, export and reading history** — Reply headings in long conversations stay complete while scrolling and jump accurately when clicked, exporting no longer requires scrolling page-by-page while keeping reasoning, formulas, and code intact, and refreshing now returns to where you left off reading. (#953, #954)
- **Long conversation and streaming performance** — Reduced background scans and repeated calculations during long conversations and live AI replies across all sites, easing stutter when scrolling and typing. (#947)
- **Claude document canvas and Artifacts panel avoidance** — When a document canvas preview or the Artifacts file panel is open on Claude, the Ophel panel no longer covers them; content now shifts aside so titles, close buttons, and file lists stay fully visible and clickable. (#956)
- **DeepSeek document preview and Canvas avoidance** — When a document preview or Canvas preview panel is open on DeepSeek, the Ophel panel no longer covers it; preview content now shifts aside so the title, close button, and content stay fully visible and clickable. (#958)
- **Scroll to top and quick jumps** — On sites where conversations are already fully loaded locally (e.g. DeepSeek, Doubao, Claude), "Scroll to Top" now finishes immediately without unnecessary history checks; clicking "Return to Anchor" or "Scroll to Bottom" right after "Scroll to Top" also responds immediately instead of ignoring the click. (#948)

### 🐛 Bug Fixes

- **"Show User Queries" toggle** — Fixed an issue on pages without user questions where the toggle showed an incorrect state and appeared unresponsive; it now always reflects its true state and updates immediately. (#951)
- **Outline stuck expanded after locate** — Fixed an issue where temporarily expanding the outline via "Locate Current" remained stuck open; it now reliably returns to its collapsed state once highlighting ends. (#952)
- **Z.ai clean mode overseas** — Fixed an issue where enabling clean mode or zen mode on Z.ai from outside China caused the chat area to disappear, leaving a blank page; page content now displays normally. (#955)

---

## [1.2.8][1.2.8] - 2026-09-21

**⚠️ Notice — Our GitHub account has been temporarily suspended in error, and we are actively appealing. Until it is restored, GitHub links (repository, issue tracker) and the online adapter library in the Adapter Center may be unavailable. If you run into any problems, please let us know on [Discord](https://discord.gg/rmPzb6Cx9u).**

**📢 Notice — ChatGPT is currently rolling out a major web redesign to select accounts, significantly restructuring the sidebar history, composer, and chat layout, which causes the extension's existing selectors to stop functioning. As none of our developer accounts have received this rollout yet, dynamic interactions cannot be tested and full adaptation is temporarily blocked until our accounts receive the update, ChatGPT rolls it out globally, or a community member can grant temporary account access for debugging. If you have a test account on the new interface and are willing to assist, please reach out to us on [Discord](https://discord.gg/rmPzb6Cx9u).**

### 🚀 New Features

- **Auto-hide input (Gemini)** — Added an "Auto-hide Input" toggle under Site Settings for Gemini. The chat input box floats as an overlay and slides away when idle, letting conversations use the freed space; it reappears when the pointer approaches the bottom, on prompt insertion, or via the focus shortcut (`Alt + I`). (#930)
- **Doubao page theme sync** — Doubao now supports bidirectional theme synchronization with Ophel and native page theme switches across light, dark, and system appearance preferences, keeping the page, input box, and panel in full sync. (#932)

### ✨ Improvements

- **Export button in the outline tab** — The outline toolbar now includes a highlighted Export button that opens the export dialog in one click, instead of going through the toolbox or a conversation's menu; Copy Outline now lives inside the export dialog next to Copy Markdown. (#936)
- **Full user questions in Copy Outline** — Copy Outline now copies the complete text of every user question instead of a truncated preview, so long questions are no longer cut off and the result matches copying a single outline item. (#939)
- **Auto Snap panel accidental triggers and flickering at screen edges** — The panel now slides out only after the pointer pauses briefly on the edge handle or trigger zone, so quick sweeps across the edge or over to another monitor no longer pop it open; when the pointer leaves the window on the snapped side, the panel also stays open briefly instead of repeatedly popping out and collapsing. (#937)
- **Tools menu covered by the panel** — Fixed Auto Snap panel mode making the panel slide out and cover the quick toolbar's tools menu when clicking its icon; the menu now also stays above the expanded panel while open, so it remains clickable at any toolbar position. (#934)
- **Single tab display and layout protection** — The panel now automatically hides the top tab bar when only a single feature is enabled (such as outline-only mode or capability-restricted sites), reclaiming ~38px of vertical space; the layout settings also require at least one tab to remain enabled, preventing empty panel states. (#940)
- **Clean Mode bottom spacing** — In Clean Mode, AI generation and legal disclaimers under the input box are now hidden while preserving their native DOM flow spacing, keeping the input area at the site's original intended height instead of sticking to the bottom edge. (#929)
- **ChatGPT outline performance in long conversations** — Optimized heading sync and index calculation during long conversations, eliminating repeated full-tree DOM queries and reducing main thread lag during outline refreshes. (#935)
- **Prompt insert and clear performance in long conversations** — Optimized routine background checks on long-conversation pages such as ChatGPT, eliminating repeated full-page scans; inserting and clearing prompts now respond instantly instead of stalling for seconds. (#942)

### 🐛 Bug Fixes

- **ChatGPT outline order in long chats** — Fixed an issue where scrolling through long ChatGPT conversations could cause reply headings to be grouped under the wrong question or jump out of order in the outline. (#935)
- **Zen Mode and Clean Mode state isolation** — Fixed an issue where enabling Zen Mode automatically enabled Clean Mode and left it active after exiting, now preserving your original Clean Mode preference. (#926)
- **Pinned conversations on Doubao and DeepSeek** — Fixed pinned chats no longer being recognized after both sites redesigned their sidebars, so pinned status syncs correctly in Conversation Manager again. (#933)
- **Gemini Canvas and Deep Research export** — Adapted to Gemini's new inline Canvas preview and Deep Research layout, resolving issues where Canvas export could fail on first attempt, misalign versions across multi-turn chats, or extract empty code. (#941)
- **ChatGPT conversations disappearing in the Conversations tab** — Fixed an issue where conversations could disappear and show empty folders after switching tabs or pinning a chat on ChatGPT, and resolved active sync failing to restore the list. (#943)

---

## [1.2.7][1.2.7] - 2026-09-13

**⚠️ Notice — Our GitHub account has been temporarily suspended in error, and we are actively appealing. Until it is restored, GitHub links (repository, issue tracker) and the online adapter library in the Adapter Center may be unavailable. If you run into any problems, please let us know on [Discord](https://discord.gg/rmPzb6Cx9u).**

### 🚀 New Features

- **Site toggle** — You can now individually disable any built-in site or site pack from the Adapter Center, on-page settings, or extension popup to stop Ophel from loading on that site. (#908)
- **Cross-site conversation search** — Global search now also matches conversations from other supported sites; results show the site icon and an "External" badge, and clicking one opens it in a new tab. (#888)
- **Gemini Spark conversation sync** — Task threads in Gemini Spark (gemini.google.com/spark) now sync into Conversation Manager, including pinned state; clicking a synced thread opens it. (#902)

### ✨ Improvements

- **Long conversation and streaming performance** — Optimized background calculations and DOM scanning across Gemini and other supported sites during long conversations, continuous streaming responses, and scrolling, reducing stutter and frame drops.
- **Export style** — New "Export Style" setting (also selectable per export in the export dialog) with a Clean option that removes decorative emojis from exported files; Prompt Queue and export text now fully follow the selected interface language.
- **Update notifications** — Version updates no longer pop up the full-screen changelog. A one-time corner toast appears instead, and a red dot on the panel logo previews highlights on hover and opens the full notes on click. (#887)
- **Tooltips** — Tooltips now flip near screen edges and dismiss on click or Esc; list-item hints only appear when the title is truncated, so they no longer cover neighboring content. (#885)
- **Popup Quick Access for multi-entry sites** — Sites with multiple domains (like Kimi's kimi.com and kimi.ai) now take a single tile in the popup Quick Access grid; you can switch entries, and the last choice is remembered. (#895)
- **Site Packs entry in feature tips** — "Site Packs" in the outline feature tips is now a clickable link that opens Settings → Site Packs on the online library.
- **Header drag hint** — The passthrough-mode hint now appears only after holding the header, so it no longer flashes over the title when clicking or dragging the panel.
- **Claude Key switching** — Switching Session Keys now only reloads the requesting Claude tab rather than all open Claude tabs, preserving active drafts and sessions in other tabs.

### 🐛 Bug Fixes

- **Gemini sidebar adaptation** — Adapted to Gemini's new sidebar structure, so the conversation list loads again in Conversation Manager and Global Search.
- **Prompt Queue overlay covering site dialogs** — Fixed the floating queue capsule and panel covering sites' own dialogs and popups; the overlay now hides while a native dialog is open and reappears once it closes.
- **ChatGPT in-page bookmark icons** — Fixed in-page bookmarks repeatedly expanding ChatGPT question text in long conversations, which could drive up tab memory usage. (#889)
- **Kimi international site** — The extension now recognizes kimi.ai, so outline, export, Zen Mode, and other Kimi features work on both kimi.ai and kimi.com. (#890)
- **Popup language setting** — Fixed the extension popup always showing the browser language; it now follows the interface language in Settings. (#897)
- **DeepSeek thinking block outline** — Fixed issue where DeepSeek R1 reasoning/thinking blocks during streaming were incorrectly recognized as user queries, causing outline flickering.
- **Outline word count overflow** — Fixed issue across ChatGPT, Claude, Gemini, Grok, and Z.ai where section word counts incorrectly accumulated across subsequent conversation turns.
- **Grok prompt insertion** — Fixed issue where prompts containing `<`, `>`, or `&` were parsed as raw HTML or discarded, and preserved multiline paragraph formatting in Grok.
- **Prompt drag sorting** — Fixed drag sorting being unavailable in the prompt library; reordering now works under any platform filter, and stays disabled only in the "Recent" view and during search.

---

## [1.2.6][1.2.6] - 2026-08-28

### 🚀 New Features

- **Perplexity support** — The online adapter library now includes Perplexity (www.perplexity.ai); installing the pack enables outlines with user queries, basic export, chat width, Zen Mode, new chat, prompt insertion, and theme sync on conversation pages.
- **Baidu Wenxin support** — The online adapter library now includes Baidu Wenxin (wenxin.baidu.com); installing the pack enables outlines with user queries, basic export, chat width, Zen Mode, new chat, and prompt insertion on conversations page.

### 🐛 Bug Fixes

- **Claude Incognito chat adaptation** — Fixed conversation export and copy failing with "Conversation not found" in Claude Incognito chats (claude.ai/new?incognito=); the export file is titled from the first user message, and smart panel avoidance now works on Incognito pages. (#879)

---

## [1.2.5][1.2.5] - 2026-08-25

### 🚀 New Features

- **Notion AI support** — The online adapter library now includes Notion AI (app.notion.com); installing the pack enables outlines with user queries, basic export, chat width, Zen Mode, new chat, and prompt insertion on conversations and shared pages.(#873)
- **Zhihu Zhida support** — The online adapter library now includes Zhihu Zhida (zhida.zhihu.com); installing the pack enables outlines with user queries, basic export, chat width, Zen Mode, new chat, and prompt insertion on conversations and shared pages.
- **ChatGPT long conversation performance** — ChatGPT site settings now include three rendering optimizations: code block batch mount (on by default; batches code editor mounting when opening or switching long conversations to reduce page freezes), streaming render optimization (on by default; pauses message-area animations while a response is being generated), and an optional backdrop blur toggle that reduces scroll frame drops at the cost of a slight visual change. (#868)

### ✨ Improvements

- **Site Pack icons** — Adapter packs can now declare a custom icon image, so sites like Notion AI whose icon is not served at the default favicon path show their real logo instead of a letter placeholder.

### 🐛 Bug Fixes

- **Adapt to ChatGPT's new DOM structure** — Adapted to ChatGPT's redesigned prompt rail and off-screen placeholder turns, fixing missing user questions in the outline after refresh and restoring complete turn collection during long conversation export. (#871, #872)
- **Long conversation and asset export reliability** — Virtual-scroll exports for ChatGPT, Doubao, DeepSeek, and AI Studio now wait for rows to mount, verify turn continuity, and fill missing segments to prevent skipped, duplicated, or unordered messages; incomplete exports now show clear notices, and stuck image downloads in ZIP export gracefully degrade to external links without stalling. (#865)
- **Doubao new input box adaptation** — Prompt insertion, queued send, generation stop detection, and model lock now work with Doubao's redesigned TipTap input box and the updated send/stop/model-switch controls. (#867)

---

## [1.2.4][1.2.4] - 2026-08-23

### 🚀 New Features

- **Interactive export dialog** — The export button and the conversation list export menu now open a unified options dialog: pick the format (Markdown / HTML / JSON / TXT / Copy Markdown), toggle thought inclusion and turn numbering, customize the Markdown divider, package as ZIP, or jump to segmented export; a new "Show Export Options Dialog" setting restores one-click export when turned off. (#841)
- **HTML export** — Conversations can now be exported as a single self-contained HTML file with responsive layout, light/dark/auto theme switching, syntax-highlighted code blocks with copy buttons, native MathML formulas, a collapsible "Thinking process" section, and light-theme printing. (#856, @Piracola)
- **Default export format** — Added a "Default Export Format" setting, so the export shortcut and quick export use a preferred format (Markdown / JSON / TXT / HTML) instead of always Markdown. (#856, @Piracola)
- **Site Pack document outline support** — Declarative Site Packs now support document outline navigation (`document-outline` capability and `documentOutline` config), enabling multi-source "Document" tab outlines and scroll navigation for Canvas, Artifacts, and standalone research reports on adapted sites.
- **Manus support** — The online adapter library now includes Manus (manus.im); installing the pack enables outlines with user queries, basic export, chat width, Zen Mode, Clean Mode, new chat, and prompt insertion on conversations and shared pages.

### ✨ Improvements

- **Thought block consolidation and duplicate title cleanup** — The export pipeline now automatically merges consecutive thought fragments into a single unified blockquote and safely combines consecutive pure-thought assistant turns (including multi-fragment chains), preventing duplicate model headings across adapted sites; segmented exports are cleaned up the same way. (#841)

---

## [1.2.3][1.2.3] - 2026-08-20

### 🚀 New Features

- **Proton Lumo support** — The online adapter library now includes Proton Lumo (lumo.proton.me); installing the pack enables outlines with user queries, basic export, generation detection and stop, chat width, Zen Mode, Clean Mode, new chat, and prompt insertion.
- **Genspark support** — The online adapter library now includes Genspark (genspark.ai); installing the pack enables outlines with user queries, basic export, generation detection and stop, chat width, Zen Mode, new chat, prompt insertion, and Clean Mode. (#851)

### ✨ Improvements

- **Settings and panel visual experience polish** — Settings pages now feature sticky tab bars with backdrop blur; the Backup page is redesigned into a clean tabbed layout for local and WebDAV options; Permissions and Shortcuts pages now use crisp SVG icons and keyboard badges; and prompt action buttons along with UI components across all 24 themes now have refined visual hierarchy and contrast.

### 🐛 Bug Fixes

- **Gemini image package download** — Fixed an issue where ZIP exports from Gemini share pages or multi-account sessions could miss images, by using pictures already shown on the page when downloading them fails. (#814)

---

## [1.2.2][1.2.2] - 2026-08-18

### 🚀 New Features

- **StepFun support** — The online adapter library now includes StepFun (chat.stepfun.com); installing the pack enables outlines with user queries, basic export, generation detection and stop, chat width, Zen Mode, new chat, and prompt insertion on conversations and shared pages. (#839, #792, #352)

### 🐛 Bug Fixes

- **Outline anchor position lost** — Fixed issue where quickly or repeatedly clicking "Return to Anchor", "Go to Top", "Go to Bottom", or clicking the same outline heading twice collapsed the saved anchor onto the current position, so "Return to Anchor" could no longer jump back to the previous location; anchor operations are now serialized, and the anchor is preserved when the target is already reached. (#848)
- **Adapt to Claude's new page layout** — Claude updated the page structure again, **Fuck you, Claude!** (#823, #849)
- **Doubao conversation title sync** — Fixed issue where conversations synced from Doubao showed their titles repeated three times (e.g. a title became "titletitletitle") after the site rolled out its new sidebar conversation list; titles are now read correctly from the new structure. (#846)
- **Qwen Studio scroll shortcuts** — Adapted to Qwen Studio's new chat scroll container, fixing "Go to Top", "Go to Bottom", and "Return to Anchor" failing after the site updated its page structure.
- **Adapt to Grok's new DOM structure** — Adapt to Grok's new chat scroll container and theme style selector, and fix the problem of "Go to Top", "Go to Bottom" and "Return to Anchor" on Grok failing and switching between light/dark themes causing the page to freeze and become unresponsive. (#842, #843)
- **ChatGLM theme switching** — Adapted to ChatGLM's new theme popover structure, fixing light/dark/system theme switching that failed after the site moved the options into a hidden popover the old two-step menu navigation couldn't reach.
- **ChatGPT prompt insertion on Firefox** — Fixed issue where inserting a multi-line prompt into ChatGPT in Firefox lost all line breaks; inserted prompts now keep their original line structure. (#811, #838)
- **AI Studio theme toggle** — Fixed issue where toggling light/dark theme on AI Studio no longer changed the site theme and the stored preference was never updated; the page theme now follows the panel toggle again. (#844)
- **DeepSeek Harness steering messages** — Fixed issue where steering instructions sent while a response was generating were missing from the outline and exports on DeepSeek Harness; these messages are now recognized as user queries.

---

## [1.2.1][1.2.1] - 2026-08-17

### 🚀 New Features

- **DeepSeek Harness support** — The online adapter library now includes DeepSeek Harness; install the pack and bind it to your self-hosted instance's domain to enable outlines with user queries, basic export, generation detection and stop, chat width, Zen Mode, prompt insertion, and reading history. (#825)
- **OpenCode Share support** — The online adapter library now includes OpenCode Share (opncd.ai); installing the pack enables outlines with user query detection and basic export for shared OpenCode conversations. (#800)
- **LongCat AI support** — The online adapter library now includes LongCat AI (longcat.chat); installing the pack enables outlines with user queries, export, generation detection and stop, page width, Zen Mode, new chat, and prompt insertion on the site.
- **HTTP self-hosted sites** — Site Packs can now be bound to HTTP origins such as `http://192.168.1.10:3000`, so a self-hosted AI site that is not served over HTTPS can still be adapted; the in-page adapter wizard and local pack import accept HTTP origins as well.

### ✨ Improvements

- **Site packs auto update check** — Opening Settings -> Site Packs -> "Get & Updates" now automatically checks for adapter updates once, so first-time users see the online library right away instead of an empty list. (#821)
- **Site pack outline exclusion** — Site Packs can now declare containers to exclude from outline extraction, so reasoning or thinking sections no longer pollute the outline with draft headings. (#800)

### 🐛 Bug Fixes

- **Claude new layout adaptation** — Adapted to Claude.ai's new DOM structure: updated sidebar conversation list, send button, generation detection, Zen Mode, and panel avoidance selectors, and fixed issue where pinning and then unpinning a conversation showed its title twice in the conversation manager. （#834 @urzeye, #820 @crazyn2）
- **ChatGPT page redesign adaptation** — Fixed issues caused by ChatGPT's page redesign: conversations could be scanned but not added to the conversation list, the "ChatGPT can make mistakes" disclaimer stayed visible in Clean Mode, and double-clicking LaTeX formulas reported missing source; sidebar chat links and formula sources are now read from the redesigned structure.
- **Userscript adapter library updates** — Fixed issue where the userscript version kept showing an outdated online adapter library (for up to a week) because the browser cached the CDN response; update checks now always fetch the latest index.
- **Site pack forward-compatible fields** — The registry PR validator now tolerates schema-declared fields at any nesting level when base code has not yet learned them, so a new selector or config sub-field can ship in the same PR as the pack that uses it instead of splitting into two separate PRs. (#800)
- **Hidden conversations recovery** — Fixed issue where some conversations stayed invisible in the conversation list even after re-syncing (their folder had been removed earlier); upgrading now automatically moves such conversations back to the inbox.
- **Site pack prompt insertion** — Fixed issue where inserting a multi-line prompt into a site's rich text input box (such as LongCat AI) showed an "Insert failed" toast even though the text had been inserted correctly.

---

## [1.2.0][1.2.0] - 2026-08-13

### 🚀 New Features

- **Site packs** — Added a "Site Packs" section in settings for installing adapter packs from the online library, extending Ophel to more AI sites (self-hosted instances can be enabled by binding a custom domain); built-in site adapters can now be fixed via cloud updates instead of waiting for the next extension release. (#809)

<!-- release-note-media: site-packs-video -->

---

## [1.1.8][1.1.8] - 2026-07-28

### 🚀 New Features

- **Prompt platform filter** — Prompts now support optional platform assignment (e.g., ChatGPT, Gemini, Claude) via the editor dialog; a new globe icon in the category bar opens a multi-select filter popover with a badge count, so users can quickly narrow prompts to those relevant for a specific platform. (#802)

### ✨ Improvements

- **Prompt queue overlay z-index** — Lowered the queue capsule and panel z-index from 99998/99999 to 9998/9999 so the floating bar no longer blocks the main panel, magic codex viewer, and import/preview dialogs.

### 🐛 Bug Fixes

- **Prompt variable multiline input** — Fixed issue where pasting multi-line Markdown into a prompt variable collapsed it onto a single line because the input was single-line; variable text fields now use an auto-resizing box that stays compact for short values and grows to preserve line breaks and formatting for long content. (#801)

* **ChatGPT panel avoidance input width** — Fixed issue where the smart avoidance feature caused ChatGPT's input box to become excessively narrow after the site's 2026 redesign.
* **Doubao Zen Mode sidebar** — Fixed issue where enabling Zen Mode on Doubao left a visible sidebar placeholder because the old DOM selector no longer matched the updated sidebar structure; added the new container selector so the sidebar collapses completely. (#806)

---

## [1.1.7][1.1.7] - 2026-07-22

### ✨ Improvements

- **Reading history restoration controls** — Automatic reading-position restoration now yields immediately when scrolling or selecting an outline item, so user navigation always takes priority and the selected position is preserved. (#797)

### 🐛 Bug Fixes

- **Claude outline refresh after replies** — Fixed issue where sending a new message in a previously indexed long Claude conversation could restart the full outline scan and scroll through the conversation again; new replies now update the cached outline incrementally. (#785)
- **Claude outline current-position highlight** — Fixed issue where the outline could highlight an earlier question when the visible Claude question began with the same text; current-position tracking now follows the exact question at that conversation position.

---

## [1.1.6][1.1.6] - 2026-07-16

### ✨ Improvements

- **Claude page structure adaptation** — Adapted to Claude's updated conversation page DOM, ensuring the outline can read all messages and conversation exports remain complete. (#781)

### 🐛 Bug Fixes

- **Claude Canvas document export** — Fixed issue where Markdown and clipboard exports could omit Claude Canvas document content; exports now collect Canvas documents from the conversation, including virtualized messages, and restore the previously open Canvas afterward.
- **Claude Canvas Smart Avoidance** — Fixed issue where opening a Claude Canvas document could stop Smart Avoidance from reserving space for the Ophel panel, causing the document content to be covered.
- **Global shortcut URL** — Fixed issue where the global shortcut continued to open Gemini after setting a custom URL. (#778)

---

## [1.1.5][1.1.5] - 2026-07-09

### 🚀 New Features

- **Edge-snap trigger style** — Automatic edge-snap mode now lets you choose between the visible edge handle and a hidden edge hot zone, keeping the collapsed panel cleaner while still opening it from the screen edge. (#770)
- **Prompt order shortcuts** — Prompt menus now include Move up and Move down, making it easier to organize prompts when drag-and-drop is inconvenient. (#774)

### 🐛 Bug Fixes

- **Doubao user questions** — Fixed issue where Doubao's updated chat bubble markup could prevent newer user questions from being recognized in the outline, Markdown rendering, export, and related features while keeping older conversations compatible. (#771)

---

## [1.1.4][1.1.4] - 2026-07-06

### 🚀 New Features

- **Panel tab reordering** — Outline, Conversations, and Prompts tabs can now be reordered directly from the panel, keeping the same order in Settings without opening the options page first. (#764)
- **Panel width controls** — Floating panels now support edge-drag resizing and an optional Beta hover-widening mode; related settings stay under Panel Width, are searchable in Search Everywhere, and avoid page-avoidance jumps while temporarily widening. (#763)

### ✨ Improvements

- **Smart panel-aware layout** — Smart Avoidance now covers more new chat, Canvas, side-panel, and file-view layouts, keeping page content, input boxes, and native panels aligned with the available safe area while the Ophel floating panel is open. (#761)

### 🐛 Bug Fixes

- **Kimi conversation sync** — Fixed issue where Kimi's updated sidebar layout could prevent new or recent chats from appearing in Conversations sync. (#759)

---

## [1.1.3][1.1.3] - 2026-07-03

### 🚀 New Features

- **Smart panel-aware layout** — Added beta Smart Avoidance for All Platforms, so supported sites recalculate their chat safe area while the Ophel floating panel is open and keep messages, code blocks, and input boxes out from under the panel when pages are widened or browser windows are narrow. (#744, #752)

<!-- release-note-media: panel-aware-layout-video -->

- **Italian language support** — Ophel Atlas now supports Italian for the interface, extension metadata, and userscript resources, so Italian users can use the panel and settings in their language.

### ✨ Improvements

- **Main panel toolbars and quick buttons** — Unified Outline, Prompts, and Conversations toolbar/search styling and tuned quick-button feedback, so high-frequency controls are clearer across themes.
- **Settings and theme management UI** — Refreshed the settings sidebar, theme preset cards, custom style list, and style editor so navigation reads more clearly and theme choices are easier to scan. (#749)
- **Panel header and tabs** — Polished the panel header, drag hint, and tab bar styling to reduce visual noise and keep controls aligned with the rest of the interface. (#749)
- **Prompt preview category tags** — Prompt previews now show the category as a colored tag matching the prompt category color, with a clearer preview header and content layout.

### 🐛 Bug Fixes

- **Custom tab title formats** — Fixed issue where Qianwen and Z.ai could reuse an already-renamed browser tab title after switching conversations, preventing duplicated title or model fragments when custom tab formats include `{model}`.
- **Claude userscript export** — Fixed issue where exporting Claude conversations with thinking blocks could fail in userscript mode while preparing the page for export.
- **Kimi Zen Mode** — Fixed issue where Zen Mode no longer hid Kimi's sidebar after the site updated its page layout.

---

## [1.1.2][1.1.2] - 2026-06-30

### 🚀 New Features

- **Gemini Canvas document export** — Gemini Canvas export now supports regular document Canvas panels, so article Canvas content is included in conversation exports and Canvas Markdown copy/download actions. (#736)

### ✨ Improvements

- **Long conversation export loading** — Gemini and Qwen Studio exports now load earlier lazy-loaded history before collecting messages, reducing missed content in long conversation exports. (#739)

### 🐛 Bug Fixes

- **AI Studio model lock in userscript** — Fixed issue where the AI Studio model lock feature on the options page couldn't fetch the model list in the userscript build because it tried to use the background script proxy which doesn't exist in userscripts. Now it directly calls the adapter in userscript mode. (#733)

---

## [1.1.1][1.1.1] - 2026-06-25

### ✨ Improvements

- **Long conversation outline performance** — Large outlines now render only visible rows, skip collapsed or filtered nodes, coalesce automatic refresh and scroll updates, reduce layout measurements, and cache ChatGPT/Claude/Gemini word counts, reducing lag in long chats. (#677, #682, #683, #691, #695, #696, #698, #699)
- **Global search outline updates** — Global search now refreshes the outline on open and follows outline manager updates instead of polling every 1200ms, reducing background work while search is open. (#692)
- **Conversation sidebar sync** — Sidebar sync now batches conversation additions, updates, deletes, and target-folder changes into one store write, reducing storage churn during history sync. (#697)
- **Background page work** — Inline bookmark icons now avoid full outline scans for unrelated DOM changes, selected prompts reuse the shared URL-change listener, and tab title checks slow down only while a page is idle in the background while keeping completion notifications available.
- **Qianwen long conversation DOM** — Adapted Qianwen chat pages to the new lazy-loaded long conversation structure, so conversation export and outline copy load earlier history before collecting messages.

### 🐛 Bug Fixes

- **Prompt send shortcuts** — Fixed issue where sending from the chat input with Ophel's configured shortcut could lag on Claude, DeepSeek, and similar sites. Double-click prompt sending also now respects Ctrl+Enter send mode without leaving the prompt in the input box or adding a newline. (#701, #710)
- **ChatGPT pinned conversations** — Fixed ChatGPT conversation sync for the new sidebar layout, so pinned conversations under the Pinned section are imported, title updates are tracked, and project folders are not treated as chats.
- **Codex task page outline** — Codex Cloud task share pages on ChatGPT now include the original prompt and response headings in the Outline instead of showing an empty outline. (#709)
- **Gemini conversation sync** — Fixed issue where first-time or empty-library Gemini auto sync could stop after only part of the history, leave the Conversations panel counts empty, or make manual sync wait longer than needed after reaching the bottom. (#712)
- **Gemini shared chat continuation** — Fixed issue where Purify Mode could hide Gemini's "Continue this chat" button on shared chat pages. (#703)
- **Doubao long conversation export** — Fixed issue where Doubao virtual-scroll conversations could export or copy only the currently mounted message window; exports and full-outline copy now scan the conversation before collecting messages.
- **Outline scroll highlight stability** — Fixed issue where source scrolling could highlight a user question, previous answer, or hidden child instead of the current visible heading in long conversations. (#704, #708)

---

## [1.1.0][1.1.0] - 2026-06-22

### 🚀 New Features

- **Quick Quote Chains** — Prompt chains can now be triggered directly from quick quote actions, with chain icon picker, drag-to-reorder, and embedded quote anchors for reliable reference restoration across page refreshes. (#623)
- **Gemini Canvas Markdown actions** — Gemini Canvas panels now include Ophel Copy Markdown and Download Markdown buttons, exporting Canvas code as fenced Markdown without running a full conversation export. (#663)
- **Segmented conversation export** — Conversation export now supports choosing message ranges from a searchable picker and saving selected segments as ZIP files, merged Markdown, or clipboard content. (#665)
- **Update modal** — Ophel now shows release notes once per version and lets users reopen them from About, so update changes are visible in both extension and userscript builds. (#666)

### ✨ Improvements

- **Quick Quote native-site positioning** — Quick Quote actions now detect native selection popovers on supported sites, choose alternate positions to avoid overlap, and disable Ophel anchors where they conflict with native editors. (#658, #660, #661)
- **Quick Quote default actions** — Quote Reply now lives in the default prompt chain, while the selection popover keeps a fixed copy action and a smaller built-in action set. (#664)
- **Prompt chain setup and sync** — Chains launched from selected text now consistently ask to enable Prompt Queue when needed, the Chains panel prompts for Selection Quote, and userscript backup/WebDAV sync includes chain data. (#661, #671)
- **Store and toolbar icon polish** — Updated the Chrome store icon, softened the review icon hover state, and aligned Outline toolbar icon colors with the rest of the panel. (#662, #668)

### 🐛 Bug Fixes

- **Outline copy at level 0** — Fixed issue where copying the outline returned empty results when user queries were hidden and expand level was set to 0, even though AI response headings were visible in the panel. Now copies all heading levels (H1-H6) in this scenario to match what's displayed.
- **Prompt queue keyboard shortcuts** — Prompt queue input now respects the user's send shortcut setting (Enter vs Ctrl+Enter) instead of hardcoding Enter behavior. The expanded queue panel uses capture-phase event handling to prevent keyboard events from being blocked by the editable guard, so Enter and Ctrl+Enter shortcuts work correctly on all platforms including Mac.
- **Prompt queue text alignment** — Queue item text now displays left-aligned instead of center-aligned for better readability.
- **ChatGLM generation detection** — Fixed false-positive generation status detection caused by historical "answer terminated" messages. The `isGenerating()` method now excludes `.stop-answer-default` selector which matches static text from previous responses rather than the current generation state.
- **ChatGLM stop button** — Alt+K shortcut now correctly stops generation by targeting the inner `.enter-icon-container` element instead of the outer container div.
- **Qianwen Slate editor sync** — Fixed content insertion from prompt queue where inserted text couldn't be edited or deleted. The editor now properly syncs Slate's virtual DOM by using `selectAll + delete + insertText` with complete event chains (`beforeinput`, `input`, `change`) to ensure both DOM and Slate state update correctly.
- **Launcher peek retention** — When the mouse moves from the panel logo to other quick buttons (e.g. toolbox), the launcher peek panel now hides instead of staying open and blocking the toolbox menu. (#653)
- **Quick Quote export markers** — Fixed issue where invisible quick quote anchors could leave empty outline entries or filter out messages during conversation export and outline copy. (#669)
- **Userscript reset and restore state** — Clear All Data, backup restore, and release-note state now use the shared platform storage keys, preventing incomplete reset or restore behavior in the userscript build. (#670)

---

## [1.0.60][1.0.60] - 2026-06-10

### ✨ Improvements

- **Userscript bundle size** — Split Markdown rendering code, Markdown styles, user-query Markdown styles, and site icons into external userscript assets so Greasy Fork sync has less inline code to process while preserving the existing rendering injection path.
- **Zen Mode exit button** — Added a "Show exit button" setting for Zen Mode, so the on-page exit button can be hidden while keeping the quick button and shortcut exit paths available. (#645)

### 🐛 Bug Fixes

- **AI Studio mobile Enter key** — AI Studio on Android and other mobile devices now lets the soft-keyboard Enter key insert a newline instead of triggering an accidental send, while Ophel-driven sends still use the native send button or the safe keyboard fallback. (#646)
- **AI Studio mobile history sync** — AI Studio conversation sync now recognizes the mobile Library card layout, so mobile pages no longer report that no sidebar conversations were found when history is available.
- **Conversation sync loading** — Conversation sync now uses each adapter's own conversation source to decide when sidebar history has finished loading, waits longer for slow lazy-loaded sidebars, and disables sync-delete when a complete load cannot be confirmed. Doubao and Yuanbao now share the safer base loader. (#639)

---

## [1.0.59][1.0.59] - 2026-06-10

### 🚀 New Features

- **Outline copy** — The Outline toolbar can now copy the currently selected outline depth as Markdown headings by reusing the export pipeline, so virtual-scroll conversations are loaded and restored safely before headings and user queries are copied. (#539)
- **Conversations quick open** — Conversation rows can now be opened from the context menu in a new tab, so older sessions can be reopened without replacing the current chat. (#578)

### 🐛 Bug Fixes

- **ChatGPT native TOC outline** — ChatGPT outlines now recover the full user-question list when the native TOC only exposes real prompt text after hover, cache the extracted labels per TOC instance, and avoid userscript crashes from cross-realm pointer events. (#642)
- **ChatGPT tab status** — ChatGPT tabs no longer show `⏳` while idle when a sidebar conversation title contains "Stop" or "停止". The generation detector now only uses visible stop buttons from the composer area. (#630)
- **Gemini tab renaming** — Gemini tabs no longer flicker back to the native page title during active replies when automatic tab renaming is enabled.
- **Gemini watermark removal** — Replaced the legacy Gemini/Nano Banana remover with the SDK-backed implementation and fixed user-uploaded image handling plus generated-image removal regressions. (#593, #625)
- **Prompt imports** — Prompt Library import now accepts prompt backup files exported from the Backup page, not just the raw prompt-list JSON format.
- **Rendered user-query spacing** — Rendered Markdown in user questions now ignores native plain-text whitespace classes, preventing large blank gaps between paragraphs and quoted text on DeepSeek, Doubao, Z.ai, ChatGLM, Qwen, and similar sites.

---

## [1.0.58][1.0.58] - 2026-06-04

### 🐛 Bug Fixes

- **Conversation title isolation** — Browser tab renaming now keeps Ophel-managed status/model labels separate from raw conversation titles, preventing exported conversation titles and filenames from inheriting tab status, model names, or repeated `->` separators when a page cannot expose its model name.
- **Doubao share-page export and outline** — Doubao share links under `/thread/` are now recognized as exportable conversations, and share-page message lists can now feed the Outline tab instead of requiring the regular chat-page virtual list.
- **Z.ai share-page outline** — Z.ai share pages now reuse the same conversation content container detection as export, so Outline extraction works when the share DOM does not include the regular `#chat-container` wrapper.
- **ChatGLM code-block export** — ChatGLM assistant replies split around code blocks now export the full answer instead of stopping at the first rendered Markdown segment.
- **Localized untitled exports** — Untitled export titles now follow the current UI language even when an older fallback title was saved in another language.
- **Qianwen user-query Markdown contrast** — Rendered user-query Markdown on Qianwen now uses a dedicated readable bubble style instead of inheriting low-contrast native question-card colors.
- **Qianwen/Qwen Studio Outline duplicates** — User questions wrapped by nested site containers now appear once in the Outline while preserving the correct export output.
- **Custom tab-title formats** — Missing model names and previously managed tab titles are now resolved from the configured placeholder structure instead of separator-specific cleanup, preventing recursive title growth with arbitrary custom formats.

---

## [1.0.57][1.0.57] - 2026-06-03

### 🐛 Bug Fixes

- **Claude theme mode sync** — Claude theme switching now keeps Claude-specific DOM hints inside the Claude adapter and avoids writing extra page-level `light` / `data-theme` / `color-scheme` markers that could diverge from Claude's native theme state.
- **ChatGPT native TOC bookmark stability** — ChatGPT native TOC user-question bookmarks now keep the same identity across virtual-scroll state changes, reducing ghost bookmarks and duplicate matches for the same prompt.

---

## [1.0.56][1.0.56] - 2026-06-02

### 🚀 New Features

- **AI Studio user attachments in exports** — AI Studio Markdown exports now include images and files from user prompts; zip packages preserve downloadable user images under `assets/images/`, while file-only cards keep their visible filename and token details in Markdown.
- **ChatGLM attachment, image, and thought export** — ChatGLM exports now preserve user-uploaded images and files plus AI-generated images in Markdown and zip packages. Share-page exports also recognize ChatGLM's current thinking payloads and format included thoughts as `> [Thought]` blockquotes when "Include Thoughts in Export" is enabled, while filtering user avatars from exported assets.
- **ChatGPT generated image export** — ChatGPT Markdown exports now include generated image-only assistant turns, preserving generated images in both regular Markdown output and zip asset packages.
- **Claude export attachments and thoughts** — Claude Markdown exports now preserve images and files from user prompts in both Markdown and zip package modes, and can include expanded Claude thinking blocks when "Include Thoughts in Export" is enabled.
- **DeepSeek user attachments in exports** — DeepSeek Markdown exports now include images and files from user prompts, including share pages; zip packages resolve downloadable share attachments into `assets/images/` and `assets/files/` with stable Markdown references.
- **Doubao image and attachment export** — Doubao Markdown exports now include images and files from user prompts plus images from assistant replies. Zip packages preserve downloadable resources under `assets/images/` and `assets/files/`, with generated-image fallback handling for pages that keep only placeholder images in the DOM.
- **Grok image and attachment export** — Grok Markdown exports now include generated images from assistant replies plus images and files from user prompts. Zip packages preserve downloadable images under `assets/images/` and user files under `assets/files/` with stable Markdown references.
- **Gemini Canvas code export** — Gemini conversation and share-page exports now open Canvas artifacts, switch to the code tab without relying on localized labels, and include generated Canvas code in Markdown exports.
- **Ima attachment, generated image, and thought export** — Ima Markdown exports now include user-uploaded images and files, preserve AI-generated images in regular Markdown and zip asset packages, and include visible thinking content when "Include Thoughts in Export" is enabled. Empty attachment containers are ignored so plain user prompts no longer export a phantom `attachment` item.
- **Kimi share conversation export** — Kimi share pages are now supported in conversation export, outline, and scroll navigation. Exports preserve user-uploaded images in Markdown and zip asset packages, include visible file attachment labels, and keep user prompts aligned with the correct assistant replies.
- **Qianwen attachment and generated image export** — Qianwen Markdown exports now recognize the current share-page question and answer DOM, include user-uploaded images and file cards, and preserve AI-generated images in both regular Markdown and zip asset packages, avoiding empty-message exports on updated pages.
- **Qwen Studio attachment, generated image, and thought export** — Qwen Studio Markdown exports now include user-uploaded images and full file-card names, preserve AI-generated images in regular Markdown and zip asset packages, and can export expanded thinking details from regular and share-page conversations when "Include Thoughts in Export" is enabled.
- **Yuanbao attachment, generated image, and thought export** — Yuanbao Markdown exports now include images and files from user prompts, preserve AI-generated images in regular Markdown and zip asset packages, and include visible thinking content when "Include Thoughts in Export" is enabled.
- **Z.ai attachment and thought export** — Z.ai conversation and share-page exports now preserve user-uploaded images and files in Markdown and zip packages, deduplicate signed CDN links from API and DOM sources, and include reasoning blocks when "Include Thoughts in Export" is enabled.

### ✨ Improvements

- **Export progress overlay** — Long conversation exports now show a full-page progress overlay with the current export stage, blocking accidental clicks, scrolling, and typing while Ophel loads history, extracts content, packages assets, saves files, and restores the page.

---

## [1.0.55][1.0.55] - 2026-05-29

### 🚀 New Features

- **ChatGPT Deep Research export** — ChatGPT Markdown zip exports now preserve uploaded images and linked files from user prompts, and include Deep Research reports as a title and link in Markdown. The extension build also allows `oaiusercontent.com` assets so shared-page images can be packaged. (#579)
- **Claude document artifacts and outline** — Claude Markdown document artifacts can now be exported as linked files in Markdown zip packages under `assets/documents/`, and the Outline tab shows a separate Document source when Claude's right-side document panel is open. (#588)
- **Claude user attachments in exports** — Claude Markdown zip exports now preserve uploaded images and linked files from user prompts, packaging them under `assets/images/` and `assets/files/` with stable Markdown references. (#588)
- **Gemini Deep Research document outline** — The Outline tab now shows a "Chat / Document" source switch when a Gemini Deep Research report is open, letting you browse and jump through the right-side report outline separately from the left-side conversation outline. (#585)
- **Gemini Deep Research report panel Markdown shortcuts** — Added Copy Markdown and Download Markdown buttons to the Gemini Deep Research right-side report panel toolbar, exporting only the current report without changing regular conversation exports. (#579)
- **Markdown export packages** — Markdown exports can now be delivered as a zip package when a site adapter provides assets, including a manifest and stable relative paths for referenced files. Generated Markdown documents are packaged under `assets/documents/`, images under `assets/images/`, and user-uploaded attachments under `assets/files/`, with uploaded documents resolved the same way as regular Gemini conversations. (#580)
- **Gemini Deep Research export** — Gemini Deep Research exports now cover owned app conversations, conversation share pages, and generated report share pages; closed report panels are opened during export and restored afterward, with uploaded file labels included in exported user prompts. (#573)

### 🐛 Bug Fixes

- **Theme sync regression** — Turning off Sync Native Page Colors no longer prevents supported host pages from following Ophel's light/dark theme toggle. The setting now only controls native color override CSS, while Doubao and Ima remain panel-only because their adapters declare host theme sync unsupported.
- **Claude export order and outline cleanup** — Claude assistant exports now keep text and artifact links in their original reply order, and page/sidebar headings such as "Recents" are no longer pulled into the conversation outline. (#588)
- **Inline bookmark visibility** — Page inline bookmark icons now fully respect the hidden setting and no longer depend on the Outline tab's "show user questions" filter, fixing stale or missing stars on virtual-scroll sites such as ChatGPT, DeepSeek, AI Studio, and Doubao. (#570)

---

## [1.0.54][1.0.54] - 2026-05-26

### 🚀 New Features

- **Prompt queue and library integration** — Prompt Library actions can now add prompts to the queue, and the queue batch dialog can add prompts directly from the library. (#547, @mrpops2ko)

### ✨ Improvements

- **Direct row drag sorting** — Prompt items and conversation folders can now be reordered by long-press dragging the row itself, matching the existing conversation-item interaction without requiring a dedicated drag handle.
- **Clearer outline tab icon** — Updated the Outline tab and tab-order settings icon to better communicate the outline hierarchy while keeping the previous document-style icon for empty states.
- **Prompt floating controls** — Softened the selected-prompt bar styling and aligned it with the prompt queue above the input box.

### 🐛 Bug Fixes

- **Doubao and Ima panel theme switching** — Ophel's panel theme now switches independently on sites that do not support native page theme changes, fixing Doubao getting stuck in dark mode and keeping rendered user-query code blocks readable.
- **ChatGPT clean mode sponsored cards** — Clean Mode now hides ChatGPT sponsored recommendation cards, including the new ad blocks with "Ad options" menus.
- **Doubao outline extraction** — Doubao outlines now recognize the newer `md-box-root` answer DOM, restoring headings for conversations that previously showed an empty outline. (#565)
- **Conversation folder selector icon spacing** — Tightened the sync-folder selector padding and gave folder emoji icons a stable centered box so they no longer look clipped in the Conversations toolbar.
- **Attachment-only submit shortcut** — Pressing Enter or Ctrl+Enter can now send messages that contain only images or attachments. (#555)
- **Temporary panel preview interactions** — Dialogs, menus, dropdowns, and Prompt tab popups opened from the temporary Quick Buttons panel preview now keep the preview available while you interact with them, then close the preview automatically once the interaction ends.
- **DeepSeek outline navigation** — Outline jumps to user questions in long DeepSeek conversations now use DeepSeek's native timeline when the message is outside the mounted DOM, avoid stale jump results during rapid clicks, and keep only the current outline item highlighted without showing bookmark-missing notices for normal outline jumps.

---

## [1.0.53][1.0.53] - 2026-05-25

### 🚀 New Features

- **Formula copy format setting** — Double-click formula copy can now output either LaTeX source or MathML source. LaTeX delimiter wrapping remains available for LaTeX mode, while MathML mode copies the serialized `<math>` source when the site exposes one.

### 🐛 Bug Fixes

- **Claude adapter** — Adapted to Claude's recent page redesign: outline no longer picks up screen-reader-only headings, share links with new URL format are now recognized, theme switching works again, model locking and click simulation are compatible with the new UI components.
- **Doubao virtual scroll navigation** — Adapted Doubao to its new virtual-list chat DOM so outline jumps, return anchors, and top/bottom navigation now use the real `v_list_scroller` container. The outline also keeps an in-memory cache of headings and user prompts that have entered the viewport, preventing previously seen outline items from disappearing when Doubao unloads them from the DOM.
- **Kimi conversation navigation** — Fixed the Conversations tab failing to switch Kimi chats when clicking history items from Kimi's sidebar. Kimi chat links are now matched by parsed conversation ID instead of a broad selector, with an SPA route fallback when the native link is not mounted.
- **Ima user prompt extraction** — Restored user-question detection for Ima's updated chat DOM, so prompts inside the new `userBubbleWrap` / `chatMainBubble` structure are included in outline, export, usage stats, and user-query Markdown rendering again.
- **Formula copy site compatibility** — Added Qwen Studio support for its non-standard formula DOM where LaTeX source is embedded as direct text inside `<math>`. Kimi and Yuanbao now explicitly show an unsupported-site message instead of attempting unreliable extraction from visual-only KaTeX HTML.
- **Gemini Canvas freeze with table Markdown copy** — Table copy buttons are no longer injected into Gemini Canvas editor tables, preventing ProseMirror DOM update loops that could freeze or crash the page when a Canvas document contains tables. (#535)

---

## [1.0.52][1.0.52] - 2026-05-22

### 🚀 New Features

- **Hover Ophel logo to temporarily preview the panel** — When the panel is collapsed into the Quick Buttons logo, hovering the logo now opens a temporary panel preview anchored beside the Quick Buttons group. The preview does not persist the panel's expanded state, and clicking the logo still performs the regular panel toggle. (#524)
- **Title format token chips** — The title format input in Settings now renders `{status}`, `{title}`, and `{model}` placeholders as styled blue chips, making the format template easier to read and edit at a glance.
- **Tab status indicator: "hide checkmark when read"** — A new option keeps the ✅ completion icon visible only until you view the tab, then hides it automatically. (#520)

### 🐛 Bug Fixes

- **Reading history restore scope** — Reading history now saves and resumes positions only on owned conversation pages. Shared pages, new-chat pages, and other site routes no longer trigger auto-resume; page eligibility now lives in each site adapter for clearer maintenance.
- **Conversation sync cleanup** — Manual sync now removes conversations that were deleted on the same site/account and opens Gemini's recent chats section when needed before syncing.
- **Gemini Library page: fix "Open in New Tab"** — Adapted to the new `/library` path (renamed from `/mystuff`) and adjusted button position to avoid overlap with Gemini's native delete button.
- **Zen mode exit button text unreadable due to transparency**: Replaced the button background from translucent glass-morphism variables with the theme's primary background color, preventing underlying page text from bleeding through and making both layers unreadable. (#431)
- **Tab title: prevent `->` duplication** — Fixed a race condition where the auto-rename title format could repeatedly append `->` to the tab title when the model name was temporarily unavailable, resulting in chains like `标题->->->->`.
- **Gemini adapter: adapt to new sidebar structure** — Updated selectors and navigation logic to support the new `gem-nav-list-item[data-test-id="conversation"]` sidebar items; added a scroll-to-load helper and fixed conversation ID/title extraction and navigation to restore compatibility with the Gemini sidebar redesign.

---

## [1.0.51][1.0.51] - 2026-05-20

### 🚀 New Features

- **Quick Buttons proximity wake radius** (`Settings → Quick Buttons`): A new slider controls how close the cursor must be before the floating widget auto-expands (default 150 px, matching previous behavior). Set it to **0** for a true dwell-hover mode — the widget only expands after the cursor rests on the water-drop for 300 ms, preventing accidental expansion from the cursor passing through. (#492)
- **Drag conversations into folders**: In the Conversations tab, you can now drag a chat onto any folder to move it there. Thanks @t0ny-peng (#512)

### 🐛 Bug Fixes

- **Floating panel settings UX and positioning preview**: Moved the default edge distance margin setting to only display under Floating panel mode, and updated the description across all 10 locales. Also fixed an issue where adjusting default margin/position settings failed to update the panel position in real-time. (#519)
- **Fixed ChatGPT outline display and navigation issues**: Resolved cases where the outline was incomplete or clicks failed to navigate to the message in long chats, and fixed routing issues where switching conversations caused the outline to lag, display incorrect entries, or show empty headings. (#402)
- **Resolved ChatGPT export duplication, scrambling, and truncation issues in long conversations**: Re-engineered the export process to handle virtualization, ensuring all turns are fully loaded, ordered correctly, and deduplicated without missing segments or repeating messages.
- **AI Studio export missed turns and could loop in long conversations**: Rewrote the export collector to iterate the DOM-resident `ms-chat-turn` list directly so every user prompt and assistant reply (including attachments and the separate "thoughts" turn) is captured in a single pass.
- **Fixed conversation title missing or wrong on shared pages across 12 sites**: Added `isSharePage()` detection and page-heading fallbacks so the browser tab title and export Markdown heading work correctly on shared (non-owned) conversation pages.

---

## [1.0.50][1.0.50] - 2026-05-15

### 🐛 Bug Fixes

- Fixed page-width and user-question-width adjustments not working or misaligned on DeepSeek, Kimi, and Qianwen
- Fixed code and math in Qianwen user messages not rendering correctly
- Fixed clean mode not hiding new promotional banners on ChatGLM, Ima, and Kimi
- Fixed code blocks displaying with inconsistent widths when page-width adjustment is enabled on ChatGLM
- Fixed the `Alt+/` shortcut reporting "model selector not found" on AI Studio
- Fixed the outline only showing nearby messages in long conversations on AI Studio and ChatGPT
- Fixed the copy button disappearing when scrolling inside a code block in user messages
- Fixed code blocks being hard to distinguish from the message bubble background on some sites (Kimi, DeepSeek, etc.)
- Fixed the circular theme-switch animation not appearing on ChatGPT

---

## [1.0.49][1.0.49] - 2026-05-13

### 🐛 Bug Fixes

- **Windows UI font regression after the macOS CJK fallback fix**: Restored `system-ui` priority on Windows and other non-macOS platforms while keeping CJK fonts before `system-ui` on macOS. Also removed Arial/Roboto local aliases from the Inter fallback so environments without bundled Inter fall back to the native system UI font instead of mixing unrelated fonts. (#489 regression, #491)
- **macOS CJK font appears too thin (PingFang SC)**: Changed the macOS CJK font preference from `PingFang SC` to `Hiragino Sans SC` (with PingFang SC as fallback). Hiragino Sans SC has heavier strokes that render more legibly at normal weight on macOS.

---

## [1.0.48][1.0.48]

### 🐛 Bug Fixes

- **Settings About page store icons shrink when platform name wraps**: Added `flex-shrink: 0` to store icon SVGs so they maintain consistent size regardless of the platform name's length in the "Love Ophel?" rating section. Also shortened the German `edgeAddons` label from `"Microsoft Edge Add-on"` to `"Edge Add-on"` to match other locales and prevent unnecessary wrapping.
- **Gemini strips code indentation in user query Markdown**: Fixed `extractUserQueryMarkdown` trimming all leading whitespace from each `query-text-line`, which removed meaningful code indentation. Now uses dedent logic to strip only the wrapper spaces Gemini adds, preserving relative indentation inside code blocks.
- **ChatGPT model lock fails to detect model in non-English locales**: Fixed an infinite switch loop where the keyword (e.g. `think`) matched the English menu item slug (`gpt-5-5-thinking`) but not the localized pill label (`思考`). The adapter now retains the last known model slug after the menu closes, so the lock check passes regardless of display language.
- **ChatGPT model lock broken after site redesign**: The 2025 ChatGPT redesign removed the header model-switcher button. Updated the adapter to target the new Composer area Pill button (`__composer-pill`), fix menu item detection (`menuitemradio` role + `data-testid^=model-switcher-`), and extract model name from the pill's `span.truncate` text node. Removed ~90 lines of now-obsolete state-caching code specific to the old two-step header interaction.
- **User query code blocks wrap too early near the copy button**: Fixed the user query Markdown code copy button participating in code text layout and reducing the first line's available width. The button now overlays the code block without forcing premature line wraps.
- **Gemini font reverts to Times New Roman when using code blocks**: Fixed font regression on Gemini when user messages contain backticks or code blocks. The injected markdown container now explicitly applies `font-family` and forced inline `background`/`color` styles to override Angular's component-scoped CSS rules, preserving Google Sans/Roboto font. Primarily affects Firefox/Zen Browser users. (#474)
- **User query bubble background overridden by site theme**: Fixed native theme sync on ChatGPT, Kimi, and Gemini incorrectly applying theme colors to the user message bubble background. User bubbles now retain their original platform colors when theme sync is enabled.
- **Syntax highlighting broken in user query code blocks**: Fixed hljs token colors (keywords, strings, comments, etc.) being overridden by site CSS on some platforms.
- **CJK font falls back to Hiragino (Japanese glyphs) on macOS in English locale**: Fixed the font-family stack across all UI surfaces placing `system-ui`/`BlinkMacSystemFont` before explicit CJK fonts. Blink's CJK fallback logic would select Hiragino instead of PingFang SC on English-locale macOS, causing mixed glyph shapes and inconsistent character metrics within the same text. CJK fonts (`PingFang SC`, `Hiragino Sans SC`, etc.) are now declared before `system-ui` to ensure correct Simplified Chinese rendering. (#486)

---

## [1.0.47][1.0.47]

### ✨ Improvements

- **Gemini Markdown Bold Fix now defaults to off**: The "Markdown Bold Fix" toggle for Gemini is now disabled by default. It can still be enabled in Settings → Site Settings → Gemini.
- **Panel state remembered in auto-snap mode**: Both floating and auto-snap modes now remember whether the panel was open or closed across page refreshes.

### 🐛 Bug Fixes

- **Claude reply notifications repeating endlessly**: Fixed notifications firing repeatedly after a reply was completed on Claude.ai. (#470)
- **Yuanbao theme sync broken**: Fixed theme detection failing on Yuanbao after they changed their dark mode implementation.
- **Drag-to-sort broken on Yuanbao**: Fixed tab order, quick button, and prompt drag sorting failing on Yuanbao.

---

## [1.0.46][1.0.46]

### 🐛 Bug Fixes

- **Gemini source tooltips broken after Markdown fix**: Fixed source/citation tooltip chips disappearing in Gemini when the Markdown bold fix was enabled. The fixer was rewriting paragraph `innerHTML`, destroying Gemini's native event handlers for source tooltips. Affected paragraphs that contained citation chips are now skipped. (#468)

---

## [1.0.45][1.0.45]

### ✨ Improvements

- **Max page width raised to 99%**: The maximum percentage for page width and user query width is raised from 94% to 99%. (#447)
- **Narrow screen auto-adaptation**: On narrow screens like mobile, percentage-width mode automatically expands to 95% to prevent content from being too narrow. (#447)
- **Auto-hide quick buttons when panel opens**: When the toggle is on, the quick button group auto-collapses when the panel opens and restores when it closes, keeping the interface cleaner.
- **Quick button settings layout improvement**: The "Hide" toggle and "Opacity" control are grouped separately above the button ordering list, making them easier to find.

### 🐛 Bug Fixes

- **Panel position drift on zoom**: Fixed the quick button group and main panel gradually drifting to the center of the screen after using trackpad or browser zoom shortcuts. (#458)
- **Quick button settings lost on refresh**: Fixed some settings being reset after saving and refreshing the page.
- **Untranslated UI strings**: Fixed some dialogs and tooltips showing Chinese text in Russian, English, German, and 10 other languages.
- **Korean/CJK text rendering broken**: Fixed Korean and other CJK characters appearing as boxes or garbled text in the panel for Windows users. (Thanks @Apious #432)
- **DeepSeek page width**: Aligned AI reply width with the input box width.

---

## [1.0.44][1.0.44]

### ✨ Improvements

- **WebDAV provider quick presets**: Added server address presets for popular services including Jianguoyun (NutStore), InfiniCloud, Nextcloud, Synology, and Seafile — click to fill in, no manual lookup needed.
- **Backup action area redesign**: Regrouped buttons for Test Connection, Save Config, Backup Now, and Restore Backup with clearer visual hierarchy.
- **Backup file list style improvement**: File names now use a scrollable horizontal layout to avoid truncation; Restore and Delete buttons are in separate columns for clearer targeting.
- **Settings page description improvements**: Rewrote descriptions for word count, Firefox shortcut notes, and AI Studio model sync for greater accuracy.
- **Reading history default retention reduced to 3 days**: Reduced from 7 days to 3 days to save local storage; existing data is not affected.
- **Send shortcut setting moved to Prompts panel**: The "Send Shortcut" option moved from general settings to the Prompts tab, grouping it with prompt-related features.
- **Global shortcut default changed to Alt+O**: Avoids conflict with Chrome's built-in "Open Gemini" shortcut; displayed as `⌥O` on Mac.
- **ChatGPT bold fix disabled by default**: Reduces interference with ChatGPT's native page styles; can be enabled manually when needed.

### 🐛 Bug Fixes

- **WebDAV backup list parsing compatibility**: Fixed inability to read cloud backup file lists when some WebDAV providers (e.g. pCloud) return XML with namespace prefixes.
- **WebDAV operation interrupted after first authorization**: Fixed the original operation (backup, restore, or test connection) not resuming after confirming the authorization dialog on first WebDAV use.
- **Doubao conversation delete confirmation broken**: Adapted to Doubao's new page structure; fixed the delete confirmation dialog not triggering correctly (also fixed for Traditional Chinese UI).
- **Quick button initialization position jump**: Fixed the visual jump of quick buttons sliding down from the top to their target position on page refresh.

### ℹ️ Notes

- Existing users' global shortcuts will not change automatically. To use `Alt+O`, please update it manually in your browser's shortcut settings.

---

## [1.0.43][1.0.43]

### 🚀 New Features

- **Panel mode toggle shortcut**: Added `Alt+M` (Mac: `⌥M`) shortcut to switch between Auto-Snap and Floating modes with one key.

### ✨ Improvements

- **More visible toast messages**: Toast notifications are now clearer across all themes (including dark mode), long text is auto-truncated, and the system "Reduce Motion" setting is respected.
- **Anchor button click animation**: Added a light spring animation when clicking anchor buttons in the main panel footer and floating quick buttons for more responsive feedback.

### 🐛 Bug Fixes

- **Tooltip lingering after tab switch**: Fixed tooltips appearing unexpectedly when switching away and back to the browser tab during a hover-triggered countdown.
- **Horizontal image carousel blocked**: Fixed horizontal image carousels on ChatGPT and similar pages being unable to swipe left/right when "Prevent Auto-Scroll" was enabled.

---

## [1.0.42][1.0.42]

### ⚠️ Breaking Changes

- **Double-click title bar behavior changed**: The double-click action on the panel title bar changed from "Toggle Privacy Mode" to "Quick switch panel display mode (Floating ↔ Auto-Snap)".

### ✨ Improvements

- **Double-click title bar to switch panel mode**: Double-click the panel's top title bar (Logo or brand name area) to quickly switch between Floating and Auto-Snap modes without entering settings.
- **Hover on Logo/brand name to show advanced guide**: Moving the mouse over the panel's Logo or Ophel brand name automatically shows the advanced shortcut guide (MagicCodex), which closes when the mouse leaves.
- **Overall UI refinement**: Numerous UI detail improvements.
- **Community links in settings page**: Added store rating, GitHub, Ko-fi, and Discord quick links in the bottom-left corner, with theme and language switching integrated.
- **About page visual polish**: Comprehensive refinement of buttons, headings, navigation, and theme cards.
- **Feature tip tour**: Added feature hint bubbles to the panel and outline tabs to help discover hidden functionality.
- **Panel tab icons slightly enlarged**: Outline, conversation, and prompt icons enlarged from 14px to 16px for better clarity.

### 🐛 Bug Fixes

- **Update notification showing repeatedly**: Fixed the "plugin updated" dialog reappearing shortly after being closed.
- **Settings slider reset not persisting**: Fixed "Restore Default" taking effect immediately but reverting to old values after page refresh.
- **Panel briefly flashing default light theme on refresh**: Fixed panels briefly flashing to the default appearance before switching back to the user's theme on fast-loading sites like Gemini.

---

## [1.0.41][1.0.41]

### ✨ Improvements

- **"Tips & Tricks" category in global search**: Type `tip:` in global search to quickly filter all feature tips; a dedicated tab makes tips easy to discover and review.
- **Fuzzy search button active state visual improvement**: When fuzzy search is enabled, the button shows themed text + bold + solid themed border + light background highlight, clearly indicating the active state with automatic adaptation for dark/light and custom themes.

### 🐛 Bug Fixes

- **Search syntax example clicks not working**: Fixed clicking syntax examples (e.g. `type:outline`, `date:7d`) in global search only closing the overlay without inserting into the input.
- **Toast blocked by backdrop-filter**: Fixed toast notifications being blocked and blurred by the backdrop-filter used in global search and the settings page. Moved the mount point from `document.body` to the top-level Shadow DOM container to avoid stacking context isolation.
- **AI Studio adapted to new sidebar**: Updated adapter for AI Studio's new sidebar structure.

---

## [1.0.40][1.0.40]

### ✨ Improvements

- **Outline scroll sync performance**: When scrolling the conversation page, outline highlight indicator switched from full React re-render to direct DOM classList operations — only 2 DOM operations per scroll, eliminating useless reconciles across 1000+ OutlineNodeView components. (#397)
- **MutationObserver scope narrowed**: Outline auto-update MutationObserver scope narrowed from `document.body` to the AI reply container level, reducing callbacks triggered by unrelated DOM changes. (#395)
- **treeKey hash compression**: Outline tree keys now use djb2 hash algorithm, compressing long keys to 8-character hex strings, improving string comparison efficiency for large numbers of headings. (#395)

### 🐛 Bug Fixes

- **Sibling headings with same text overwriting collapse state**: Fixed two sibling headings with identical text (e.g. two `## Summary`) overwriting each other's collapse/expand state; key generation now prioritizes node ID. (#395)
- **Outline fallback refresh race condition**: Fixed the fallback timer forcing a tree rebuild after treeKey had already updated naturally, preventing unnecessary resets of user collapse state. (#395)
- **Outline missing refresh on tab switch**: Fixed outline refresh being lost when the outline tab was in the background during AI generation completion; automatically refreshes when switching back to the outline tab. (#395)
- **Panel mode switch flash**: Fixed panel flashing on the left side of the page for one frame when switching from floating mode to edge-snap mode. (#398)
- **Accidental quick button drag**: Raised the long-press drag threshold from 150ms to 220ms to reduce accidental drag triggers on quick clicks.
- **Position jump on floating mode switch**: Panel no longer resets to `defaultEdgeDistance` when switching to floating mode from settings; it stays in place. `defaultEdgeDistance` is now only used as the initial position on page refresh.
- **Panel not retracting after closing settings/search in snap mode**: Fixed settings modal and global search being rendered inside Shadow DOM causing MutationObserver to miss their close events; unified overlay detection scope and synced panel hover state on close.
- **No preview when switching to snap mode from settings**: Panel now immediately snaps/retracts as a preview when switching to edge-snap mode from settings, instead of staying expanded due to detecting the settings modal still open.

---

## [1.0.39][1.0.39]

### ✨ Improvements

- **Panel mode simplified**: Panel behavior settings simplified to two modes (Floating / Edge Snap), more intuitive without needing separate toggles.
- **One-click mode switch in panel header**: Added a pin/snap toggle button in the header for quick mode switching without entering settings.
- **Panel header streamlined**: Removed infrequently used buttons from the header for a cleaner look.
- **Title bar hover tips**: Random usage tips shown when hovering the panel title bar to help discover hidden features.
- **Navigation buttons always visible in edge-snap mode**: Scroll-to-top/bottom and anchor quick buttons no longer hide when panel is not overlapping them.
- **Conversation list performance**: Large numbers of conversations under a folder no longer cause lag; progressive loading implemented. (#369)
- **Global search performance**: Reduced redundant re-rendering of search results for smoother search experience.
- **Userscript load speed improved**: Significantly faster userscript loading after page refresh.
- **Theme adaptation refined**: Native theme now only colors the sidebar, no longer affecting the main content area of AI platforms.
- **Bundled Inter font**: Extension version bundles Inter Variable font for improved typography.

### 🐛 Bug Fixes

- **Permissions management page restored**: Fixed permissions page stuck in loading state with unresponsive "Allow" button. Root cause was `chrome.notifications` API lacking optional permission guard causing Service Worker initialization failure; also changed Options page permission requests to call `chrome.permissions.request()` directly instead of routing through Service Worker. (#384)
- Fixed scrollbar flashing, position jumps, and other interaction issues when switching panel modes.
- Fixed left-side snap animation delay; behavior is now unified on both left and right sides.
- Fixed double-clicking the title causing the panel to accidentally leave snap state.
- Fixed several memory leaks (animation frames and timers not cleaned up).
- Fixed Korean characters appearing as boxes in userscript. (#373)
- Fixed position drift and icon issues after quick button liquid collapse.
- Fixed slider max value label in settings page being displaced below the "Restore Default" button.

## [1.0.38][1.0.38]

### ✨ Improvements

- **Zen Mode and Clean Mode split**: The original "Zen Mode" is now split into "Zen Mode" (hides sidebar and navigation) and "Clean Mode" (hides disclaimers, ads, and other redundant elements) as two independent settings. Clean Mode is enabled by default; Zen Mode automatically includes the clean effect when enabled. (#365)
- **Notification click to foreground**: Desktop notifications for completed AI generation in the browser extension now support clicking to jump directly to the corresponding tab and focus the window, matching userscript behavior. (#359)

### 🐛 Bug Fixes

- **Firefox outline panel scroll bounce**: Fixed the outline panel jumping back to the active item position when scrolling in Firefox (including Zen Browser); debouncing the wheel event to pause auto-positioning. (#360)
- **ChatGPT reading position jumping to bottom after restore**: Fixed reading progress being successfully restored on page refresh but then immediately pulled to the bottom by ChatGPT's auto-scroll. Added a DOM attribute-based position lock mechanism for synchronous cross-world communication, replacing the race-prone async postMessage approach; introduced an adaptive timeout strategy (2-second idle release, 15-second max) with support for outline clicks and anchor jumps during the lock period.
- **macOS ghost pass-through restored**: Fixed the panel occasionally not entering the low-interference ghost pass-through state on macOS when holding the Command key, reducing obstruction of page content and click operations.

### 📝 Documentation

- **User docs fully rewritten**: All user guides rewritten in Chinese and English, covering Quick Start, Panel Overview, Quick Buttons, Smart Outline, Conversation Management, Prompt Library, Enhancement Features, Appearance Themes, Backup & Sync, Shortcuts, and FAQ — more complete and easier to follow.

## [1.0.37][1.0.37]

### ✨ Improvements

- **Main panel and quick button style overhaul**: Overall visual refresh of the main panel and quick buttons, further unifying hierarchy, spacing, and hover interactions for a lighter feel.
- **Quick button ghost pass-through**: Quick buttons enter a low-interference "ghost state" when idle and support mouse event pass-through to the underlying page, reducing obstruction of site content and operations.

## [1.0.36][1.0.36]

### ✨ Improvements

- **Quick button experience upgrade**: Integrated "Zen Mode" and "Global Settings" into the outer quick group with defaults enabled; redesigned intelligent grouping — feature toggles at top, navigation actions fixed at bottom with a separator.
- **Zen Mode immersive icon animation**: When Zen Mode is enabled, the related icon in quick buttons seamlessly switches to the closed-eye state (EyeClosedIcon) with a minimalist 4-second breathing glow animation, providing visual feedback that matches the "immersive focus" mental model.
- **Native page color sync label clarified**: "Sync native page theme" labels unified as "Sync native page colors", clarifying that page light/dark mode always follows Ophel, and this toggle only additionally controls some native element colors; descriptions updated in all 10 languages to reduce confusion.
- **Zen Mode exit button visual overhaul**: Exit button redesigned as a top-centered floating glassmorphism capsule with smooth entrance animation that seamlessly adapts to the global theme system.
- **Global Toast notification upgrade**: Replaced heavy gradient color blocks with a premium frosted glass card style; built-in smart avoidance mechanism automatically moves down when Zen Mode is active to prevent overlap.
- **Watermark removal indicator repositioned**: The loading indicator during Gemini image watermark removal moved to the bottom-right corner of the image, reducing obstruction of the top-right action buttons and image content.
- **Zen Mode site adaptation and exit entry improved**: Unified Zen Mode configuration across sites, adding default hidden elements for more AI sites; enabling it directly hides sidebar, disclaimers, and distraction areas, with a fixed floating "Exit Zen Mode" entry at the top level of the page.
- **Zen Mode shortcut and collapsed state compatibility**: Added "Toggle Zen Mode" in "Settings → Shortcuts → Interaction Controls" with default shortcut `Ctrl + Shift + Z`; also improved Zen Mode layout behavior on Kimi and other sites with collapsed sidebars.
- **Qwen Studio site name unified**: The display name of `chat.qwen.ai` unified to `Qwen Studio` across adapter display names, settings items, conversation hints, README, and issue templates.

### 🐛 Bug Fixes

- **AI Studio theme fallback conflict**: Fixed AI Studio applying a generic fallback on top of already-completed native theme switching when "Sync native page colors" was enabled, causing theme class conflicts and style corruption.
- **System theme preference lost on refresh for multiple sites**: Fixed DeepSeek, Qwen Studio, and ChatGLM reverting panel theme state to `light` on page refresh after switching to "Follow System" via Ophel, even though the `system` preference had been written to the site.
- **Zen Mode component i18n disconnect**: Fixed the static-injected exit button text not updating when switching plugin language after Zen Mode was enabled.
- **Userscript Gemini inline image watermark removal positioning fix**: For generated images on Gemini `/app` and `/share` pages that only have `blob:` / `data:` URLs, the watermark removal process now validates both `48px` and `96px` watermark candidates and their adjacent positions, only using a result when confirmed to improve quality.
- **Userscript inline image result reuse**: Auto-display, preview zoom, copy, and download for the same Gemini inline image now reuse the same watermark-removed result to reduce inconsistency across different entry points.

## [1.0.35][1.0.35]

### 🚀 New Features

- **Native page theme sync toggle**: Added "Sync Native Page Theme" toggle in "Appearance & Theme" to independently control whether Ophel theme changes also update the current site's light/dark mode and native colors; also added to global search index for direct navigation.

### ✨ Improvements

- **Gemini user query image export**: Exported conversations now include images uploaded in Gemini user queries, preventing export results that only contain text prompts with missing reference images.

### 🐛 Bug Fixes

- **ChatGPT thinking mode completion timing**: Introduced per-round completion detection logic for ChatGPT `thinking_effort` requests; normal replies continue using network monitoring, while standard/advanced thinking waits for the page to actually enter and exit the generating state before signaling completion, avoiding false "conversation complete" detection during the `stream_handoff` phase. (#343)
- **Doubao conversation sync restored**: Adapted to Doubao's new sidebar DOM structure, restoring conversation list recognition, current conversation location, and new conversation entry sync, reducing sidebar feature failures caused by the official page update. (#342)
- **Doubao outline and export structure adapted**: Switched to Doubao's new chat message area DOM, restoring outline extraction, latest reply extraction, and conversation export functions, preventing empty outlines or missing export content after the official update. (#342)
- **Gemini image Markdown export restored**: Compatible with Gemini's new generated image structure, correctly preserving generated images in replies when exporting Markdown, no longer losing images due to wrapper changes or temporary `blob:` URLs. (#339)
- **Gemini watermark removal compatible with new image components**: Watermark removal now supports Gemini's new generated image component structure, compatible with new image cards, copy buttons, and "Download full size image" buttons.
- **Gemini conversation image watermark misidentification fix**: Adjusted Gemini watermark size detection logic to prioritize `48px` watermark config when preview image source is detected on `/app` conversation pages. (#335)
- **Extension update notification z-index fix**: Raised the z-index of the "plugin updated" notification card to prevent it from being covered when the panel or quick overlays are open.
- **Grok user query width alignment fix**: Fixed Grok user query bubbles being incorrectly centered instead of right-aligned after enabling "User Query Width".
- **Grok content area width abnormal shrinkage**: Fixed `--content-max-width` being applied redundantly on nested containers during Grok page width adjustment, causing the latest conversation content to be noticeably narrower than older messages.

## [1.0.34][1.0.34]

### 🐛 Bug Fixes

- **Firefox idle callback compatibility**: Fixed errors in Firefox caused by calling `requestIdleCallback` / `cancelIdleCallback` without the `window` context, preventing `TypeError` during outline scroll sync.
- **Theme sync hydration race condition**: Delayed theme callback registration and theme listener startup to ensure theme state writes only happen after settings hydration is complete, reducing the risk of disclaimer dialogs reappearing or settings being overwritten by defaults on Firefox after switching to dark or "Follow System" mode. (#333)

## [1.0.33][1.0.33]

### 🐛 Bug Fixes

- **Site width toggle not working**: Fixed the "Enable Page Width" and "Enable User Query Width" toggles not opening for ChatGPT, Claude, and other sites in "Site Settings". Width config normalization now preserves already-saved site keys, preventing saved configs for sites not in the default table from being accidentally overwritten. (#330)

## [1.0.32][1.0.32]

### 🐛 Bug Fixes

- **Userscript settings reverting to defaults**: Fixed userscript resetting the entire config to defaults whenever any setting was changed after a page refresh; tightened `settings-store` preview state and hydration persistence timing to prevent temporary state from overwriting saved settings.
- **Userscript legacy settings format compatibility**: Added compatibility for old userscript versions that stored the raw `settings` object directly in GM storage; upgrades now automatically wrap it in the structure required by Zustand `persist`, reducing settings failures caused by the old data format.
- **Disclaimer false-positive fix**: Disclaimer dialog now waits for settings hydration to complete before evaluating display conditions, preventing userscript from incorrectly judging "not agreed" before settings are loaded and showing the dialog repeatedly.

## [1.0.31][1.0.31]

### ✨ Improvements

- **Doubao page width sync**: Page width control now also covers `--content-max-width` related containers and variables, fixing the bottom input box not changing when adjusting page width.
- **Quick button group position memory**: The position of the quick button group after dragging is now automatically saved and restored after page refresh, reducing the need to reposition on every page visit. (#293, #3)
- **Quick button settings structure consolidation**: Quick button order, opacity, toolbox menu, floating toolbar state, and position are unified under `settings.quickButtons`, with compatibility for old configs scattered at the top level and old backup files.
- **Layout settings converted to sliders**: Page width, user query width, default margin, panel width, panel height, and snap trigger distance now use slider controls with real-time value display, reducing input complexity.
- **Width config unified to percentage**: Page width and user query width now use `%` config exclusively, with quick preset buttons removed from the bottom; default value restore entry added for consistent settings UX.
- **Legacy width config auto-migration**: Old `px` width data from previous versions is automatically converted and migrated to the new percentage config after upgrading.

### 🐛 Bug Fixes

- **Doubao native theme cleanup**: Removed native theme override style injection for Doubao to avoid continued reliance on the separately maintained theme adaptation file.
- **Quick button group drift on zoom**: Improved positioning logic when the browser window is zoomed or resized; quick buttons now better maintain their relative position, reducing cases where they end up in the center of the page.
- **Slider preview state lingering**: Fixed temporary preview values persisting when switching pages or closing the panel while dragging a slider in settings; unsubmitted preview states are now cleaned up when the component unmounts.

## [1.0.30][1.0.30]

### 🚀 New Features

- Theme switching now also affects the native site (partial support, continuously improving)

### ✨ Improvements

- Improved quick button background effect (glassmorphism transparency)

## [1.0.29][1.0.29]

### ✨ Improvements

- **Userscript bundle size reduction**: Userscript build now loads `react` and `react-dom` via CDN, and splits localization strings into external JSON resources, significantly reducing `ophel.user.js` bundle size, resolving Greasy Fork sync failures due to script length, without affecting the browser extension build.
- **Userscript i18n load chain optimized**: Userscript now prioritizes initializing the current language resource on startup and automatically refreshes UI text when the language is changed, ensuring stable first-screen loading and switching experience with external language packs.

### 🐛 Bug Fixes

- **Theme switch animation origin fix**: Fixed theme switch animation in quick buttons always starting from the top-right corner of the page; theme switching in both quick buttons and main panel now consistently radiates from the triggering button's position.

## [1.0.28][1.0.28]

### 🚀 New Features

- **AI reply Mermaid fallback rendering**: Added Mermaid code block detection and rendering for sites without native support, with code/diagram toggle, zoom, fullscreen, and PNG download. (#285)

### ✨ Improvements

- **KaTeX font size reduction**: Extension bundle now only includes `.woff2` fonts, reducing bundle size while maintaining Firefox compatibility.
- **Mermaid toolbar experience**: Improved button icons, page and fullscreen viewing experience.
- **Panel and outline icon refresh**: Upgraded Sparkle icon in panel header/collapsed entry and "Show user queries only" button in outline panel to more consistent SVG icons, with minor button size and hierarchy adjustments for better visibility in dark and light themes.
- **Prompt icon system improved**: Redrawn prompt-related icons with a separate icon for the prompt queue, reducing visual confusion between different entry points.
- **UI improvements**: Improved icon display and adjusted About page supported platforms section and related feature descriptions for better visual consistency and readability.
- **Extension update notification improved**: When the browser extension detects a new version, a custom Ophel refresh notification card now appears at the bottom-right corner of the page, clearly indicating "Plugin Updated" with a one-click refresh entry, reducing confusion when users continue in old context after an update.

### 🐛 Bug Fixes

- **Gemini Enterprise export noise cleanup**: Cleaned up unexpected noise content (extra style and status text) appearing in some Gemini Enterprise export results, improving output consistency and readability.
- **Input focus stealing on native sites**: Fixed an issue where Ophel could steal input focus on native sites like ChatGPT in Firefox, causing the first character typed in the outline search box to lose focus and prevent continuous input. (#304)
- **Unified focus protection**: Unified input focus protection logic across Settings, Global Search, Prompt Queue, and the main panel, while preserving local keyboard interactions (`Enter`, `Escape`, etc.) inside queue and modal dialogs.
- **Duplicate update notification**: Fixed an issue where after extension updates, multiple notifications appeared simultaneously (Ophel's own notification, a fallback notice, and Plasmo's default "Context Invalidated, Press to Reload"), consolidated into a single update notification card.

## [1.0.27][1.0.27]

### 🚀 New Features

- **User query math formula rendering**: User query Markdown rendering now supports detecting and displaying LaTeX math formulas (inline and block formulas). (#299)

### ✨ Improvements

- **Export progress notification enhanced**: Unified improved export start toast text clearly reminding "please do not operate the current page during export", with slightly longer display time; synced in 10 languages to reduce accidental operations during long AI Studio and DeepSeek conversation exports.
- **Markdown export header typography improved**: Adjusted spacing structure between the title and metadata block at the top of exported documents for better first-screen readability.

### 🐛 Bug Fixes

- **AI Studio virtual scroll export misalignment**: Refactored round pairing and ordering logic for AI Studio exports during virtual scrolling, fixing user queries, thinking content, and AI replies being misaligned or stacked at the bottom of the document in long conversations.
- **AI Studio export missing content and format issues**: Fixed empty off-screen replies, only exporting thinking without body, truncated user queries, and incomplete extraction of lists, quotes, inline code, code blocks, Markdown, and formulas during virtual scrolling.
- **Export title polluted by tab renaming**: Fixed AI Studio export document title incorrectly using the browser tab title rewritten by the extension, now prioritizing the original conversation title; also added protection for Grok and the general export pipeline to avoid being overwritten by the current page title.

## [1.0.26][1.0.26]

### 🚀 New Features

- **Gemini Voyager incremental import**: Added "Import from Gemini Voyager" in data management, flattening Voyager folder structures into path names and incrementally merging into the current Gemini account for easy migration from Voyager. (#287)

### ✨ Improvements

- **Multi-line block formula delimiter format**: Adjusted block-level LaTeX wrapping rules so multi-line formulas use newline-wrapped `$$` delimiters when exporting Markdown, reducing adhesion to body text; double-click copy formula base delimiter logic also synchronized. (#296)

### 🐛 Bug Fixes

- **DeepSeek page width sync**: Adjusted `chat.deepseek.com` page width control logic to unify the message area and bottom input box under the same `--message-list-max-width` variable, so the input box matches the message area when page width is expanded. (#281)
- **Claude outline and scroll navigation broken**: Compatible with Claude's new chat scroll container structure, fixing empty outline extraction and broken "go to top / go to bottom / return to anchor" navigation based on scroll container. (#291)
- **Gemini formula copy losing closing parenthesis**: Fixed double-clicking to copy LaTeX formulas on Gemini incorrectly removing `)` at the end of formulas; export pipeline not affected. (#292)
- **Markdown export format fix**: Improved general `htmlToMarkdown()` conversion logic, fixing code block language titles being merged with content, code content being flattened to one line, and multi-level list first-level indent being lost when exporting/copying Markdown on ChatGPT and similar sites. (#296)

## [1.0.25][1.0.25]

### 🚀 New Features

- **Yuanbao site support**: Added initial compatibility for `yuanbao.tencent.com`. (#279)

### 🐛 Bug Fixes

- **Settings modal input focus protection**: Changed keyboard event capture interception for input controls in the settings modal to apply to all sites universally, fixing focus being stolen by native input boxes on some sites in Firefox environments in settings items like "Page Width Control".

## [1.0.24][1.0.24]

### 🚀 New Features

- **Tencent ima site support**: Added initial compatibility for `ima.qq.com`. (#275)

### 🐛 Bug Fixes

- **QwenAI international version width control**: Fixed "Page Width" and "User Query Width" settings not taking effect on `chat.qwen.ai`, now correctly overriding conversation container and user bubble width styles.
- **DeepSeek width control**: Fixed page width control and user query width setting not taking effect on `chat.deepseek.com`, switched to overriding virtual list width variable and stable user message structure. (#281)

## [1.0.23][1.0.23]

### 🚀 New Features

- **QwenAI international version support**: Added initial compatibility for `www.qianwen.com`. (#240)

### 🐛 Bug Fixes

- **New conversation shortcut compatibility**: Fixed new conversation shortcut not working on macOS and some sites, and Doubao falling back to full page refresh.
- **Advanced model settings search i18n**: Fixed advanced model usage stats related settings titles not being localized in global search results.

## [1.0.22][1.0.22]

### ✨ Improvements

- **Userscript external resource publishing**: Changed userscript styles, notification sounds, and watermark base images to hashed external static resources distributed via a separate `userscript-assets` release channel, preventing repeated bundling of the same resources in every GitHub Release.
- **Tooltip capability consolidation**: Extracted a shared tooltip core, unifying styles, positioning, container selection, and hide timing between React panel and site injection scenarios, reducing duplicate implementations.
- **Streaming request monitoring precision**: Narrowed the generation request matching conditions for ChatGPT, Grok, Kimi, and ChatGLM to reduce misidentifying regular network requests as AI streaming replies.

### 🐛 Bug Fixes

- **Userscript resource loading stability**: Userscript now references stable external resource URLs, reducing publish risk from continued script size growth and providing a foundation for future versions to reuse unchanged resources.
- **Gemini My Stuff userscript compatibility**: Fixed "Open in New Tab" hover button icon not rendering on the Gemini "My Stuff" page in userscript environment due to CSP / Trusted Types restrictions.
- **Gemini My Stuff hover state lingering**: Fixed hover button and tooltip text still showing after clicking "Open in New Tab" and returning to the original page.
- **Gemini Usage panel userscript compatibility**: Fixed the advanced model Usage stats panel continuously erroring on the Gemini page in userscript environment due to Trusted Types blocking `innerHTML`.
- **Gemini user query rendering userscript compatibility**: Fixed Gemini user query Markdown rendering erroring in userscript environment due to Trusted Types blocking direct `innerHTML` assignment.
- **Gemini Enterprise Shadow DOM compatibility**: Fixed user query Markdown preview failing in Shadow DOM scenario and advanced model Usage stats panel mounting issues causing missing styles and text appearing in the input area.
- **Single-line Markdown user query rendering**: Relaxed user query Markdown detection to support single-line quotes, headings, lists, bold, inline code, and links triggering rendering normally.
- **ThemeManager global singleton reuse**: Fixed `App` and core modules creating duplicate `ThemeManager` instances on page refresh, causing theme state competition and `[App] Global ThemeManager not found, creating fallback instance` warnings in console.
- **Gemini refresh false positive completion notification**: Fixed Gemini standard and Gemini Enterprise occasionally incorrectly judging "AI generation complete" and showing completion notifications and playing sounds on page refresh.
- **ChatGPT model lock compatible with new page**: Adapted to ChatGPT's new model selection menu, fixing the model lock repeatedly opening/closing the model dialog, old model names being mistakenly identified as the current model, and model name in tab title being unstable on the new page.
- **DeepSeek deep thinking export and outline extraction**: Fixed outline, copy Markdown, and export Markdown incorrectly extracting thinking chain content when DeepSeek deep thinking is enabled; export results now respect the "Include thinking chain in export" setting.
- **DeepSeek share conversation export**: Fixed `chat.deepseek.com/share/*` share page export showing "Please open a conversation to export" error, now directly recognizing share conversations and completing export.
- **DeepSeek virtual scroll outline out of order**: Fixed AI reply headings occasionally being sorted before their corresponding user queries in DeepSeek long conversation virtual scroll scenarios.

## [1.0.21][1.0.21]

### 🚀 New Features

- **Advanced model usage stats and local estimation**: Added local conversation counting and estimation panel for advanced models, with a history usage stats chart on the features page that can be viewed by site and hour, day, or month in counts or rough token estimates. (#103, #256) by @KanameMadoka520

### 🐛 Bug Fixes

- Fixed userscript failing to load due to a name change; rolled back script name
- Fixed DeepSeek virtual scroll causing missing outline and export format loss
- Fixed DeepSeek not refreshing after deletion and Doubao conversation deletion not syncing to the original site
- Fixed Doubao "Copy Latest Reply" having no content; upgraded multi-site "Copy Latest Reply" to Markdown extraction to preserve headings, bold, tables, formulas, and code blocks; compatible with DeepSeek / AI Studio virtual scroll and Gemini Enterprise Shadow DOM scenarios

## [1.0.20][1.0.20]

### 🚀 New Features

- **Gemini MyStuff open in new tab**: Added an "Open in New Tab" button to media cards on the Gemini "My Content" page, supporting direct jump to the original conversation location. (#185)

### ✨ Improvements

- **Shortcut cross-platform compatibility**:
  - Unified primary and secondary modifier key cross-platform semantics: Windows/Linux uses `Ctrl`/`Alt`, macOS uses `Command`/`Option`, improving consistency for multi-device shared configs.
  - Shortcut settings page and queue shortcut hints now uniformly display by physical key normalization; recording `Option + letter/number/common symbol` on macOS no longer shows abnormal display due to system special character input.
  - Fixed some shortcuts on macOS saving as `∂`, `†`, `¬` and other characters due to `Option` participating in special character input, causing display issues or unstable triggering.
  - Added compatibility migration for locally saved old shortcut configs, covering extension startup, settings page hydration, cross-page sync, and full settings replacement scenarios to reduce reconfiguration cost for existing users after upgrading.

## [1.0.19][1.0.19]

### 🚀 New Features

- **Qianwen (Tongyi Qianwen) site support**: Added initial compatibility for `www.qianwen.com`. (#189)
- **Prompt queue batch import**: Support pasting multiple items at once in the prompt queue, parsed as "split by line" or "custom delimiter" and batch-enqueued; the first item is sent immediately when AI is idle, remaining items auto-queue and send in sequence. (#223)

### ✨ Improvements

- **Completion notification enhanced**: Added 3 built-in notification sound presets with configurable play count and interval, automatically stopping repeated playback when the user returns to the page. (#228)
- **i18n text completed**: Completed missing and residual English text in German, Spanish, French, Japanese, Korean, Portuguese, and Russian, unifying multilingual display experience.

### 🐛 Bug Fixes

- Fixed unstable go-to-top, go-to-bottom, return-to-anchor, outline scroll follow, and highlight state on DeepSeek and Z.ai in some long conversations. (#241)
- Fixed Gemini page repeatedly resetting tab title to `Google Gemini` in the background, causing flickering conflicts with the auto-rename logic.
- Fixed shortcut conflict hint falling back to Chinese in non-Chinese languages due to empty text.
- Fixed Korean shortcut list missing `shortcutShowShortcuts` text.
- Fixed Spanish panel title still containing old brand name `Gemini Helper`.

## [1.0.18][1.0.18]

### 🚀 New Features

- **Z.ai site support**: Added initial compatibility for `chat.z.ai`. (#218)

### ✨ Improvements

- Temporarily hidden "Manual Anchor" settings and quick button to reduce user confusion
- Improved Gemini and AI Studio Markdown table rendering styles after enabling page width expansion
- Popup site support list aligned with adapters, quick access now shows all supported sites

### 🐛 Bug Fixes

- Limit user query image sizes when "User query Markdown rendering" is enabled. (#224) by @tjsky
- Fixed floating toolbar being pushed outside the visible area after dragging to the screen edge and then resizing the window. (#221)
- Fixed Grok conversation sync incorrectly treating command panel Actions as conversations
- Fixed Grok pin recognition logic to prevent all pinned/unpinned anomalies after sync

## [1.0.17][1.0.17]

### 🚀 New Features

- **ChatGLM site support**: Added initial compatibility for `chatglm.cn`.

### ✨ Improvements

- i18n improvement: "Inbox" internationalization adaptation

## [1.0.16][1.0.16]

### 🚀 New Features

- **Kimi site support (initial)**: Added complete initial site support for `www.kimi.com`

### ✨ Improvements

### 🐛 Bug Fixes

## [1.0.15][1.0.15]

### 🚀 New Features

- **Global search shortcut customizable**: Added `openGlobalSearch` configurable action, default key `Ctrl+K` (shown as `⌘K` on Mac), configurable in "Shortcuts → Interaction Controls".
- **Global search settings direct shortcut**: Added "Global Search Shortcut" setting in "Global Search → Search Matching" with a one-click jump to shortcut settings and highlight to the corresponding key row.
- **DeepSeek site support**: Added initial compatibility for `chat.deepseek.com`.

### ✨ Improvements

- **Dynamic trigger hint**: The trigger description at the top of the global search page changed from fixed text to dynamically assembled, reflecting the current user config (double Shift / custom key) in real time.
- **Delete shortcut scenario compatibility**: When user removes the global search shortcut, the trigger description automatically degrades to show available trigger methods; shows "Not set" if all are disabled.
- **Conversation sync result diagnostics enhanced**: After manual sync, new "scanned/added/updated" result hints are shown; clear guidance is provided when no conversations are detected in the sidebar; and update count calculation and metadata backfill write logic are corrected. by @joevalleyfield
- **DeepSeek conversation sync enhanced**: Added conversation rename sync, link and CID backfill updates, and pinned conversation recognition with support for distinguishing pinned/normal conversation groups.
- **DeepSeek generation state monitoring**: Integrated DeepSeek streaming generation request monitoring for more timely generation start/end state, more accurate tab state and completion notification pipeline.

### 🌍 Internationalization

- **10 language text completed**: Completed and synced `globalSearchTriggerHint` template text, `globalSearchTriggerDoubleShift`, and "Global Search Shortcut" jump item (title/description/button) key values in 10 languages.

### 🐛 Bug Fixes

- **Settings search missing items**: Added "Shortcuts", "Global Search", "Conversation sync delete" and other previously unsearchable config items to settings search, with support for finding by name and keywords.
- **Shortcut settings search stability**: Shortcut entry index now dynamically generated from metadata; no manual maintenance needed when adding/adjusting shortcuts in the future, reducing miss risk.
- **DeepSeek send button misidentification**: Fixed send button selector incorrectly matching the attachment button, with added fallback to simulate `Enter` / `Ctrl+Enter` when using send shortcut for better compatibility.
- **ChatGPT Projects export failure**: Fixed "Export Markdown / Copy Markdown" failing in Projects conversations with `Conversation not found` error because project conversations weren't synced to local index; now immediately supplements conversation metadata from the current page before exporting.

## [1.0.14][1.0.14]

### 🚀 New Features

- **Doubao (ByteDance) support**: Ophel now fully supports Doubao, ByteDance's AI assistant.

### 🐛 Bug Fixes

- **Backup restore data loss**: Fixed restored backup data being overwritten by empty data from open AI pages that still had old data in memory after restore. Now automatically notifies all open AI pages to refresh after successful restore and skips the first auto-sync to keep restored data clean.
- **Backup export/import data structure errors**: Fixed `lastUsedFolderId` and other auxiliary properties being lost on export, and a condition error preventing correct restoration of backups with 2+ conversations on import.
- **Reading history restore structure compatibility**: Fixed `readingHistory` being incorrectly wrapped as `{ readingHistory: ... }` during local import and WebDAV restore; now correctly restores as `{ history, lastCleanupRun }` to prevent reading history loss.
- **WebDAV restore status writeback fix**: Fixed `lastSyncStatus` remaining at `syncing` after successful download restore; now correctly writes back `lastSyncTime` and `lastSyncStatus: success`.
- **Gemini cross-browser import invisible conversations**: Upgraded Gemini conversation isolation from numeric `cid` (`/u/n`) to account email priority, with automatic migration from old data (numeric `cid` → email `cid`) on first Gemini open after upgrade, supporting `u/0` to `u/1` cross-browser import scenarios.
- **Import backup module load error**: Fixed `Cannot find module` error during dynamic import of the validation module in local import and WebDAV restore pipelines; switched to static import for stable availability in build artifacts.
- **Import failure diagnosis**: Added clear console error logs for import parse and write failures, with actual error message shown in Toast for easier issue identification.
- **Import confirm dialog and i18n text**: Improved "backup time/type" info display style in the import confirm dialog; added and completed "Type" and "Open AI pages will be refreshed" key values in 10 languages.

## [1.0.13][1.0.13] - 2026-03-02

### 🚀 New Features

- **Zen Mode**: Added Zen Mode setting to hide unnecessary page elements (such as model disclaimers at the bottom) for a purer conversation interface experience.

### 🐛 Bug Fixes

- **Gemini Enterprise prompt queue fix**: Fixed prompt queue on Gemini Enterprise after the page update — prompts were not being inserted into the native input box, incorrectly triggering the voice button causing "Could not recognize your speech" error.
  - Fixed global Enter key capture listener intercepting Enter events in the queue input box, causing content to be submitted without being inserted.
  - Fixed `findTextarea()` incorrectly matching the extension's own queue input (`gh-queue-input`) instead of the Gemini Enterprise ProseMirror editor.
  - Fixed submit button selector missing the "Send" label, unable to match the redesigned send button.
  - Fixed submission confirmation logic timing out and retrying due to editor placeholder "Continue asking" being mistaken for empty content.
- **WebDAV backup display fix**: Fixed backup list not showing on non-Jianguoyun WebDAV servers (e.g. Nextcloud, Synology, Aliyun Drive WebDAV) due to XML namespace prefix parsing failure.

## [1.0.12][1.0.12] - 2026-02-27

### 🚀 New Features

- **Prompt Queue**: A seamless new interaction experience that keeps your train of thought uninterrupted while AI is generating.

  - **Smart queue mechanism**: When entering prompts via the floating window, if AI is idle the prompt is sent immediately; if AI is generating, the prompt is automatically added to the floating queue and sent in sequence when AI is idle again.
  - **Immersive floating window (Ghost UI)**: Floats above the native input box providing a queue overview. Supports external invocation; double-clicking a prompt in the Prompts panel also uses this queue mechanism.
  - **Full management actions**: Supports one-click clear, delete, jump-send (force send), and displays an "Edit" button on hover before sending to support inline editing of multi-line long text.
  - **Highly customizable and adaptive**: Supports globally custom invocation shortcut (default `Alt+J`); the floating input box seamlessly expands width and height based on input content; bottom tip for closing guide.
  - **Deep infrastructure integration**: Global search (Double Shift) fully covers "Prompt Queue" settings; search and multilingual translation synchronized.

- **Prompt variable advanced usage**: Added default value and dropdown selection syntax support for prompt variables.

  - `{{variable:default_value}}`: Variable dialog pre-fills the default value on open for quick confirmation.
  - `{{variable:option1|option2|option3}}`: Variable dialog presents a dropdown selector for precise preset option selection.
  - Fully backward compatible with basic `{{variable}}` syntax; no need to modify existing prompts.

### 🐛 Bug Fixes

- **Prompt variables multilingual support**: Fixed prompt variables (`{{variable_name}}`) only supporting English letters and numbers; now fully supports Chinese, Japanese, Korean, Russian, and all languages and special characters.
- **Gemini Enterprise theme switch**: Fixed "Settings and Help" button not clickable due to Gemini Enterprise page update, which prevented theme-following-system switching.

## [1.0.11][1.0.11] - 2026-02-24

### New Features

- Added `Include thinking chain in export` toggle in export settings (enabled by default), supporting optional inclusion or exclusion of thinking chain content.
- Added export lifecycle capability: site adapters can implement pre-export preparation and post-export restoration, providing a unified extension point for future cross-site export enhancements.

### Improvements

- Gemini (standard) export now supports auto-expanding thinking chains in conversations and restoring original collapsed state and reading position after export.
- Gemini (standard) thinking chain export now presented as Markdown blockquote (`>`), clearly separated from the body and avoiding duplicate content.
- Global search settings retrieval now always uses the complete settings set for scoring, improving settings title hit rate in multilingual interfaces.
- Added `export-include-thoughts` settings index and title mapping to global search for direct location by name and keywords.
- Conversation list information density improved: title and tags now on the same line, preventing blank second-line placeholder for conversations without tags.
- Removed update time display from conversation list to prioritize title and tag information in the visible space.
- Multi-tag collapse enhanced: continues to show `+N` when tags exceed displayable count, with hover support to view full tag list (with tag colors and names).
- Narrow panel adaptation: automatically tightens tag display strategy at narrower widths to ensure title readability.
- Conversation action entry improved: right-side action buttons use lighter hover show/hide interaction to reduce interference with main information in default state.

### Bug Fixes

- Gemini (standard) outline extraction now filters `cdk-visually-hidden` auxiliary headings, fixing language-related hidden headings like "Gemini says" incorrectly appearing in the outline.
- Gemini (standard) export Markdown now cleans `cdk-visually-hidden` nodes before export to prevent auxiliary hidden headings from appearing in exported files.
- Added 10-language key values for `Include thinking chain in export` related text, fixing missing settings text in non-Chinese/English environments.

## [1.0.10][1.0.10] - 2026-02-15

### New Features

- Conversation management added "Cloud sync delete" capability, supporting batch trigger to also delete conversations from the site cloud after sync.
- Settings page sync delete text and capability description unified to a cross-site model for easier future expansion.
- Allow disabling double Shift global search shortcut.

### Improvements

- ChatGPT sync delete pipeline simplified and standardized reason codes, reducing redundant logic and debug branches.
- Claude organization ID parsing switched to environment-based routing with API fallback, improving plugin and script environment compatibility.
- Grok now uses API/UI dual-channel delete strategy; when cloud sync is enabled, page refreshes automatically after delete to keep the list consistent.

### Bug Fixes

- Fixed inaccurate remote failure count in conversation batch delete stats.
- Fixed Gemini / Gemini Enterprise UI delete flow stability issues, covering menu trigger, delete click, and completion state detection.
- Fixed Gemini Enterprise cloud delete success not removing local conversation in time.
- Fixed AI Studio cloud delete API instability causing rollback; switched to stable UI delete path.

## [1.0.9][1.0.9] - 2026-02-11

### 🚀 New Features

### ✨ Improvements

- Create/edit prompt dialog now disallows clicking overlay to close; retains button close and `Esc` close, preventing accidental close when releasing mouse outside the dialog after text selection.
- Category management dialog and "Rename category" input dialog unified to disallow overlay close for consistent interaction behavior.
- `ConfirmDialog` and `InputDialog` added `closeOnOverlayClick` config to control whether clicking overlay closes the dialog per scenario.
- `VariableInputDialog` integrated with shared `DialogOverlay`, unifying Portal, keyboard close, and overlay interaction behavior.
- Fixed `Esc` close order for multi-layer dialogs, now always closing the topmost dialog first.
- Global search result area refactored to "context bar + non-floating group titles", keeping main content fully visible during keyboard up/down navigation without group title obstruction.
- Global search keyboard navigation scroll strategy upgraded to "safe zone scroll", keeping highlighted items stably within the visible safe area, reducing edge jitter and jumpy feel.
- Global search added `combobox / listbox / option` ARIA semantics and `aria-activedescendant` linkage for improved keyboard and screen reader accessibility.
- Global search top-right shortcut label unified to `⌨ Ctrl+K / double shift`, with `Ctrl+K` weak hint added to search input placeholder for better shortcut discoverability.
- Added "contextual reminder" light hint: when user opens global search via UI, hints "next time press shortcut to open quickly" with support for dismissal and "don't show again".
- Contextual reminder frequency control and auto-convergence strategy: max once per day, total count limit, auto-dismiss, auto-stops reminding after shortcut usage threshold is reached.
- Global search context meta text changed to semantic expression (e.g. "Item X · Showing Y/Z"), reducing new user comprehension cost.
- Global search result area scroll improved: fixed horizontal overflow and beautified vertical scrollbar style for visual consistency.
- Global search hit reason tags completed: conversations (title/folder/tag), outline (title/type/number), prompts (title/category/content/ID), settings (name/keyword/ID/alias).
- Global search sort strategy enhanced: sorted by "exact match > prefix match > contains match > combined score > recent use", reducing misclicks and improving first-screen relevance.
- Prompts now show a one-line hit snippet preview with "Content hit:" prefix and keyword highlighting when matched by content.
- Fixed hit reason text garbled in multiple languages; unified 10-language text readability.
- Global search added "Fuzzy Search" capability (optional toggle) supporting spell-error-tolerant fallback matching, with "fuzzy match" label in results.
- Fuzzy match results show differentiated highlight style (distinct from exact match) to reduce misidentification cost.
- Global search "Fuzzy Search" default changed to off; users can enable in "Settings → Global Search" as needed.

### 🐛 Bug Fixes

- **Gemini watermark removal (standard)**: Fixed copy/download pipeline still getting watermarked or non-full-size images in some scenarios; unified to prioritize full-size watermark-removed results with safe fallback for copy pipeline.
- **Gemini watermark removal compatibility**: Improved extension and userscript interception strategy, cleaned up debug remnants, improved stability and consistency.
- Added `.gh-dialog-overlay` recognition in panel auto-hide and Portal active detection to prevent panel from being incorrectly retracted when dialog is open in Tampermonkey environment.
- Fixed global search `ArrowUp` navigation being covered by floating group titles.
- Fixed global search result area showing horizontal scrollbar at certain widths.

## [1.0.8][1.0.8] - 2026-02-11

### 🚀 New Features

- Added Search Everywhere global search dialog, triggered by double Shift / Ctrl(Cmd)+K, covering categories: All, Outline, Conversations, Prompts, Settings.
- Settings page added "Site Settings → Global Search" config page with prompt Enter behavior config (Smart/Locate only) and trigger method description.
- Quick button group added "Search" button (enabled by default) below the toolbox button for one-click global search access.
- Supports settings deep link location (page + sub-tab + row highlight) for precise navigation to specific settings.

![search](https://github.com/user-attachments/assets/4e004b47-98de-4d14-a3d7-60993ed85b1f)

### 🎨 UI & Interaction Upgrades

- Global search category bar and results area layout improved with category counts, All group rate limiting, and "Show more".
- Search results unified hit highlight style; conversation result meta info on one line (site/folder/tag).
- Outline results enhanced user query and AI reply hierarchy distinction for better readability.
- Fixed hover highlight jumping during rapid scroll (short-term hover lock).

### 🐛 Bug Fixes

- Fixed abnormal search result category height and keyboard up/down navigation not scrolling to visible area.
- Fixed global search text and category display inconsistency in multiple languages.
- Fixed global search results not refreshing in time after conversation switch or outline delayed load.
- Fixed inconsistent prompt search Enter behavior across scenarios (no variable: insert directly; with variable: open fill dialog).
- Fixed folder name emoji double display and dropdown text alignment; extracted shared `SelectDropdown` component for unified dropdown style.

### 🌍 Internationalization

- Completed key values for all new global search text in 10 languages, including categories, empty states, prompt behavior, site names, and in-page hints.

## [1.0.7][1.0.7] - 2026-02-08

### 🚀 New Features

- Added "Settings → Features → Prompts Tab" config: `Double-click prompt to send directly` (off by default); when enabled, double-clicking a prompt sends it directly; prompts with variables auto-send after variable confirmation
- Support custom send shortcut (Enter / Ctrl+Enter) #59

### 🎨 UI & Interaction Upgrades

- **Outline visual overhaul (Focus Card)**:
  - **Card design**: Completely refactored "user query" display style in the outline, using a refined card style (Focus Card) to stand out among headings.
  - **Visual anchor**: Added a left-floating "Pill Indicator" for clear visual rhythm in long lists.
  - **Interaction feedback**: Removed old highlight right-side vertical bar; replaced with **border color change and subtle glow** that better matches the card metaphor for immersive feedback during sync scrolling (Sync) and manual positioning (Locate).
  - **Dark mode adaptation**: All card colors, shadows, and highlight effects are theme-adaptive, perfectly supporting dark/black modes without jarring white backgrounds.

### 🐛 Bug Fixes

- **Outline highlight fix**: Fixed AI reply headings showing square corners in manual Locate mode (caused by sync style overriding), all highlight states now maintain perfect rounded rectangles.
- **Theme style improvements**:
  - **Dark mode upgrade**: Improved brand gradient colors for Classic Dark, Aurora, Cyberpunk, and other dark themes by reducing brightness to minimize glare and improve reading comfort.
  - **Button visual unification**: Refactored "Add Prompt" button style to match the bottom navigation button style (header background + hover shadow) for high UI language consistency.
  - **Contrast fix**: Fixed text contrast in dark mode to ensure bottom navigation buttons and other elements are clearly visible.
  - **Export filename optimization**: Changed export timestamp format from `YYYYMMDD_HHmmss` to more readable `YYYY-MM-DD_HH-mm-ss` for easier file management.

### 📜 License & Documentation

- **Open source license switch**: Project license migrated from `CC BY-NC-SA 4.0` to `GNU GPLv3`, with `package.json` SPDX identifier updated to `GPL-3.0-only`.
- **License text updated**: `LICENSE` file replaced with official GPLv3 text with copyright attribution.
- **Multilingual docs synced**: Main README and multilingual READMEs under `.github/readmes` updated to unified license badge and license description.
- **Authorization notice cleaned**: Removed "contact for commercial license" text from README to avoid ambiguity with GPL terms.

## [1.0.6][1.0.6] - 2026-02-07

### 🚀 New Features

- **System theme mode**: Added Follow System Theme, keeping panel and page theme in sync (including Gemini Enterprise system theme detection and switching).
- **System switch animation**: Consistent theme switch animation experience when manually switching to system mode.
- **New quick toolbox**: Added new entry point in button group operations, improving convenience for certain actions
- **Toolbox customization**: Added toolbox menu configuration, allowing users to freely customize buttons shown in the toolbox.
- **Auto full sync**: Changed to trigger based on whether current site/team data is empty, preventing false blocking by other site historical data.
- **Full sync stability**: Added sidebar ready wait and multi-round scroll sync to improve completeness in lazy-load scenarios.
- **Quick button transparency**: Added overall quick button group transparency adjustment (40%–100%) to reduce obstruction.
- **Quick button drag interaction**: Long-press shows progress hint, drag trigger clearer; drag position no longer persisted, switching panel position resets.
- **Export enhancements**: Support custom export filename (with automatic site prefix), Markdown content starts with H1 heading, and optional filename timestamp suffix.

### 🐛 Bug Fixes

- **Grok manual sync**: Fixed shortcut error when closing the "View All" dialog.
- **Multilingual sync**: Synced and completed missing translations for German, Spanish, French, Japanese, Korean, Portuguese, and Russian.
- **Code quality**: Fixed type definition issues in the export module.

### 🔧 Improvements

- **Config experience**: Moved toolbox settings to the "Basic Settings" page; added "Settings" button inside toolbox to directly open config dialog without navigating to a new tab.
- **Internationalization**: Toolbox menu and config items fully support 10-language display.
- **Export text**: Optimized "Export" button text to "Export Markdown" for clearer intent.
- **Settings improvements**: Improved export settings UI interaction, moved "Convert images to Base64" option to the bottom, improved input box experience.

## [1.0.5][1.0.5] - 2026-02-04

### 🚀 New Features

- **Outline word count**:
  - **Reply word count**: In the outline panel, each user query shows the word count of the corresponding AI reply (e.g. `1.2k`, `3.5k`) for quick content volume assessment.
  - **Heading word count**: Each heading node also shows the word count of its sub-content for content structure analysis.
  - **Thinking chain excluded**: Automatically excludes AI "thinking process" (Thinking/Reasoning) content, counting only actual reply word count.
  - **Optional toggle**: New "Show word count" option in settings panel, enabled by default and can be disabled as needed.
  - **Format optimization**: Large numbers auto-formatted (1000 → 1k) for a clean interface.

### 🔧 Improvements

- **AI Studio virtual scroll compatibility**: Added word count cache for AI Studio to solve word count loss caused by virtual scrolling.
- **Outline highlight flow refactored**: Changed to data-driven flow for improved consistency and maintainability.
- **Follow mode optimization**: Scroll highlight observer only enabled in follow mode, reducing unnecessary listeners.
- **Scroll tracking stability**: Improved highlight visibility and scroll tracking stability.
- **Dev experience**: Reduced hooks and logging related lint noise.
- **Settings disabled hint**: Clicking a setting with unmet dependencies prompts to enable the prerequisite setting first, with hint throttling to prevent frequent popups.
- **Quick button group optimization**: Improved button grouping and separator logic; anchor hints support localization; manual anchor button off by default.
- **Quick button position sync**: When panel default position switches to left, quick button group also moves to the left.

### 🐛 Bug Fixes

- **TypeScript type check**: Fixed `pnpm typecheck` failure due to missing error variable in `catch`.
- **Markdown export**: Fixed Markdown structure loss when exporting files and copying to clipboard (headings/lists/code blocks etc. restored).
- **Markdown export**: Fixed emoji garbled text (using Unicode codepoint + UTF-8 BOM to ensure correct encoding).
- **Outline scroll tracking**: Fixed unstable scroll tracking in some scenarios.
- **Outline navigation hint**: Overly long text is cleaned of whitespace and truncated to prevent hint overflow.

### ⚠️ Known Limitations

- **Gemini Enterprise**: Due to Shadow DOM limitations, new replies require page refresh to correctly display word count.

## [1.0.4][1.0.4] - 2026-02-02

### 🚀 New Features

- **Outline Favorites System**:

  - **Favorites**: Support bookmarking any outline node (click the star on the right side of the node) for quick access to important content.
  - **Filter mode**: New "Favorites Mode" toggle in toolbar; when enabled, only favorited content and its context is shown.
  - **Smart context**: Favorites mode automatically expands the path of favorited nodes and smartly hides irrelevant nodes for a clean view.

- **Inline Bookmarks**:

  - **Instant bookmarking**: Bookmark icon shown directly next to user queries and AI reply headings in the main page content without opening the sidebar.
  - **State sync**: Inline bookmark actions fully sync with the outline panel; solid yellow star indicates bookmarked.
  - **Smart visibility**: Unbookmarked icons show semi-transparent, brightening on hover to minimize visual distraction.

- **Global Custom Tooltip System**:

  - **Premium visual**: Introduced unified dark semi-transparent glassmorphism style tooltips, replacing native browser hints for a more refined and stable visual effect.
  - **Smart interaction**: Improved tooltip trigger logic for outline action buttons, supporting automatic hint switching when entering sub-buttons, and resolving layout jumps from nested triggers.
  - **Environment compatibility**: Resolved style loss issues for dialogs (Portaled Dialogs) in Shadow DOM environments.

- **UI Visual Upgrade**:

  - **Icon improvements**: Redrawn toolbar and list icons using rounder, fuller style for improved refinement.
  - **Layout improvements**: Improved action icon (copy, bookmark) layout and gradient mask to prevent long text from blocking.
  - **Search box highlight**: Unified focus style for prompt and outline search boxes, using theme blue instead of browser default black border for stronger interaction feel.

- **Outline shortcut enhancements**:

  - New `Alt + C`: Quick toggle outline favorites mode.
  - New `Alt + Shift + 4/5/6`: One-click expand outline to deeper levels (4–6).
  - New `Alt + Shift + Q`: One-click show only user queries (auto-enables display and resets expand level).

- **Panel width customization**: New panel width setting, adjustable from 200px to 600px.
- **Panel snap optimization**: Improved edge snap hide logic; snap always maintains 10px exposure regardless of panel width.

### 🔧 Improvements

- **All-language text improvement**: Ambiguous "Toggle Panel" text unified across all 10 languages to the clearer "Expand/Collapse Panel" for more explicit interaction intent.
- **Tooltip performance**: Improved tooltip component measurement and positioning algorithm, supporting `disabled` prop for dynamic disabling.
- **Text truncation**: Unified outline text truncation to 200 characters across all site adapters, removing hardcoded "..." suffix (handled by CSS).
- **Full node copy**: Enhanced copy functionality to support full text copy of all outline nodes (including regular headings and user queries) with smart full text extraction.
- **Config experience upgrade**:

  - Introduced `NumberInput` component to completely resolve conflicts between settings input boxes and Chinese input methods, and focus loss issues.
  - Adjusted panel default height to 85vh for a more comfortable visual experience.
  - Expanded panel default margin adjustable range to 0–400px.
  - Optimized snap trigger threshold default to 18px to reduce accidental triggering.

- **Panel interaction**: Improved panel behavior when clicking outside in "Edge Snap" mode; now retracts to edge instead of minimizing to floating ball.
- **Settings text**: "Auto-hide on click outside" description now dynamically updates based on snap state for more accurate interaction feedback.
- **Anchor state unified**: Refactored anchor management to use global `anchorStore` instead of scattered component states, resolving anchor state desync between panel buttons, shortcuts, and QuickButtons.

### 🐛 Bug Fixes

- **UI fix**: Fixed missing class name in prompt search box causing focus style failure.
- **Outline follow**: Enhanced scroll container detection to fix outline not correctly following reading progress on some sites. by @urzeye
- **Markdown fix**: Resolved Markdown rendering fix compatibility issues in streaming output scenarios. by @urzeye
- **Settings sync**: Fixed settings page input values potentially being overwritten by background sync during editing. by @urzeye
- **Position sync**: Fixed snap state being lost or not following correctly when switching panel default position in snap state.
- **Init state**: Fixed panel not correctly maintaining snap state after page refresh with edge snap enabled.
- **Outline navigation**: Fixed `Alt + ↑/↓` shortcut navigation potentially getting stuck on the same item or inaccurate jumps during continuous key presses; now uses "viewport distance check" to automatically distinguish continuous navigation from manual scrolling.
- **AI Studio bookmark fix**:
  - **Side-Channel Hydration**: Resolved AI Studio virtual scroll/lazy load preventing retrieval of user query text, causing empty or missing outline titles; now intelligently backfills text via sidebar (`ms-prompt-scrollbar`).

## [1.0.3][1.0.3] - 2026-01-29

### 🚀 New Features

- **ChatGPT Markdown fix**: Added ChatGPT bold text rendering fix, resolving Markdown `**bold**` not rendering correctly. by @urzeye

### 🐛 Bug Fixes

- Support Gemini multi-account `/u/<n>` URLs (keep single-user `/app` style). #16 by @lanvent
- **ChatGPT login issue**: Fixed ChatGPT not being able to log in normally. by @urzeye
- **Release workflow**: Fixed missing previous version number in GitHub Release Full Changelog comparison link. by @urzeye

### 🔧 Improvements

- **Adapter refactor**: Migrated Markdown fix config to adapter pattern for improved code maintainability. by @urzeye

## [1.0.1][1.0.1] - 2026-01-23

### 🚀 New Features

- **Userscript support**: Complete build support for Tampermonkey/GreaseMonkey scripts, extending usage beyond browser extensions.
- **Multilingual docs**: Published and synced detailed README docs in 8 additional languages (Japanese, Korean, Traditional Chinese, German, French, Spanish, Portuguese, Russian).
- **Engineering**: Added Pull Request template to standardize community contributions.

### 🐛 Bug Fixes

- **CI/CD**: Optimized documentation build workflow to avoid triggering unnecessary builds when only updating README files under the `docs` directory.
- **Documentation**: Fixed missing "Demo", "Local Build", and "Star History" sections in multilingual docs.

## [1.0.0][1.0.0] - 2026-01-18

### 🎉 Initial Release

This is the first official release of Ophel, providing comprehensive enhancement experience for Gemini, ChatGPT, Claude, Grok, and AI Studio.

### ✨ Core Features

#### Smart Outline Navigation

- Automatically parses AI reply content to generate a clickable table of contents outline
- Supports multi-level heading hierarchy
- Quick navigation to specific content positions

#### Conversation Management

- Organize conversations by folders
- Batch conversation operations
- Conversation search and location
- Sync native sidebar pin state

#### Prompt Library

- Rich built-in prompt templates
- Support custom creation and editing
- Group management and quick search
- One-click fill to input box

#### Shortcut System

- Rich keyboard shortcuts
- Support custom key bindings
- Covers common operation scenarios

#### Themes & Appearance

- 20+ carefully designed themes
- Separate light/dark mode themes
- Support custom page width

#### Reading History Restore

- Automatically saves reading position
- Restores last reading progress on reopen
- Intelligently distinguishes new content

#### WebDAV Sync

- Sync settings to personal WebDAV server
- Multi-device config sharing
- Full data control

### 🌐 Platform Support

- **Gemini** - Full feature support
- **Gemini Business** - Full feature support
- **ChatGPT** - Full feature support
- **Claude** - Full feature support
- **Grok** - Full feature support
- **AI Studio** - Full feature support

### 🌍 Multilingual Support

- Simplified Chinese
- Traditional Chinese
- English
- Deutsch
- Español
- Français
- 日本語
- 한국어
- Português
- Русский

### 🔒 Privacy Protection

- All data stored locally
- No remote data collection
- No third-party tracking
- Open source and transparent

---

[1.3.15]: https://github.com/urzeye/ophel/releases/tag/v1.3.15
[1.3.14]: https://github.com/urzeye/ophel/releases/tag/v1.3.14
[1.3.13]: https://github.com/urzeye/ophel/releases/tag/v1.3.13
[1.3.12]: https://github.com/urzeye/ophel/releases/tag/v1.3.12
[1.3.11]: https://github.com/urzeye/ophel/releases/tag/v1.3.11
[1.3.10]: https://github.com/urzeye/ophel/releases/tag/v1.3.10
[1.3.9]: https://github.com/urzeye/ophel/releases/tag/v1.3.9
[1.3.8]: https://github.com/urzeye/ophel/releases/tag/v1.3.8
[1.3.7]: https://github.com/urzeye/ophel/releases/tag/v1.3.7
[1.3.6]: https://github.com/urzeye/ophel/releases/tag/v1.3.6
[1.3.5]: https://github.com/urzeye/ophel/releases/tag/v1.3.5
[1.3.4]: https://github.com/urzeye/ophel/releases/tag/v1.3.4
[1.3.3]: https://github.com/urzeye/ophel/releases/tag/v1.3.3
[1.3.2]: https://github.com/urzeye/ophel/releases/tag/v1.3.2
[1.3.1]: https://github.com/urzeye/ophel/releases/tag/v1.3.1
[1.3.0]: https://github.com/urzeye/ophel/releases/tag/v1.3.0
[1.2.13]: https://github.com/urzeye/ophel/releases/tag/v1.2.13
[1.2.12]: https://github.com/urzeye/ophel/releases/tag/v1.2.12
[1.2.11]: https://github.com/urzeye/ophel/releases/tag/v1.2.11
[1.2.10]: https://github.com/urzeye/ophel/releases/tag/v1.2.10
[1.2.9]: https://github.com/urzeye/ophel/releases/tag/v1.2.9
[1.2.8]: https://github.com/urzeye/ophel/releases/tag/v1.2.8
[1.2.7]: https://github.com/urzeye/ophel/releases/tag/v1.2.7
[1.2.6]: https://github.com/urzeye/ophel/releases/tag/v1.2.6
[1.2.5]: https://github.com/urzeye/ophel/releases/tag/v1.2.5
[1.2.4]: https://github.com/urzeye/ophel/releases/tag/v1.2.4
[1.2.3]: https://github.com/urzeye/ophel/releases/tag/v1.2.3
[1.2.2]: https://github.com/urzeye/ophel/releases/tag/v1.2.2
[1.2.1]: https://github.com/urzeye/ophel/releases/tag/v1.2.1
[1.2.0]: https://github.com/urzeye/ophel/releases/tag/v1.2.0
[1.1.8]: https://github.com/urzeye/ophel/releases/tag/v1.1.8
[1.1.7]: https://github.com/urzeye/ophel/releases/tag/v1.1.7
[1.1.6]: https://github.com/urzeye/ophel/releases/tag/v1.1.6
[1.1.5]: https://github.com/urzeye/ophel/releases/tag/v1.1.5
[1.1.4]: https://github.com/urzeye/ophel/releases/tag/v1.1.4
[1.1.3]: https://github.com/urzeye/ophel/releases/tag/v1.1.3
[1.1.2]: https://github.com/urzeye/ophel/releases/tag/v1.1.2
[1.1.1]: https://github.com/urzeye/ophel/releases/tag/v1.1.1
[1.1.0]: https://github.com/urzeye/ophel/releases/tag/v1.1.0
[1.0.60]: https://github.com/urzeye/ophel/releases/tag/v1.0.60
[1.0.59]: https://github.com/urzeye/ophel/releases/tag/v1.0.59
[1.0.58]: https://github.com/urzeye/ophel/releases/tag/v1.0.58
[1.0.57]: https://github.com/urzeye/ophel/releases/tag/v1.0.57
[1.0.56]: https://github.com/urzeye/ophel/releases/tag/v1.0.56
[1.0.55]: https://github.com/urzeye/ophel/releases/tag/v1.0.55
[1.0.54]: https://github.com/urzeye/ophel/releases/tag/v1.0.54
[1.0.53]: https://github.com/urzeye/ophel/releases/tag/v1.0.53
[1.0.52]: https://github.com/urzeye/ophel/releases/tag/v1.0.52
[1.0.51]: https://github.com/urzeye/ophel/releases/tag/v1.0.51
[1.0.50]: https://github.com/urzeye/ophel/releases/tag/v1.0.50
[1.0.49]: https://github.com/urzeye/ophel/releases/tag/v1.0.49
[1.0.48]: https://github.com/urzeye/ophel/releases/tag/v1.0.48
[1.0.47]: https://github.com/urzeye/ophel/releases/tag/v1.0.47
[1.0.46]: https://github.com/urzeye/ophel/releases/tag/v1.0.46
[1.0.45]: https://github.com/urzeye/ophel/releases/tag/v1.0.45
[1.0.44]: https://github.com/urzeye/ophel/releases/tag/v1.0.44
[1.0.43]: https://github.com/urzeye/ophel/releases/tag/v1.0.43
[1.0.42]: https://github.com/urzeye/ophel/releases/tag/v1.0.42
[1.0.41]: https://github.com/urzeye/ophel/releases/tag/v1.0.41
[1.0.40]: https://github.com/urzeye/ophel/releases/tag/v1.0.40
[1.0.39]: https://github.com/urzeye/ophel/releases/tag/v1.0.39
[1.0.38]: https://github.com/urzeye/ophel/releases/tag/v1.0.38
[1.0.37]: https://github.com/urzeye/ophel/releases/tag/v1.0.37
[1.0.36]: https://github.com/urzeye/ophel/releases/tag/v1.0.36
[1.0.35]: https://github.com/urzeye/ophel/releases/tag/v1.0.35
[1.0.34]: https://github.com/urzeye/ophel/releases/tag/v1.0.34
[1.0.33]: https://github.com/urzeye/ophel/releases/tag/v1.0.33
[1.0.32]: https://github.com/urzeye/ophel/releases/tag/v1.0.32
[1.0.31]: https://github.com/urzeye/ophel/releases/tag/v1.0.31
[1.0.30]: https://github.com/urzeye/ophel/releases/tag/v1.0.30
[1.0.29]: https://github.com/urzeye/ophel/releases/tag/v1.0.29
[1.0.28]: https://github.com/urzeye/ophel/releases/tag/v1.0.28
[1.0.27]: https://github.com/urzeye/ophel/releases/tag/v1.0.27
[1.0.26]: https://github.com/urzeye/ophel/releases/tag/v1.0.26
[1.0.25]: https://github.com/urzeye/ophel/releases/tag/v1.0.25
[1.0.24]: https://github.com/urzeye/ophel/releases/tag/v1.0.24
[1.0.23]: https://github.com/urzeye/ophel/releases/tag/v1.0.23
[1.0.22]: https://github.com/urzeye/ophel/releases/tag/v1.0.22
[1.0.21]: https://github.com/urzeye/ophel/releases/tag/v1.0.21
[1.0.20]: https://github.com/urzeye/ophel/releases/tag/v1.0.20
[1.0.19]: https://github.com/urzeye/ophel/releases/tag/v1.0.19
[1.0.18]: https://github.com/urzeye/ophel/releases/tag/v1.0.18
[1.0.17]: https://github.com/urzeye/ophel/releases/tag/v1.0.17
[1.0.16]: https://github.com/urzeye/ophel/releases/tag/v1.0.16
[1.0.15]: https://github.com/urzeye/ophel/releases/tag/v1.0.15
[1.0.14]: https://github.com/urzeye/ophel/releases/tag/v1.0.14
[1.0.13]: https://github.com/urzeye/ophel/releases/tag/v1.0.13
[1.0.12]: https://github.com/urzeye/ophel/releases/tag/v1.0.12
[1.0.11]: https://github.com/urzeye/ophel/releases/tag/v1.0.11
[1.0.10]: https://github.com/urzeye/ophel/releases/tag/v1.0.10
[1.0.9]: https://github.com/urzeye/ophel/releases/tag/v1.0.9
[1.0.8]: https://github.com/urzeye/ophel/releases/tag/v1.0.8
[1.0.7]: https://github.com/urzeye/ophel/releases/tag/v1.0.7
[1.0.6]: https://github.com/urzeye/ophel/releases/tag/v1.0.6
[1.0.5]: https://github.com/urzeye/ophel/releases/tag/v1.0.5
[1.0.4]: https://github.com/urzeye/ophel/releases/tag/v1.0.4
[1.0.3]: https://github.com/urzeye/ophel/releases/tag/v1.0.3
[1.0.1]: https://github.com/urzeye/ophel/releases/tag/v1.0.1
[1.0.0]: https://github.com/urzeye/ophel/releases/tag/v1.0.0
