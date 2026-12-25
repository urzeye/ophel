const OBJECT_TO_STRING = Object.prototype.toString
const HAS_OWN = Object.prototype.hasOwnProperty

function isCrossRealmPlainObject(value: object, proto: object | null): boolean {
  return (
    proto !== null &&
    proto !== Object.prototype &&
    Object.getPrototypeOf(proto) === null &&
    OBJECT_TO_STRING.call(value) === "[object Object]"
  )
}

function defineOwnDataProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

/**
 * 将跨 Realm（如 Violentmonkey Vault frame 的 JSON.parse）返回的纯对象与数组
 * 归一化到当前脚本 Realm，避免 `Object.getPrototypeOf(v) === Object.prototype` 校验失败。
 * 同 Realm 值（如 Tampermonkey / ScriptCat）走零分配快路径，直接原样返回原引用。
 */
export function normalizeUserscriptGmValue<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value
  }

  if (Array.isArray(value)) {
    const list: unknown[] = value
    const isForeignArray = Object.getPrototypeOf(list) !== Array.prototype
    let cloned: unknown[] | null = isForeignArray ? new Array(list.length) : null
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i]
      const normalized = normalizeUserscriptGmValue(item)
      if (cloned !== null) {
        cloned[i] = normalized
      } else if (!Object.is(normalized, item)) {
        cloned = list.slice(0, i)
        cloned.push(normalized)
      }
    }
    return (cloned ?? list) as T
  }

  const proto = Object.getPrototypeOf(value)
  const isForeignPlain = isCrossRealmPlainObject(value, proto)
  if (!isForeignPlain && proto !== Object.prototype && proto !== null) {
    return value
  }

  const record = value as Record<string, unknown>
  let cloned: Record<string, unknown> | null = isForeignPlain ? {} : null

  for (const key in record) {
    if (!HAS_OWN.call(record, key)) continue
    const propValue = record[key]
    const normalized = normalizeUserscriptGmValue(propValue)
    if (cloned !== null) {
      defineOwnDataProperty(cloned, key, normalized)
    } else if (!Object.is(normalized, propValue)) {
      cloned = proto === null ? (Object.create(null) as Record<string, unknown>) : {}
      for (const prevKey in record) {
        if (!HAS_OWN.call(record, prevKey)) continue
        if (prevKey === key) break
        defineOwnDataProperty(cloned, prevKey, record[prevKey])
      }
      defineOwnDataProperty(cloned, key, normalized)
    }
  }

  return (cloned ?? value) as T
}
