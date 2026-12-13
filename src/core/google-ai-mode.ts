import { siteMatchPatternWithOrigin } from "~adapters/declarative/match-pattern"

export const GOOGLE_AI_MODE_PACK_ID = "google-ai-mode"

// Google 搜索和 AI 模式共用域名。自定义域名也必须保留适配包的路径和查询条件。
export const googleAiModeMatches = (origin: string, patterns: readonly string[]): string[] =>
  Array.from(new Set(patterns.map((pattern) => siteMatchPatternWithOrigin(origin, pattern))))
