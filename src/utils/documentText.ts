import type { Text } from '@codemirror/state'

// CodeMirror retains the immutable document object across non-document transactions.
export function createDocumentTextReader() {
  let previous: Text | undefined
  let text = ''
  return (doc: Text) => {
    if (doc !== previous) {
      text = doc.toString()
      previous = doc
    }
    return text
  }
}
