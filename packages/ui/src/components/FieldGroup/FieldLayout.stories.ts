import type { SelectOption } from '@115master/ui'
import {
  ActionRow,
  Button,
  FieldGroup,
  FieldRow,
  Input,
  ResponsivePanel,
  SegmentedControl,
  Select,
  SliderRow,
  Switch,
} from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { computed, ref } from 'vue'
import preview from '../../../.storybook/preview'

const themeOptions = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const satisfies readonly SelectOption<'system' | 'light' | 'dark'>[]

const outlineOptions = [
  { value: 'stroke', label: '描边' },
  { value: 'shadow', label: '阴影' },
] as const

const meta = preview.meta({
  title: 'UI/FieldLayout',
  component: FieldGroup,
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: 'FieldGroup、FieldRow、SliderRow 与 ActionRow 统一承载设置卡片、标签绑定、帮助浮层、描述列表、整行操作链接与滑杆对齐布局。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Overview = meta.story({
  name: '分组与行布局总览',
  render: () => ({
    components: {
      ActionRow,
      Button,
      FieldGroup,
      FieldRow,
      Input,
      ResponsivePanel,
      SegmentedControl,
      Select,
      SliderRow,
      Switch,
    },
    setup() {
      const theme = ref<'system' | 'light' | 'dark'>('system')
      const autoPlay = ref(true)
      const autoPlayNext = ref(true)
      const countdown = ref('5')
      const outline = ref<'stroke' | 'shadow'>('stroke')
      const brightness = ref(15)
      const contrast = ref(0)
      const fontSize = ref(100)
      const position = ref(24)

      const countdownError = computed(() => {
        const value = Number(countdown.value)
        return countdown.value.trim() === '' || !Number.isInteger(value) || value < 1 || value > 60
          ? '请输入 1–60 的整数秒'
          : undefined
      })

      const gradingModified = computed(() => brightness.value !== 0 || contrast.value !== 0)

      function resetGrading() {
        brightness.value = 0
        contrast.value = 0
      }

      return {
        autoPlay,
        autoPlayNext,
        brightness,
        contrast,
        countdown,
        countdownError,
        fontSize,
        gradingModified,
        outline,
        outlineOptions,
        position,
        resetGrading,
        theme,
        themeOptions,
      }
    },
    template: `
      <div class="grid max-w-xl gap-7 p-6">
        <FieldGroup title="显示" label="显示与浏览">
          <FieldRow label="主题">
            <template #default="{ id }">
              <Select :id="id" v-model="theme" size="sm" class="w-40 max-w-3/5 shrink-0" :options="themeOptions" />
            </template>
          </FieldRow>
          <FieldRow label="自动播放">
            <template #labelAddon>
              <ResponsivePanel title="自动播放帮助" placement="bottom-start">
                <template #target="trigger">
                  <Button v-bind="trigger" variant="ghost" size="xs" shape="circle" class="ui-text-muted">?</Button>
                </template>
                <p class="ui-text-muted p-3 text-sm sm:max-w-72">进入播放页后自动开始播放。</p>
              </ResponsivePanel>
            </template>
            <template #default="{ id }">
              <Switch :id="id" v-model="autoPlay" size="sm" />
            </template>
          </FieldRow>
          <FieldRow label="自动播放下一集" description="当前视频播放结束后按倒计时切换。">
            <template #default="{ id, describedBy }">
              <Switch :id="id" v-model="autoPlayNext" size="sm" :aria-describedby="describedBy" />
            </template>
          </FieldRow>
          <FieldRow label="倒计时" indent :error="countdownError">
            <template #default="{ id, describedBy, invalid }">
              <Input
                :id="id"
                v-model="countdown"
                type="number"
                size="sm"
                class="w-30 shrink-0 text-right tabular-nums"
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
                :disabled="!autoPlayNext"
              >
                <template #suffix>
                  <span class="w-3 shrink-0 text-left">秒</span>
                </template>
              </Input>
            </template>
          </FieldRow>
        </FieldGroup>

        <FieldGroup label="无标题分组">
          <FieldRow label="描边风格" :html-for="false">
            <SegmentedControl v-model="outline" size="sm" :options="outlineOptions" aria-label="描边风格" />
          </FieldRow>
        </FieldGroup>

        <FieldGroup
          title="画面调节"
          reset-label="重置画面调节"
          :reset-disabled="!gradingModified"
          @reset="resetGrading"
        >
          <SliderRow
            v-model="brightness"
            label="亮度"
            :min="-100"
            :max="100"
            :default-value="0"
            @reset="brightness = 0"
          />
          <SliderRow
            v-model="contrast"
            label="对比度"
            :min="-100"
            :max="100"
            :default-value="0"
            @reset="contrast = 0"
          />
        </FieldGroup>

        <FieldGroup
          title="字幕尺寸（三列滑杆）"
          style="--ui-slider-label-width: 4.5rem; --ui-slider-value-width: 3rem;"
        >
          <SliderRow
            v-model="fontSize"
            label="字体大小"
            aria-label="字幕字体大小"
            :min="80"
            :max="140"
            :step="10"
            :format-value="value => value + '%'"
          />
          <SliderRow
            v-model="position"
            label="底部距离"
            aria-label="字幕底部距离"
            :min="16"
            :max="68"
            :step="4"
            :format-value="value => value + ' px'"
          />
        </FieldGroup>

        <FieldGroup title="账号信息" as="dl">
          <FieldRow label="账号" sr-only-label>
            <span class="text-base-content text-sm font-medium">示例用户</span>
          </FieldRow>
          <FieldRow label="UID">
            <span class="text-base-content text-sm tabular-nums">1000248</span>
          </FieldRow>
          <FieldRow label="会员状态">
            <span class="text-base-content text-sm">永久会员</span>
          </FieldRow>
        </FieldGroup>

        <FieldGroup title="相关链接">
          <ActionRow label="GitHub 主页" href="#github" @click.prevent />
          <ActionRow label="提交反馈" description="在 GitHub Issues 中描述问题。" href="#feedback" @click.prevent />
          <ActionRow label="赞助支持">
            <template #trailing>
              <span class="text-xs">感谢</span>
            </template>
          </ActionRow>
          <ActionRow label="即将推出" disabled />
        </FieldGroup>
      </div>
    `,
  }),
})

export const Behavior = meta.story({
  name: '边框透明、标签关联、滑杆焦点与动作圆角',
  render: () => ({
    components: {
      ActionRow,
      Button,
      FieldGroup,
      FieldRow,
      Input,
      ResponsivePanel,
      Select,
      SliderRow,
      Switch,
    },
    setup() {
      const theme = ref<'system' | 'light' | 'dark'>('system')
      const limit = ref('20')
      const autoPlay = ref(false)
      const brightness = ref(0)
      const fontSize = ref(100)

      return {
        autoPlay,
        brightness,
        fontSize,
        limit,
        theme,
        themeOptions,
      }
    },
    template: `
      <div class="grid max-w-xl gap-7 p-6">
        <FieldGroup title="嵌入控件与帮助浮层">
          <FieldRow label="外观主题">
            <template #default="{ id }">
              <Select
                :id="id"
                v-model="theme"
                size="sm"
                class="w-40 shrink-0"
                data-story-embedded-select
                :options="themeOptions"
              />
            </template>
          </FieldRow>
          <FieldRow label="保留条数">
            <template #default="{ id }">
              <Input
                :id="id"
                v-model="limit"
                type="number"
                size="sm"
                class="w-24 shrink-0"
                data-story-embedded-input
              />
            </template>
          </FieldRow>
          <FieldRow label="倒计时" indent error="请输入 1–60 的整数秒">
            <template #default="{ id, describedBy, invalid }">
              <Input
                :id="id"
                model-value="0"
                type="number"
                size="sm"
                class="w-24 shrink-0"
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
              />
            </template>
          </FieldRow>
          <FieldRow label="自动播放">
            <template #labelAddon>
              <ResponsivePanel title="自动播放帮助" placement="bottom-start">
                <template #target="trigger">
                  <Button v-bind="trigger" variant="ghost" size="xs" shape="circle" class="ui-text-muted">?</Button>
                </template>
                <p class="ui-text-muted p-3 text-sm sm:max-w-72">进入播放页后自动开始播放。</p>
              </ResponsivePanel>
            </template>
            <template #default="{ id }">
              <Switch :id="id" v-model="autoPlay" size="sm" />
            </template>
          </FieldRow>
        </FieldGroup>

        <FieldGroup title="滑杆重置与三列对比">
          <SliderRow
            v-model="brightness"
            label="亮度"
            :min="-100"
            :max="100"
            :default-value="0"
            @reset="brightness = 0"
          />
          <SliderRow
            v-model="fontSize"
            label="字号"
            :min="80"
            :max="140"
            :step="10"
            :format-value="value => value + '%'"
          />
        </FieldGroup>

        <FieldGroup title="操作链接" data-story-action-group>
          <ActionRow label="第一项链接" href="#first" data-story-action-first @click.prevent />
          <ActionRow label="中间链接" href="#middle" data-story-action-middle @click.prevent />
          <ActionRow label="禁用操作" disabled data-story-action-disabled />
          <ActionRow label="最后一项操作" data-story-action-last />
        </FieldGroup>
      </div>
    `,
  }),
})

Behavior.test('verifies frameless borders, label/addon isolation, slider reset focus, and action corner radii', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  const embeddedSelect = canvasElement.querySelector<HTMLSelectElement>('[data-story-embedded-select]')!
  const embeddedInput = canvasElement.querySelector<HTMLInputElement>('[data-story-embedded-input]')!
  const embeddedInputField = embeddedInput.closest<HTMLElement>('.ui-field')!
  await expect(getComputedStyle(embeddedSelect).borderTopColor).toBe('rgba(0, 0, 0, 0)')
  await expect(getComputedStyle(embeddedInputField).borderTopColor).toBe('rgba(0, 0, 0, 0)')

  const limitInput = canvas.getByRole('spinbutton', { name: '保留条数' })
  await userEvent.click(canvas.getByText('保留条数'))
  await expect(limitInput).toHaveFocus()

  const autoPlaySwitch = canvas.getByRole('switch', { name: '自动播放' })
  await expect(autoPlaySwitch).not.toBeChecked()

  const helpButton = canvas.getByRole('button', { name: '自动播放帮助' })
  await userEvent.click(helpButton)
  const helpDialog = await canvas.findByRole('dialog', { name: '自动播放帮助' })
  await expect(helpDialog).toBeInTheDocument()
  await expect(autoPlaySwitch).not.toBeChecked()

  await userEvent.keyboard('{Escape}')
  await waitFor(async () => {
    await expect(canvas.queryByRole('dialog', { name: '自动播放帮助' })).not.toBeInTheDocument()
  })

  await userEvent.click(canvas.getByText('自动播放'))
  await expect(autoPlaySwitch).toBeChecked()

  const brightnessSlider = canvas.getByRole('slider', { name: '亮度' }) as HTMLInputElement
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  valueSetter.call(brightnessSlider, '35')
  brightnessSlider.dispatchEvent(new Event('input', { bubbles: true }))

  const resetButton = await canvas.findByRole('button', { name: '重置亮度' })
  await userEvent.click(resetButton)

  await expect(brightnessSlider.value).toBe('0')
  await expect(document.activeElement).toBe(brightnessSlider)
  await expect(canvas.queryByRole('button', { name: '重置亮度' })).not.toBeInTheDocument()

  const fieldRows = [...canvasElement.querySelectorAll<HTMLElement>('.ui-field-group__body > .ui-field-row')]
  const secondFieldRow = fieldRows[1]!
  const actionBody = canvasElement.querySelector<HTMLElement>('[data-story-action-group] .ui-field-group__body')!
  const firstAction = canvasElement.querySelector<HTMLElement>('[data-story-action-first]')!
  const middleAction = canvasElement.querySelector<HTMLElement>('[data-story-action-middle]')!
  const disabledAction = canvasElement.querySelector<HTMLElement>('[data-story-action-disabled]')!
  const lastAction = canvasElement.querySelector<HTMLElement>('[data-story-action-last]')!

  const bodyStyle = getComputedStyle(actionBody)
  const firstStyle = getComputedStyle(firstAction)
  const middleStyle = getComputedStyle(middleAction)
  const disabledStyle = getComputedStyle(disabledAction)
  const lastStyle = getComputedStyle(lastAction)
  const secondFieldRowStyle = getComputedStyle(secondFieldRow)

  await expect(firstStyle.borderTopLeftRadius).toBe(bodyStyle.borderTopLeftRadius)
  await expect(firstStyle.borderTopRightRadius).toBe(bodyStyle.borderTopRightRadius)
  await expect(lastStyle.borderBottomLeftRadius).toBe(bodyStyle.borderBottomLeftRadius)
  await expect(lastStyle.borderBottomRightRadius).toBe(bodyStyle.borderBottomRightRadius)

  const bodyRect = actionBody.getBoundingClientRect()
  const firstRect = firstAction.getBoundingClientRect()
  const lastRect = lastAction.getBoundingClientRect()
  await expect(Math.abs(firstRect.left - bodyRect.left)).toBeLessThanOrEqual(1)
  await expect(Math.abs(firstRect.right - bodyRect.right)).toBeLessThanOrEqual(1)
  await expect(Math.abs(firstRect.top - bodyRect.top)).toBeLessThanOrEqual(1)
  await expect(Math.abs(lastRect.bottom - bodyRect.bottom)).toBeLessThanOrEqual(1)

  const firstBefore = getComputedStyle(firstAction, '::before')
  const middleBefore = getComputedStyle(middleAction, '::before')
  const disabledBefore = getComputedStyle(disabledAction, '::before')
  const lastBefore = getComputedStyle(lastAction, '::before')
  const disabledContent = disabledAction.querySelector<HTMLElement>('.ui-action-row__content')!
  await expect(firstStyle.borderTopWidth).toBe('0px')
  await expect(firstBefore.content).toBe('none')
  await expect(middleStyle.borderTopWidth).toBe('0px')
  await expect(disabledStyle.borderTopWidth).toBe('0px')
  await expect(disabledStyle.opacity).toBe('1')
  await expect(getComputedStyle(disabledContent).opacity).toBe('0.5')
  await expect(lastStyle.borderTopWidth).toBe('0px')
  for (const before of [middleBefore, disabledBefore, lastBefore]) {
    await expect(before.content).not.toBe('none')
    await expect(before.left).toBe(bodyStyle.paddingLeft)
    await expect(before.right).toBe(bodyStyle.paddingRight)
    await expect(before.height).toBe('1px')
    await expect(before.backgroundColor).toBe(secondFieldRowStyle.borderTopColor)
  }
})
