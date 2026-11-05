import type { Share } from '@115master/drive115'
import { DndRoot } from '@115master/ui'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import { getCurrentInstance, onBeforeUnmount, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { actressFaceDB } from '@/utils/actressFaceDB'
import { actressFaceCache } from '@/utils/cache/actressFaceCache'
import { drive115 } from '@/utils/drive115Instance'
import preview from '../../../.storybook/preview'
import FileBroswer from './FileBroswer'
import { createLocationCatalog } from './locations/locationCatalog'
import { createRootLocationSource } from './locations/locationSources'

const meta = preview.meta({
  title: 'App/FileBrowser',
  component: FileBroswer,
  tags: ['autodocs', 'test'],
  args: { title: '选择字幕', fileExtensions: ['srt', 'vtt', 'ass'] },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '浏览目录并选择单个文件。允许的文件格式可以选择，其他文件保持可见并提示不可选择。' } },
  },
})

function renderPicker(failFirstLoad = false) {
  return {
    components: { FileBroswer, DndRoot },
    setup() {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component: { render: () => null } },
          { path: '/drive/:cid?', name: 'drive', component: { render: () => null } },
          { path: '/video/:pickCode', name: 'video', component: { render: () => null } },
        ],
      })
      getCurrentInstance()?.appContext.app.use(router)
      const cid = ref('0')
      const mode = ref<'pagination' | 'infinite'>('pagination')
      const selected = ref('尚未选择')
      const locations = createLocationCatalog([createRootLocationSource()])
      void locations.load()
      const original = drive115.file.getFilesWithFallback
      const originalSearch = drive115.file.searchFiles
      const originalM3u8 = drive115.video.getM3u8
      const originalAvatars = actressFaceCache.getActressData
      const originalActress = actressFaceDB.findActress
      actressFaceCache.getActressData = fn(async () => ({ imageMap: [], timestamp: Number.MAX_SAFE_INTEGER }))
      actressFaceDB.findActress = fn(async () => undefined)
      const base = {
        ns: '',
        m: 0,
        pc: 'subtitle',
        s: 1024,
        t: 1700000000,
        tu: 1700000000,
        current_time: 0,
        play_long: 0,
        sha: '',
        iv: 0,
        pid: '0',
        is_top: 0,
        u: '',
        score: 0,
      } as const
      const files: Share.Entity.FilesItem[] = [
        { ...base, fc: 0, cid: '10', n: '字幕目录', ico: 'folder' },
        { ...base, fc: 1, fid: 'srt', n: '简体中文.srt', ico: 'srt' },
        { ...base, fc: 1, fid: 'ass', n: '双语字幕.ASS', ico: 'ass' },
        { ...base, fc: 1, fid: 'video', n: '影片.mp4', ico: 'mp4', iv: 1 },
      ]
      function response(cid: string, keyword = ''): Awaited<ReturnType<typeof original>> {
        const contents = cid === '10'
          ? [{ ...base, fc: 1 as const, fid: 'vtt', n: 'English.vtt', ico: 'vtt' }]
          : files
        const data = keyword ? files.filter(item => item.n.includes(keyword)) : contents
        return {
          state: true,
          code: 0,
          message: '',
          count: data.length,
          file_count: data.filter(item => item.fc === 1).length,
          folder_count: data.filter(item => item.fc === 0).length,
          offset: 0,
          cur: 1,
          data,
          path: ['0', ...(cid === '10' ? ['10'] : [])].map(id => ({
            cid: id,
            name: id === '0' ? '根目录' : '字幕目录',
            aid: '1',
            pid: '0',
            p_cid: '0',
            isp: '',
            iss: '',
            fv: '',
            fvs: '',
          })),
          order: 'file_name',
          is_asc: 1,
          fc_mix: 0,
        }
      }
      let attempts = 0
      drive115.file.getFilesWithFallback = fn(async (params) => {
        if (failFirstLoad && attempts++ === 0)
          throw new SyntaxError('Unexpected token < in JSON')
        return response(String(params.cid ?? '0'))
      })
      drive115.file.searchFiles = fn(async params => response('0', params.search_value) as Awaited<ReturnType<typeof originalSearch>>)
      drive115.video.getM3u8 = fn(async () => [])
      onBeforeUnmount(() => {
        drive115.file.getFilesWithFallback = original
        drive115.file.searchFiles = originalSearch
        drive115.video.getM3u8 = originalM3u8
        actressFaceCache.getActressData = originalAvatars
        actressFaceDB.findActress = originalActress
      })
      return { browser: { cid, mode }, selected, locations, choose: (file: Share.Entity.FileItem) => selected.value = file.n }
    },
    template: `
      <DndRoot>
        <div class="ui-surface-panel h-[36rem] overflow-hidden rounded-xl">
          <FileBroswer title="选择字幕" :file-extensions="['srt', 'vtt', 'ass']" :cid="browser.cid" :mode="browser.mode" :locations="locations" :on-pick-file="choose" />
        </div>
        <p class="ui-text-muted mt-3 text-sm">支持 SRT、VTT、ASS 文件，点击文件即可选择</p>
        <output aria-label="选择结果" aria-live="polite">{{ selected }}</output>
      </DndRoot>
    `,
  }
}

export const SingleFile = meta.story({ name: '选择网盘字幕', render: () => renderPicker() })
export const LoadFailure = SingleFile.extend({ name: '字幕目录加载失败', render: () => renderPicker(true) })

LoadFailure.test('explains a directory failure and retries without leaving the picker', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(await canvas.findByRole('alert')).toHaveTextContent('文件列表加载失败，请重试。')
  await expect(canvas.getByText(/Unexpected token < in JSON/)).not.toBeVisible()
  await userEvent.click(canvas.getByText('技术详情', { selector: 'summary' }))
  await expect(canvas.getByText(/Unexpected token < in JSON/)).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '重试' }))
  await expect(await canvas.findByText('简体中文.srt')).toBeVisible()
  await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: /^简体中文.srt/ }))
  await expect(canvas.getByRole('status', { name: '选择结果' })).toHaveTextContent('简体中文.srt')
})

SingleFile.test('selects a supported file while keeping folder navigation and unavailable files clear', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const disabled = (await canvas.findByText('影片.mp4')).closest('[role="listitem"]')!
  await expect(disabled).toHaveAttribute('aria-disabled', 'true')
  const video = within(disabled as HTMLElement).getByRole('button', { name: /影片.mp4/ })
  await expect(video).toBeDisabled()
  await expect(disabled.querySelector('a')).toBeNull()
  await fireEvent(video, new MouseEvent('auxclick', { button: 1, bubbles: true }))
  await userEvent.click(within(disabled as HTMLElement).getByText('影片.mp4'))
  await expect(canvas.getByRole('status', { name: '选择结果' })).toHaveTextContent('尚未选择')

  await userEvent.click(canvas.getByText('字幕目录', { selector: '[title]' }))
  await canvas.findByText('English.vtt')
  await expect(canvas.queryByRole('button', { name: '前进' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: '后退' })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '返回上级目录' }))
  await canvas.findByText('双语字幕.ASS')
  await expect(canvas.getByRole('button', { name: '返回上级目录' })).toBeDisabled()
  await expect(canvas.getByText('影片.mp4').closest('[role="listitem"]')).toBe(disabled)
  const selected = canvas.getByRole('button', { name: /^双语字幕.ASS/ })
  await fireEvent(selected, new MouseEvent('auxclick', { button: 1, bubbles: true }))
  await expect(canvas.getByRole('status', { name: '选择结果' })).toHaveTextContent('尚未选择')
  selected.focus()
  await expect(selected).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByRole('status', { name: '选择结果' })).toHaveTextContent('双语字幕.ASS'))
})
