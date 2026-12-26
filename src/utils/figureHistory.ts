import {
  Annotation,
  type EditorState,
  type Text,
  type Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import { isolateHistory, undo } from '@codemirror/commands'

export const figureHistoryAnnotation = Annotation.define<'apply'>()

export interface FigureHistoryTracker {
  depth: () => number
  canUndo: () => boolean
  reset: () => void
  tagFigureChange: (spec: TransactionSpec) => TransactionSpec
  onTransaction: (_doc: Text, isFigureApply: boolean) => void
  onTransactions: (transactions: readonly Transaction[], docChanged: boolean) => void
  undoFigure: (target: { state: EditorState; dispatch: (tr: Transaction) => void }) => boolean
}

export function createFigureHistoryTracker(): FigureHistoryTracker {
  let undoDepth = 0
  let undoing = false

  return {
    depth: () => undoDepth,
    canUndo: () => undoDepth > 0,
    reset: () => {
      undoDepth = 0
      undoing = false
    },
    tagFigureChange: (spec) => {
      const existing = spec.annotations
      const extras = [isolateHistory.of('full'), figureHistoryAnnotation.of('apply')]
      return {
        ...spec,
        annotations: existing
          ? Array.isArray(existing)
            ? [...existing, ...extras]
            : [existing, ...extras]
          : extras,
      }
    },
    onTransaction: (_doc, isFigureApply) => {
      if (undoing) {
        undoDepth = Math.max(0, undoDepth - 1)
      } else if (isFigureApply) {
        undoDepth += 1
      } else {
        undoDepth = 0
      }
    },
    onTransactions: (transactions, docChanged) => {
      if (!docChanged) return
      if (undoing) {
        undoDepth = Math.max(0, undoDepth - 1)
        return
      }
      const isFigureApply =
        transactions.length > 0 &&
        transactions.every((tr) => tr.annotation(figureHistoryAnnotation) === 'apply')
      if (isFigureApply) {
        undoDepth += 1
      } else {
        undoDepth = 0
      }
    },
    undoFigure: (target) => {
      if (undoDepth <= 0) return false
      undoing = true
      try {
        return undo(target)
      } finally {
        undoing = false
      }
    },
  }
}
