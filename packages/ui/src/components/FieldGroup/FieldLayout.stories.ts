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

const linkIcon = `
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <path d="M13 5h6v6m0-6-9 9m0-7H5v12h12v-5" />
  </svg>
`

const feedbackIcon = `
  <svg width="20" height="16" viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">
    <path d="M22 2H2v12h5v4l5-4h10zM6 6h12M6 10h8" />
  </svg>
`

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
          <ActionRow label="GitHub 主页" href="#github" @click.prevent>
            <template #leading>${linkIcon}</template>
          </ActionRow>
          <ActionRow label="提交反馈" description="在 GitHub Issues 中描述问题。" href="#feedback" @click.prevent>
            <template #leading>${feedbackIcon}</template>
          </ActionRow>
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
  name: '边框透明、标签关联、滑杆焦点与操作行布局',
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
          <ActionRow label="第一项链接" href="#first" data-story-action-first @click.prevent>
            <template #leading>${linkIcon}</template>
          </ActionRow>
          <ActionRow label="中间链接" description="查看反馈列表。" href="#middle" data-story-action-middle @click.prevent>
            <template #leading>${feedbackIcon}</template>
          </ActionRow>
          <ActionRow label="禁用操作" disabled data-story-action-disabled>
            <template #leading>${feedbackIcon}</template>
          </ActionRow>
          <ActionRow label="最后一项操作" data-story-action-last />
        </FieldGroup>

        <FieldGroup title="混合分组" data-theme="light">
          <ActionRow label="隐藏的操作" hidden />
          <ActionRow label="查看反馈" data-story-action-after-hidden>
            <template #leading>${feedbackIcon}</template>
          </ActionRow>
          <FieldRow label="通知状态" :html-for="false" data-story-field-after-action>
            <span class="text-sm">已开启</span>
          </FieldRow>
          <ActionRow label="通知设置" data-story-action-after-field />
          <ActionRow label="深色行" data-theme="dark" class="bg-base-100" data-story-action-nested-dark />
        </FieldGroup>

        <FieldGroup title="反向文字分组" dir="rtl" data-story-rtl-group>
          <ActionRow label="首项" data-story-rtl-first>
            <template #leading>${linkIcon}</template>
          </ActionRow>
          <ActionRow label="次项" data-story-rtl-second>
            <template #leading>${feedbackIcon}</template>
          </ActionRow>
        </FieldGroup>
      </div>
    `,
  }),
})

Behavior.test('verifies frameless borders, label/addon isolation, slider reset focus, and action row layout', async ({ canvasElement }) => {
  const canvas = within(canvasElement)

  const embeddedSelect = canvasElement.querySelector<HTMLSelectElement>('[data-story-embedded-select]')!
  const embeddedInput = canvasElement.querySelector<HTMLInputElement>('[data-story-embedded-input]')!
  const embeddedInputField = embeddedInput.closest<HTMLElement>('.ui-field')!
  await expect(getComputedStyle(embeddedSelect).borderTopColor).toBe('rgba(0, 0, 0, 0)')
  await expect(getComputedStyle(embeddedInputField).borderTopColor).toBe('rgba(0, 0, 0, 0)')

  const limitInput = canvas.getByRole('spinbutton', { name: '保留条数' })
  await userEvent.click(canvas.getByText('保留条数'))
  await expect(limitInput).toHaveFocus()

  const parentLabel = canvas.getByText('保留条数')
  const parentRow = parentLabel.closest<HTMLElement>('.ui-field-row')!
  const indentLabel = canvas.getByText('倒计时')
  const indentRow = indentLabel.closest<HTMLElement>('.ui-field-row')!
  const indentError = canvas.getByText('请输入 1–60 的整数秒')
  const nextLabel = canvas.getByText('自动播放')
  const nextRow = nextLabel.closest<HTMLElement>('.ui-field-row')!

  const indentRowStyle = getComputedStyle(indentRow)
  await expect(indentRowStyle.borderTopStyle).toBe('solid')
  await expect(indentRowStyle.borderTopWidth).toBe('1px')
  await expect(indentRowStyle.borderTopColor).not.toBe('rgba(0, 0, 0, 0)')

  const parentRowRect = parentRow.getBoundingClientRect()
  const indentRowRect = indentRow.getBoundingClientRect()
  const indentLabelRect = indentLabel.getBoundingClientRect()
  const indentErrorRect = indentError.getBoundingClientRect()
  const nextRowRect = nextRow.getBoundingClientRect()

  await expect(indentRowRect.left).toBeGreaterThan(parentRowRect.left + 8)
  await expect(Math.abs(indentRowRect.left - indentLabelRect.left)).toBeLessThanOrEqual(1)
  await expect(Math.abs(indentRowRect.left - indentErrorRect.left)).toBeLessThanOrEqual(1)
  await expect(Math.abs(indentRowRect.right - parentRowRect.right)).toBeLessThanOrEqual(1)
  await expect(Math.abs(nextRowRect.left - parentRowRect.left)).toBeLessThanOrEqual(1)
  await expect(Math.abs(nextRowRect.right - parentRowRect.right)).toBeLessThanOrEqual(1)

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
  const contentLeft = bodyRect.left + Number.parseFloat(bodyStyle.paddingLeft)
  const contentRight = bodyRect.right - Number.parseFloat(bodyStyle.paddingRight)
  await expect(Math.abs(firstRect.left - bodyRect.left)).toBeLessThanOrEqual(1)
  await expect(Math.abs(firstRect.right - bodyRect.right)).toBeLessThanOrEqual(1)
  await expect(Math.abs(firstRect.top - bodyRect.top)).toBeLessThanOrEqual(1)
  await expect(Math.abs(lastRect.bottom - bodyRect.bottom)).toBeLessThanOrEqual(1)

  const disabledMain = disabledAction.querySelector<HTMLElement>('.ui-action-row__main')!
  const disabledLeading = disabledAction.querySelector<HTMLElement>('.ui-action-row__leading')!
  const disabledContent = disabledAction.querySelector<HTMLElement>('.ui-action-row__content')!
  await expect(disabledStyle.opacity).toBe('1')
  await expect(getComputedStyle(disabledMain).opacity).toBe('1')
  await expect(getComputedStyle(disabledLeading).opacity).toBe('0.5')
  await expect(getComputedStyle(disabledContent).opacity).toBe('0.5')

  for (const [row, hasLeading, dividerWidth] of [
    [firstAction, true, '0px'],
    [middleAction, true, '1px'],
    [disabledAction, true, '1px'],
    [lastAction, false, '1px'],
  ] as const) {
    const main = row.querySelector('.ui-action-row__main')!
    const label = main.querySelector('.ui-action-row__label')!
    const mainRect = main.getBoundingClientRect()
    const beforeStyle = getComputedStyle(main, '::before')

    await expect(getComputedStyle(row).borderTopWidth).toBe('0px')
    await expect(beforeStyle.borderTopWidth).toBe(dividerWidth)
    if (dividerWidth === '1px') {
      await expect(beforeStyle.top).toBe('0px')
      await expect(beforeStyle.left).toBe('0px')
      await expect(beforeStyle.right).toBe('0px')
      await expect(beforeStyle.borderTopColor).toBe(secondFieldRowStyle.borderTopColor)
    }
    await expect(Math.abs(mainRect.left - label.getBoundingClientRect().left)).toBeLessThanOrEqual(1)
    await expect(Math.abs(mainRect.top - row.getBoundingClientRect().top)).toBeLessThanOrEqual(1)
    await expect(Math.abs(mainRect.right - contentRight)).toBeLessThanOrEqual(1)

    const leading = row.querySelector('.ui-action-row__leading')
    if (hasLeading) {
      await expect(mainRect.left).toBeGreaterThan(leading!.getBoundingClientRect().right)
      continue
    }
    await expect(leading).toBeNull()
    await expect(Math.abs(mainRect.left - contentLeft)).toBeLessThanOrEqual(1)
  }

  const actionAfterHidden = canvasElement.querySelector('[data-story-action-after-hidden] .ui-action-row__main')!
  const fieldAfterAction = canvasElement.querySelector('[data-story-field-after-action]')!
  const actionAfterField = canvasElement.querySelector('[data-story-action-after-field] .ui-action-row__main')!
  const actionNestedDark = canvasElement.querySelector('[data-story-action-nested-dark] .ui-action-row__main')!
  const fieldDividerStyle = getComputedStyle(fieldAfterAction)
  const actionDividerStyle = getComputedStyle(actionAfterField, '::before')
  const nestedDarkDividerStyle = getComputedStyle(actionNestedDark, '::before')
  await expect(canvas.queryByRole('button', { name: '隐藏的操作' })).not.toBeInTheDocument()
  await expect(getComputedStyle(actionAfterHidden, '::before').borderTopWidth).toBe('0px')
  await expect(fieldDividerStyle.borderTopWidth).toBe('1px')
  await expect(actionDividerStyle.borderTopWidth).toBe('1px')
  await expect(actionDividerStyle.borderTopColor).toBe(fieldDividerStyle.borderTopColor)
  await expect(nestedDarkDividerStyle.borderTopWidth).toBe('1px')
  await expect(nestedDarkDividerStyle.borderTopColor).not.toBe(actionDividerStyle.borderTopColor)

  const rtlSecond = canvasElement.querySelector<HTMLElement>('[data-story-rtl-second]')!
  const rtlMain = rtlSecond.querySelector('.ui-action-row__main')!
  const rtlLabel = rtlMain.querySelector('.ui-action-row__label')!
  const rtlLeading = rtlSecond.querySelector('.ui-action-row__leading')!
  const rtlBefore = getComputedStyle(rtlMain, '::before')
  const rtlMainRect = rtlMain.getBoundingClientRect()
  await expect(rtlBefore.borderTopWidth).toBe('1px')
  await expect(rtlBefore.left).toBe('0px')
  await expect(rtlBefore.right).toBe('0px')
  await expect(Math.abs(rtlMainRect.right - rtlLabel.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
  await expect(rtlMainRect.right).toBeLessThan(rtlLeading.getBoundingClientRect().left)
})
