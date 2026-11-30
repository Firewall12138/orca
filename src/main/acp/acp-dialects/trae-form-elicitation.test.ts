import { describe, expect, it } from 'vitest'
import { traeFormElicitationPresentation } from './trae-form-elicitation'

describe('TRAE form answers', () => {
  it('keeps notes with their question and returns choices plus notes or notes alone', () => {
    const note = { type: 'string', title: 'Additional answer or note' }
    const presentation = traeFormElicitationPresentation({
      mode: 'form',
      message: 'The agent keeps working while you answer.',
      requestedSchema: {
        type: 'object',
        properties: {
          question_0: { type: 'string', title: 'Region', enum: ['us', 'eu'] },
          question_0_note: note,
          question_1: { type: 'string', title: 'Permission', enum: ['apply', 'manual'] },
          question_1_note: note,
          question_2: { type: 'string', title: 'Independent question', minLength: 1 }
        },
        required: ['question_0', 'question_1', 'question_2']
      }
    })
    const questions =
      presentation.body.kind === 'question' ? (presentation.body.questions ?? []) : []
    expect(questions.map((question) => question.header)).toEqual([
      'Region',
      'Permission',
      'Independent question'
    ])
    expect(questions.map((question) => question.freeTextInput?.allowWithOptions)).toEqual([
      true,
      true,
      undefined
    ])
    expect(
      presentation.reply({
        kind: 'answers',
        answers: [
          { questionId: 'q1', optionIds: ['o2'], other: 'Use the test environment.' },
          { questionId: 'q2', optionIds: [], other: 'Defer until tomorrow.' },
          { questionId: 'q3', optionIds: [], other: 'A separate answer.' }
        ]
      })
    ).toEqual({
      action: 'accept',
      content: {
        question_0: 'eu',
        question_0_note: 'Use the test environment.',
        question_1_note: 'Defer until tomorrow.',
        question_2: 'A separate answer.'
      }
    })
    expect(() =>
      presentation.reply({
        kind: 'answers',
        answers: [
          { questionId: 'q1', optionIds: ['o1', 'o2'], other: 'A note.' },
          { questionId: 'q2', optionIds: [], other: 'An answer.' },
          { questionId: 'q3', optionIds: [], other: 'A separate answer.' }
        ]
      })
    ).toThrow(/does not match/)
  })
})
