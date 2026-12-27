import { useEventListener, useResizeObserver } from '@vueuse/core'
import { defineComponent, shallowRef, watchPostEffect } from 'vue'

export default defineComponent({
  name: 'FilmTitle',
  props: { title: { type: String, required: true } },
  setup(props) {
    const heading = shallowRef<HTMLHeadingElement>()

    function fitTitle() {
      const el = heading.value
      if (!el?.clientWidth)
        return
      el.style.removeProperty('font-size')
      const style = getComputedStyle(el)
      const fits = () => el.scrollHeight <= 2 * Number.parseFloat(style.lineHeight) + 1
      if (fits())
        return
      let high = Math.floor(Number.parseFloat(style.fontSize))
      let low = Math.min(high, Math.max(22, Math.round(high * 0.68)))
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        el.style.fontSize = `${middle}px`
        if (fits())
          low = middle
        else
          high = middle - 1
      }
      el.style.fontSize = `${low}px`
    }

    let width = 0
    useResizeObserver(heading, ([entry]) => {
      if (entry && width !== entry.contentRect.width) {
        width = entry.contentRect.width
        fitTitle()
      }
    })
    useEventListener('resize', fitTitle)
    useEventListener(document.fonts, 'loadingdone', fitTitle)
    watchPostEffect(() => {
      if (props.title)
        fitTitle()
    })

    return () => <h1 ref={heading} tabindex="-1" title={props.title}>{props.title}</h1>
  },
})
