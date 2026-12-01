import {
  bridgeRecord,
  isBridgeRecord
} from '../../../shared/browser/chrome-bridge/chrome-bridge-values'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  DEFAULT_CHROME_BRIDGE_POLICY,
  type ChromeBridgeDomainRule,
  type ChromeBridgePolicyAction,
  type ChromeBridgePolicyConfig
} from '../../../shared/browser/chrome-bridge/chrome-bridge-types'

function isValidAction(value: unknown): value is ChromeBridgePolicyAction {
  return value === 'allow' || value === 'confirm_write' || value === 'deny'
}

function normalizeRules(raw: unknown): ChromeBridgeDomainRule[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_CHROME_BRIDGE_POLICY.rules
  }
  const seen = new Set<string>()
  const out: ChromeBridgeDomainRule[] = []
  for (const item of raw) {
    if (!isBridgeRecord(item)) {
      continue
    }
    const pattern = typeof item.pattern === 'string' ? item.pattern.trim().toLowerCase() : ''
    if (!pattern || seen.has(pattern) || !isValidAction(item.action)) {
      continue
    }
    seen.add(pattern)
    out.push({ pattern, action: item.action })
  }
  return out
}

export function normalizeChromeBridgePolicy(raw: unknown): ChromeBridgePolicyConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CHROME_BRIDGE_POLICY, rules: [...DEFAULT_CHROME_BRIDGE_POLICY.rules] }
  }
  const obj = bridgeRecord(raw)
  const idleRaw = Number(obj.idleDetachMs)
  const idleDetachMs = Number.isFinite(idleRaw)
    ? Math.max(5_000, Math.min(300_000, Math.round(idleRaw)))
    : DEFAULT_CHROME_BRIDGE_POLICY.idleDetachMs

  return {
    idleDetachMs,
    showVirtualCursor:
      typeof obj.showVirtualCursor === 'boolean'
        ? obj.showVirtualCursor
        : DEFAULT_CHROME_BRIDGE_POLICY.showVirtualCursor,
    preferLightLane:
      typeof obj.preferLightLane === 'boolean'
        ? obj.preferLightLane
        : DEFAULT_CHROME_BRIDGE_POLICY.preferLightLane,
    defaultAction: isValidAction(obj.defaultAction)
      ? obj.defaultAction
      : DEFAULT_CHROME_BRIDGE_POLICY.defaultAction,
    rules: normalizeRules(obj.rules)
  }
}

export async function readChromeBridgePolicy(
  policyPath: string
): Promise<ChromeBridgePolicyConfig> {
  try {
    const raw = await fs.readFile(policyPath, 'utf8')
    return normalizeChromeBridgePolicy(JSON.parse(raw))
  } catch {
    return normalizeChromeBridgePolicy(null)
  }
}

export async function writeChromeBridgePolicy(
  policyPath: string,
  nextPolicy: ChromeBridgePolicyConfig
): Promise<ChromeBridgePolicyConfig> {
  const normalized = normalizeChromeBridgePolicy(nextPolicy)
  await fs.mkdir(path.dirname(policyPath), { recursive: true })
  await fs.writeFile(policyPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  return normalized
}
