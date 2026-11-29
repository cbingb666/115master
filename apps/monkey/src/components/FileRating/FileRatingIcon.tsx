import type { PropType } from 'vue'
import type { FileScore } from '@/utils/fileScore'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { fileScoreStars } from '@/utils/fileScore'

export default defineComponent({
  name: 'FileRatingIcon',
  props: {
    score: { type: Number as PropType<FileScore>, required: true },
  },
  setup(props) {
    return () => {
      const fill = props.score * 100 / fileScoreStars.length
      const maskImage = fill > 0 && fill < 100
        ? `linear-gradient(to right, black ${fill}%, rgb(0 0 0 / 25%) ${fill}%)`
        : undefined

      return <Icon name={props.score ? I.STAR_FILL : I.STAR} style={{ maskImage }} aria-hidden="true" />
    }
  },
})
