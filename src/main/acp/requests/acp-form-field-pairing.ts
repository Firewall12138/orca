import type { Property } from './acp-form-elicitation'
const OTHER_SUFFIXES = ['__other', '_custom', '_other'] as const
export const OTHER_CHOICE = 'other'
export function choiceList(p: Property) {
  return p.type === 'boolean' ? undefined : p.type === 'array' ? p.items?.anyOf : p.oneOf
}

export function pairFormFields(
  properties: Record<string, Property>,
  required: ReadonlySet<string>,
  noteFields?: ReadonlyMap<string, string>
): { keys: string[]; otherKeys: Map<string, string>; otherChoiceKeys: Set<string> } {
  const isTextCompanion = (candidate: string): boolean => {
    const other = properties[candidate]
    return (
      other?.type === 'string' &&
      !other.enum &&
      !other.oneOf &&
      other.format === undefined &&
      !required.has(candidate)
    )
  }
  const otherKeys = new Map<string, string>()
  const otherChoiceKeys = new Set<string>()
  for (const [key, property] of Object.entries(properties)) {
    const noteKey = noteFields?.get(key)
    if (
      noteKey &&
      isTextCompanion(noteKey) &&
      (property.type === 'string' || property.type === 'array') &&
      (property.enum || property.oneOf || property.type === 'array')
    ) {
      otherKeys.set(key, noteKey)
      continue
    }
    // Pairs even a required field: its text box stands in for the listed "other" choice.
    if (
      choiceList(property)?.some((choice) => choice.const === OTHER_CHOICE) &&
      isTextCompanion(`${key}_other`)
    ) {
      otherKeys.set(key, `${key}_other`)
      otherChoiceKeys.add(key)
      continue
    }
    if (
      required.has(key) ||
      (property.type !== 'string' && property.type !== 'array') ||
      !(property.enum || property.oneOf || property.type === 'array')
    ) {
      continue
    }
    const otherKey = OTHER_SUFFIXES.map((suffix) => key + suffix).find(isTextCompanion)
    if (otherKey) {
      otherKeys.set(key, otherKey)
    }
  }
  const companions = new Set(otherKeys.values())
  const keys = Object.keys(properties).filter((key) => !companions.has(key))
  return { keys, otherKeys, otherChoiceKeys }
}
