import { create } from 'zustand'

export type Question =
  | { kind: 'approval'; message: string; wrong: boolean }
  | { kind: 'confirm'; title: string; message: string; action: string }
  | { kind: 'serials'; message: string; count: number }
interface Answers {
  approval: { employeeId: string; pin: string }
  confirm: true
  serials: string[]
}
interface Open {
  question?: Question
  answer: (value: unknown) => void
}

export const usePrompt = create<Open>()(() => ({ answer: () => {} }))

/** Show a question over whatever is on screen. Resolves to undefined when the person closes it. */
export function ask<Q extends Question>(question: Q): Promise<Answers[Q['kind']] | undefined> {
  usePrompt.getState().answer(undefined)
  return new Promise((resolve) => {
    usePrompt.setState({
      question,
      answer: (value) => {
        usePrompt.setState({ question: undefined, answer: () => {} })
        resolve(value as Answers[Q['kind']] | undefined)
      },
    })
  })
}
