import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { acpFormElicitationPresentation } from '../requests/acp-form-elicitation'
import type { AcpRequestPresentation } from './acp-dialect'

const traeFormSchema = lazyZodSchema(() =>
  z.object({
    requestedSchema: z.object({ properties: z.record(z.string(), z.unknown()) })
  })
)
const traeNoteSchema = lazyZodSchema(() =>
  z.object({ type: z.literal('string'), title: z.literal('Additional answer or note') })
)

export function traeFormElicitationPresentation(params: unknown): AcpRequestPresentation {
  const form = traeFormSchema.safeParse(params)
  const noteFields = new Map<string, string>()
  if (form.success) {
    for (const [key, property] of Object.entries(form.data.requestedSchema.properties)) {
      const match = /^(question_\d+)_note$/.exec(key)
      if (match && traeNoteSchema.safeParse(property).success) {
        noteFields.set(match[1]!, key)
      }
    }
  }
  // TRAE reads a note even when its choice field is omitted; it is one answer, not another step.
  return acpFormElicitationPresentation(params, { noteFields })
}
