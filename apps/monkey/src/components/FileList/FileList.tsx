import type { Share } from '@115master/drive115'
import type { EmptyLayout } from '@115master/ui'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import { defineComponent } from 'vue'
import { getFilesItemId } from '@/utils/filesItem'
import FileListViewport from './FileListViewport'

const FileList = defineComponent({
  name: 'FileList',
  props: {
    active: {
      type: Boolean,
      default: true,
    },
    items: {
      type: Array as PropType<Share.Entity.FilesItem[]>,
      default: () => [],
    },
    viewType: {
      type: String as PropType<'card' | 'list'>,
      default: 'list',
    },
    getScrollElement: {
      type: Function as PropType<() => HTMLElement | undefined>,
      default: undefined,
    },
    loading: {
      type: Boolean,
      default: false,
    },
    loadingLabel: String,
    refreshing: {
      type: Boolean,
      default: false,
    },
    infinite: {
      type: Boolean,
      default: false,
    },
    hasMore: {
      type: Boolean,
      default: false,
    },
    loadingMore: {
      type: Boolean,
      default: false,
    },
    loadMoreError: {
      type: Object as PropType<Error | string | null>,
      default: null,
    },
    onLoadMore: {
      type: Function as PropType<() => void | Promise<unknown>>,
      default: () => {},
    },
    error: {
      type: Object as PropType<Error | string | null>,
      default: null,
    },
    empty: {
      type: Boolean,
      default: false,
    },
    emptyTitle: {
      type: String,
      default: '暂无文件',
    },
    emptyDescription: String,
    emptyLayout: {
      type: String as PropType<EmptyLayout>,
      default: 'page',
    },
  },
  slots: Object as SlotsType<{
    feedback?: () => VNodeChild
    error?: (props: { error: Error | string }) => VNodeChild
    emptyAction?: () => VNodeChild
    item: (props: { item: Share.Entity.FilesItem, index: number }) => VNodeChild
    overlay: () => VNodeChild
  }>,
  setup: (props, { slots }) => {
    return () => <FileListViewport {...props} getKey={getFilesItemId}>{slots}</FileListViewport>
  },
})

export default FileList
