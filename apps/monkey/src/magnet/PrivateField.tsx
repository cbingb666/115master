import { Textarea } from '@115master/ui'
import { defineComponent, onBeforeUnmount, onMounted, ref, render, watch } from 'vue'
import template from './field.html?raw'

function token() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
}

// 即使是 closed shadow，宿主仍可从 Selection.toString()、捕获阶段的键盘和粘贴事件读到输入。
// 只传递私有端口，双向核对随机值后才通过端口发送文本。srcdoc 和 window 消息均不含链接。
export const PrivateField = defineComponent({
  props: {
    value: { type: String, required: true },
    label: { type: String, required: true },
    placeholder: String,
    disabled: Boolean,
    readonly: Boolean,
    invalid: Boolean,
  },
  emits: ['change', 'cancel', 'apply', 'blocked', 'ready'],
  setup(props, { emit, expose }) {
    const frame = ref<HTMLIFrameElement>()
    const challenge = token()
    const answer = token()
    const container = document.createElement('div')
    render(
      <Textarea
        disabled
        rows={5}
        class="ui-field-soft"
        aria-label={props.label}
        placeholder={props.placeholder}
        spellcheck={false}
        readonly={props.readonly}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
      />,
      container,
    )
    const src = template.replace('CHALLENGE', challenge).replace('ANSWER', answer).replace('<!--field-->', () => container.innerHTML)
    render(null, container)
    let port: MessagePort | undefined
    let ready = false
    let latest: string | undefined
    let loaded = false
    let timer: ReturnType<typeof setTimeout> | undefined
    function send(focus = false, select = false) {
      if (!ready || !frame.value)
        return
      const style = getComputedStyle(frame.value)
      port?.postMessage({
        value: latest === props.value ? undefined : props.value,
        invalid: props.invalid,
        disabled: props.disabled,
        theme: style.colorScheme,
        color: style.color,
        background: style.backgroundColor,
        primary: style.getPropertyValue('--color-primary'),
        focus,
        select,
      })
      latest = props.value
    }
    function blocked() {
      clearTimeout(timer)
      port?.close()
      ready = false
      loaded = true
      emit('blocked')
    }
    function connect() {
      if (loaded || !frame.value?.contentWindow) {
        blocked()
        return
      }
      loaded = true
      const channel = new MessageChannel()
      port = channel.port1
      port.onmessage = ({ data }) => {
        if (!ready) {
          if (data !== answer)
            return
          ready = true
          send(true, props.readonly)
          return
        }
        if (data.initialized) {
          clearTimeout(timer)
          emit('ready')
          return
        }
        if (typeof data.value === 'string') {
          latest = data.value
          emit('change', latest)
        }
        if (data.key === 'Escape')
          emit('cancel')
        if (data.key === 'Enter')
          emit('apply')
      }
      frame.value.contentWindow.postMessage(challenge, '*', [channel.port2])
    }
    watch(() => [props.value, props.disabled, props.invalid], () => send())
    onMounted(() => {
      if (!ready)
        timer = setTimeout(blocked, 3000)
    })
    onBeforeUnmount(() => {
      clearTimeout(timer)
      port?.close()
    })
    expose({ focus: (select = false) => send(true, select) })
    return () => (
      <iframe
        ref={frame}
        title={props.label}
        sandbox="allow-scripts"
        class="magnet-private-field"
        aria-invalid={props.invalid}
        srcdoc={src}
        onLoad={connect}
      />
    )
  },
})
