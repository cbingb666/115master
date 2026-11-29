import 'vue'

declare module 'vue' {
  interface HTMLAttributes {
    onCompositionstartCapture?: HTMLAttributes['onCompositionstart']
    onCompositionendCapture?: HTMLAttributes['onCompositionend']
  }
}
