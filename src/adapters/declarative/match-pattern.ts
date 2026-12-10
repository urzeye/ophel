interface MatchPatternHost {
  host: string
  wildcard: boolean
}

interface ParsedSiteMatchPattern {
  scheme: "http" | "https"
  authority: string
  pathPattern: string
}

interface MatchPatternOriginScope {
  scheme: "http" | "https"
  hostname: string
  wildcard: boolean
  hasExplicitPort: boolean
  port: string
}

const SITE_MATCH_PATTERN_ORIGIN_PATTERN =
  /^https?:\/\/(?:\*\.)?(?:\[[0-9a-f:.]+\]|[a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::\d{1,5})?\/\*$/i

const parseSiteMatchPattern = (pattern: string): ParsedSiteMatchPattern => {
  const match = /^(https?):\/\/([^/]+)(\/.*)$/i.exec(pattern)
  if (!match) {
    throw new TypeError(`Validated match pattern could not be parsed: ${pattern}`)
  }
  return {
    scheme: match[1].toLowerCase() as "http" | "https",
    authority: match[2],
    pathPattern: match[3],
  }
}

const parseMatchPatternHost = (pattern: string): MatchPatternHost => {
  const authority = parseSiteMatchPattern(pattern).authority.toLowerCase()

  const host = authority.startsWith("[")
    ? authority.slice(0, authority.indexOf("]") + 1)
    : authority.replace(/:\d+$/, "")
  const wildcard = host.startsWith("*.")
  return { host: wildcard ? host.slice(2) : host, wildcard }
}

const parseMatchPatternOriginScope = (pattern: string): MatchPatternOriginScope => {
  if (!isSiteMatchPatternOriginPattern(pattern)) {
    throw new TypeError(`Expected an origin-level match pattern: ${pattern}`)
  }

  const parsed = parseSiteMatchPattern(pattern)
  const authority = parsed.authority.toLowerCase()
  const wildcard = authority.startsWith("*.")
  const concreteAuthority = wildcard ? authority.slice(2) : authority
  const url = new URL(`${parsed.scheme}://${concreteAuthority}/`)
  return {
    scheme: parsed.scheme,
    hostname: url.hostname.toLowerCase(),
    wildcard,
    hasExplicitPort: hasExplicitPort(concreteAuthority),
    port: url.port,
  }
}

const isSameOrSubdomain = (candidate: string, parent: string): boolean =>
  candidate === parent || candidate.endsWith(`.${parent}`)

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const createWildcardRegExp = (value: string): RegExp =>
  new RegExp(`^${value.split("*").map(escapeRegExp).join(".*")}$`)

const hasExplicitPort = (authority: string): boolean =>
  authority.startsWith("[") ? /\]:\d+$/.test(authority) : /:\d+$/.test(authority)

const matchesAuthority = (url: URL, authority: string, scheme: "http" | "https"): boolean => {
  const normalizedAuthority = authority.toLowerCase()
  const wildcard = normalizedAuthority.startsWith("*.")
  const concreteAuthority = wildcard ? normalizedAuthority.slice(2) : normalizedAuthority
  const baseUrl = new URL(`${scheme}://${concreteAuthority}/`)
  const hostname = url.hostname.toLowerCase()
  const baseHostname = baseUrl.hostname.toLowerCase()
  const hostnameMatches = wildcard
    ? hostname === baseHostname || hostname.endsWith(`.${baseHostname}`)
    : hostname === baseHostname
  const portMatches = !hasExplicitPort(concreteAuthority) || url.port === baseUrl.port

  return hostnameMatches && portMatches
}

/** 已校验 match pattern 对 URL 的运行时匹配语义。 */
export const siteMatchPatternMatchesUrl = (url: URL, pattern: string): boolean => {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false

  const { scheme, authority, pathPattern } = parseSiteMatchPattern(pattern)
  if (url.protocol !== `${scheme}:`) return false
  if (!matchesAuthority(url, authority, scheme)) return false
  return createWildcardRegExp(pathPattern).test(`${url.pathname}${url.search}`)
}

/** 仅按已校验 match pattern 的路径与查询串匹配 URL（供显式自定义域名复用路径/参数过滤）。 */
export const siteMatchPatternMatchesPathAndSearch = (url: URL, pattern: string): boolean => {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false

  const { pathPattern } = parseSiteMatchPattern(pattern)
  return createWildcardRegExp(pathPattern).test(`${url.pathname}${url.search}`)
}

/** 将已校验 match pattern 的路径与查询串套用到指定 origin 上。 */
export const siteMatchPatternWithOrigin = (origin: string, pattern: string): string => {
  const normalizedOrigin = new URL(origin).origin
  const { pathPattern } = parseSiteMatchPattern(pattern)
  return `${normalizedOrigin}${pathPattern}`
}

/** 从已校验 match pattern 取得可展示/取 favicon 的具体 origin。 */
export const siteMatchPatternOrigin = (pattern: string): string => {
  const { scheme, authority } = parseSiteMatchPattern(pattern)
  const concreteAuthority = authority.startsWith("*.") ? authority.slice(2) : authority
  return new URL(`${scheme}://${concreteAuthority}/`).origin
}

/** 从已校验 match pattern 取得入口 URL，保留固定路径前缀与不含通配符的查询参数。 */
export const siteMatchPatternDisplayUrl = (pattern: string): string => {
  const { scheme, authority, pathPattern } = parseSiteMatchPattern(pattern)
  const concreteAuthority = authority.startsWith("*.") ? authority.slice(2) : authority
  const origin = new URL(`${scheme}://${concreteAuthority}/`).origin

  const queryIndex = pathPattern.indexOf("?")
  const rawPath = queryIndex === -1 ? pathPattern : pathPattern.slice(0, queryIndex)
  const rawQuery = queryIndex === -1 ? "" : pathPattern.slice(queryIndex + 1)

  const hasPathWildcard = rawPath.includes("*")
  let cleanPath = rawPath.split("*", 1)[0]
  if (!cleanPath.startsWith("/")) cleanPath = `/${cleanPath}`
  cleanPath = cleanPath.replace(/\/+$/, "")

  const literalQueryParts =
    !hasPathWildcard && rawQuery
      ? rawQuery.split("&").filter((part) => part.length > 0 && !part.includes("*"))
      : []
  const cleanQuery = literalQueryParts.length > 0 ? `?${literalQueryParts.join("&")}` : ""

  if (!cleanPath && !cleanQuery) return origin
  return `${origin}${cleanPath || "/"}${cleanQuery}`
}

/** 检查动态授权页收到的值是否为受支持的 origin 级匹配。 */
export const isSiteMatchPatternOriginPattern = (pattern: string): boolean => {
  if (!SITE_MATCH_PATTERN_ORIGIN_PATTERN.test(pattern)) return false
  const { scheme, authority } = parseSiteMatchPattern(pattern)
  const concreteAuthority = authority.startsWith("*.") ? authority.slice(2) : authority
  try {
    new URL(`${scheme}://${concreteAuthority}/`)
    return true
  } catch {
    return false
  }
}

/** 从已校验 match pattern 取得动态授权/注册使用的 origin 级匹配。 */
export const siteMatchPatternOriginPattern = (pattern: string): string => {
  const { scheme, authority } = parseSiteMatchPattern(pattern)
  return `${scheme}://${authority.toLowerCase()}/*`
}

/** 判断一个 origin 级匹配是否完整覆盖另一个，用于避免重叠动态脚本重复注入。 */
export const siteMatchPatternOriginPatternCovers = (
  coveringPattern: string,
  candidatePattern: string,
): boolean => {
  const covering = parseMatchPatternOriginScope(coveringPattern)
  const candidate = parseMatchPatternOriginScope(candidatePattern)

  if (covering.scheme !== candidate.scheme) return false

  const hostCovered = covering.wildcard
    ? isSameOrSubdomain(candidate.hostname, covering.hostname)
    : !candidate.wildcard && candidate.hostname === covering.hostname
  if (!hostCovered) return false
  if (!covering.hasExplicitPort) return true
  return candidate.hasExplicitPort && candidate.port === covering.port
}

/** Registry CI 与运行时安装冲突检查共用的 host 重叠语义。 */
export const siteMatchPatternsOverlap = (leftPattern: string, rightPattern: string): boolean => {
  const left = parseMatchPatternHost(leftPattern)
  const right = parseMatchPatternHost(rightPattern)
  if (left.host === right.host) return true
  if (left.wildcard && isSameOrSubdomain(right.host, left.host)) return true
  if (right.wildcard && isSameOrSubdomain(left.host, right.host)) return true
  return false
}
