export function isBridgeRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function bridgeRecord(value: unknown): Record<string, unknown> {
  return isBridgeRecord(value) ? value : {}
}

export function bridgeString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}
