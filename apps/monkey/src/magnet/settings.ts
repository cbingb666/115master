import {
  GM_addValueChangeListener,
  GM_getValue,
  GM_removeValueChangeListener,
  GM_setValue,
} from '$'
import GM_VALUE_KEY from '@/constants/gm.value.key'

export interface MagnetSettings {
  enabled: boolean
  detectBareHash: boolean
  excludedHosts: string[]
  quickFolderByUid: Record<string, string>
}

export const DEFAULT_MAGNET_SETTINGS: Readonly<MagnetSettings> = Object.freeze({
  enabled: true,
  detectBareHash: true,
  excludedHosts: [],
  quickFolderByUid: {},
})

const CID_PATTERN = /^(?:0|[1-9]\d*)$/
const UID_PATTERN = /^[1-9]\d*$/
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const IPV4_PATTERN = /^(?:\d{1,3}\.){3}\d{1,3}$/

export function validCid(value: unknown): value is string {
  return typeof value === 'string' && CID_PATTERN.test(value)
}

export function validUid(value: unknown): value is string {
  return typeof value === 'string' && UID_PATTERN.test(value)
}

function isValidExactHostname(host: string): boolean {
  if (!host || host.length > 253)
    return false
  if (IPV4_PATTERN.test(host))
    return host.split('.').every(part => Number(part) <= 255)
  const labels = host.split('.')
  return labels.every(label => HOST_LABEL.test(label))
}

function normalizeIpv6Hostname(input: string): string | null {
  const bare = input.startsWith('[') && input.endsWith(']') ? input.slice(1, -1) : input
  if (!bare.includes(':'))
    return null
  try {
    const parsed = new URL(`http://[${bare}]/`)
    return parsed.hostname.toLowerCase()
  }
  catch {
    return null
  }
}

/** 归一化排除域名规则，支持精确域名（example.com）、通配符（*.example.com）与 IPv4/IPv6 主机名。 */
export function normalizeHostRule(input: string): string | null {
  let raw = input.trim().toLowerCase()
  if (!raw)
    return null

  // 允许用户直接粘贴完整 URL，自动提取主机名
  if (/^https?:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).hostname.toLowerCase()
    }
    catch {
      return null
    }
  }
  else {
    raw = raw.split(/[/?#]/, 1)[0] ?? ''
    if (raw.startsWith('[')) {
      const endBracket = raw.indexOf(']')
      if (endBracket < 0)
        return null
      const rest = raw.slice(endBracket + 1)
      if (rest && !/^:\d+$/.test(rest))
        return null
      raw = raw.slice(0, endBracket + 1)
    }
    else if (raw.indexOf(':') === raw.lastIndexOf(':')) {
      raw = raw.replace(/:\d+$/, '')
    }
  }

  const ipv6 = normalizeIpv6Hostname(raw)
  if (ipv6)
    return ipv6

  raw = raw.replace(/\.+$/, '')
  if (!raw)
    return null

  if (raw.startsWith('*.')) {
    const base = raw.slice(2)
    if (!base.includes('.') || base.includes('*') || !isValidExactHostname(base))
      return null
    return `*.${base}`
  }

  if (raw.includes('*') || !isValidExactHostname(raw))
    return null

  return raw
}

export function normalizeHostname(hostname: string): string {
  const trimmed = hostname.trim().toLowerCase()
  const ipv6 = normalizeIpv6Hostname(trimmed)
  if (ipv6)
    return ipv6
  return trimmed.replace(/\.+$/, '')
}

export function matchesHostRule(hostname: string, rule: string): boolean {
  const host = normalizeHostname(hostname)
  const normalizedRule = normalizeHostRule(rule)
  if (!host || !normalizedRule)
    return false

  if (normalizedRule.startsWith('*.')) {
    const base = normalizedRule.slice(2)
    return host === base || host.endsWith(`.${base}`)
  }
  return host === normalizedRule
}

export function findMatchingExcludedRules(hostname: string, rules: readonly string[]): string[] {
  const host = normalizeHostname(hostname)
  if (!host)
    return []
  return rules.filter(rule => matchesHostRule(host, rule))
}

export function matchesExcludedHost(hostname: string, rules: readonly string[]): boolean {
  return findMatchingExcludedRules(hostname, rules).length > 0
}

export function normalizeMagnetSettings(raw: unknown): MagnetSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      enabled: DEFAULT_MAGNET_SETTINGS.enabled,
      detectBareHash: DEFAULT_MAGNET_SETTINGS.detectBareHash,
      excludedHosts: [],
      quickFolderByUid: {},
    }
  }

  const record = raw as Record<string, unknown>
  const enabled = typeof record.enabled === 'boolean' ? record.enabled : DEFAULT_MAGNET_SETTINGS.enabled
  const detectBareHash = typeof record.detectBareHash === 'boolean'
    ? record.detectBareHash
    : DEFAULT_MAGNET_SETTINGS.detectBareHash

  const excludedSet = new Set<string>()
  if (Array.isArray(record.excludedHosts)) {
    for (const item of record.excludedHosts) {
      if (typeof item !== 'string')
        continue
      const normalized = normalizeHostRule(item)
      if (normalized)
        excludedSet.add(normalized)
    }
  }

  const quickFolderByUid: Record<string, string> = {}
  if (record.quickFolderByUid && typeof record.quickFolderByUid === 'object' && !Array.isArray(record.quickFolderByUid)) {
    for (const [uid, cid] of Object.entries(record.quickFolderByUid as Record<string, unknown>)) {
      if (validUid(uid) && validCid(cid))
        quickFolderByUid[uid] = cid
    }
  }

  return {
    enabled,
    detectBareHash,
    excludedHosts: [...excludedSet],
    quickFolderByUid,
  }
}

export interface MagnetSettingsReadResult {
  ok: boolean
  settings: MagnetSettings
}

export function failClosedMagnetSettings(): MagnetSettings {
  return {
    ...normalizeMagnetSettings(undefined),
    enabled: false,
  }
}

function isValidMagnetSettingsPayload(raw: unknown): raw is Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return false
  const record = raw as Record<string, unknown>
  if (typeof record.enabled !== 'boolean')
    return false
  if ('detectBareHash' in record && typeof record.detectBareHash !== 'boolean')
    return false
  if ('excludedHosts' in record && !Array.isArray(record.excludedHosts))
    return false
  if ('quickFolderByUid' in record && (!record.quickFolderByUid || typeof record.quickFolderByUid !== 'object' || Array.isArray(record.quickFolderByUid)))
    return false
  return true
}

/** 读取设置并返回可用状态；GM 读取异常、缺失或存储值非法时按 fail-closed 返回禁用配置，避免默认接管点击。 */
export function readMagnetSettingsResult(): MagnetSettingsReadResult {
  try {
    if (typeof GM_getValue !== 'function')
      return { ok: false, settings: failClosedMagnetSettings() }
    const raw = GM_getValue(GM_VALUE_KEY.MAGNET_SETTINGS, undefined)
    if (raw === undefined)
      return { ok: true, settings: normalizeMagnetSettings(undefined) }
    if (!isValidMagnetSettingsPayload(raw))
      return { ok: false, settings: failClosedMagnetSettings() }
    return { ok: true, settings: normalizeMagnetSettings(raw) }
  }
  catch {
    return { ok: false, settings: failClosedMagnetSettings() }
  }
}

export function readMagnetSettings(): MagnetSettings {
  return readMagnetSettingsResult().settings
}

function persistMagnetSettings(next: MagnetSettings): MagnetSettings {
  const normalized = normalizeMagnetSettings(next)
  if (typeof GM_setValue === 'function')
    GM_setValue(GM_VALUE_KEY.MAGNET_SETTINGS, normalized)
  return normalized
}

/** 写入设置前确认读取可用；读取失败时不持久化，避免用 fail-closed 临时值覆盖用户偏好。 */
export function writeMagnetSettings(next: MagnetSettings): MagnetSettings {
  const read = readMagnetSettingsResult()
  if (!read.ok)
    return read.settings
  try {
    return persistMagnetSettings(next)
  }
  catch {
    return failClosedMagnetSettings()
  }
}

export function updateMagnetSettingsResult(updater: (current: MagnetSettings) => MagnetSettings): MagnetSettingsReadResult {
  const read = readMagnetSettingsResult()
  if (!read.ok)
    return read
  try {
    return { ok: true, settings: persistMagnetSettings(updater(read.settings)) }
  }
  catch {
    return { ok: false, settings: failClosedMagnetSettings() }
  }
}

export function updateMagnetSettings(updater: (current: MagnetSettings) => MagnetSettings): MagnetSettings {
  return updateMagnetSettingsResult(updater).settings
}

export interface AddExcludedHostResult {
  ok: boolean
  rule?: string
  duplicate?: boolean
  unavailable?: boolean
  settings: MagnetSettings
}

export function addExcludedHost(rule: string): AddExcludedHostResult {
  const normalized = normalizeHostRule(rule)
  const read = readMagnetSettingsResult()
  if (!read.ok)
    return { ok: false, unavailable: true, settings: read.settings }
  const current = read.settings
  if (!normalized)
    return { ok: false, settings: current }
  if (current.excludedHosts.includes(normalized))
    return { ok: true, rule: normalized, duplicate: true, settings: current }
  try {
    const settings = persistMagnetSettings({
      ...current,
      excludedHosts: [...current.excludedHosts, normalized],
    })
    return { ok: true, rule: normalized, settings }
  }
  catch {
    return { ok: false, unavailable: true, settings: failClosedMagnetSettings() }
  }
}

export function removeExcludedHost(rule: string): MagnetSettings {
  const normalized = normalizeHostRule(rule) ?? rule.trim().toLowerCase()
  return updateMagnetSettings(current => ({
    ...current,
    excludedHosts: current.excludedHosts.filter(item => item !== normalized),
  }))
}

export function removeRulesMatchingHost(hostname: string): MagnetSettingsReadResult {
  const host = normalizeHostname(hostname)
  if (!host)
    return readMagnetSettingsResult()
  return updateMagnetSettingsResult(current => ({
    ...current,
    excludedHosts: current.excludedHosts.filter(rule => !matchesHostRule(host, rule)),
  }))
}

export function getQuickFolder(uid: string, settings: MagnetSettings = readMagnetSettings()): string | null {
  if (!validUid(uid))
    return null
  const cid = settings.quickFolderByUid[uid]
  return validCid(cid) ? cid : null
}

export function setQuickFolder(uid: string, cid: string | null): MagnetSettings {
  if (!validUid(uid))
    return readMagnetSettings()
  return updateMagnetSettings((current) => {
    const quickFolderByUid = { ...current.quickFolderByUid }
    if (cid === null)
      delete quickFolderByUid[uid]
    else if (validCid(cid))
      quickFolderByUid[uid] = cid
    return { ...current, quickFolderByUid }
  })
}

export function subscribeMagnetSettings(listener: (next: MagnetSettings | null) => void): () => void {
  if (typeof GM_addValueChangeListener !== 'function')
    return () => {}

  let listenerId: number | string | undefined
  try {
    listenerId = GM_addValueChangeListener(GM_VALUE_KEY.MAGNET_SETTINGS, (_key, _prev, next) => {
      try {
        listener(isValidMagnetSettingsPayload(next) ? normalizeMagnetSettings(next) : null)
      }
      catch {}
    })
  }
  catch {
    return () => {}
  }

  return () => {
    if (listenerId !== undefined && typeof GM_removeValueChangeListener === 'function') {
      try {
        GM_removeValueChangeListener(listenerId)
      }
      catch {}
    }
    listenerId = undefined
  }
}
