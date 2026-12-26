import { RangeSetBuilder, StateField, type Text } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { closingCodeFence, openingCodeFence, type CodeFence } from './articleStructure'

class ImageToken extends WidgetType {
  toDOM(view: EditorView) {
    const token = view.dom.ownerDocument.createElement('span')
    token.className = 'cm-embedded-image'
    token.textContent = '内嵌图'
    return token
  }
  // Let CodeMirror handle clicks and drag selection across the token.
  ignoreEvent() {
    return false
  }
}

const token = Decoration.replace({ widget: new ImageToken() })
const embedded =
  /^(\s*!\[[^\]]*\]\()(data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=]+)(?:\s+"[^"]*")?\)\s*$/i

// Supply replacements directly to the height map, before viewport layout.
// Iterate the existing document by line, without copying it or decoding images.
function foldImages(doc: Text) {
  const ranges = new RangeSetBuilder<Decoration>()
  let fence: CodeFence | undefined
  let directive = false
  let offset = 0
  for (const raw of doc.iterLines()) {
    if (fence) {
      if (closingCodeFence(raw, fence)) fence = undefined
    } else if (directive) {
      if (raw.trim() === ':::') directive = false
    } else {
      fence = openingCodeFence(raw)
      directive = /^\s*:::\s*(lead|note|signature)(?:\s+.+)?\s*$/.test(raw)
      const match = raw.length > 80 && embedded.exec(raw)
      if (match && match[2]!.length > 80) {
        const start = offset + match[1]!.length
        ranges.add(start, start + match[2]!.length, token)
      }
    }
    offset += raw.length + 1
  }
  return ranges.finish()
}

export const embeddedImageFold = StateField.define<DecorationSet>({
  create: (state) => foldImages(state.doc),
  update: (ranges, tr) => (tr.docChanged ? foldImages(tr.newDoc) : ranges),
  provide: (field) => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of((view) => view.state.field(field)),
  ],
})
