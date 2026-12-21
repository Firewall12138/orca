export function stripVariantEffortLabel(name: string): string | null {
  if (!name.endsWith(')')) {
    return null
  }
  const open = name.lastIndexOf('(')
  if (
    open <= 0 ||
    open === name.length - 2 ||
    name[open - 1] !== ' ' ||
    name.indexOf(')', open) !== name.length - 1
  ) {
    return null
  }
  return name.slice(0, open).trimEnd()
}

export type VariantId = { family: string; separator: string; suffix: string }
export function splitVariantId(modelId: string, colonOnly: boolean): VariantId | null {
  const colon = modelId.lastIndexOf(':')
  const at = colonOnly ? colon : Math.max(colon, modelId.lastIndexOf('-'))
  const suffix = modelId.slice(at + 1)
  if (at <= 0 || suffix.length === 0 || suffix.includes('/')) {
    return null
  }
  return { family: modelId.slice(0, at), separator: modelId[at], suffix }
}
