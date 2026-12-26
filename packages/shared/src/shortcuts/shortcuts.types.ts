// ======================= 绑定键 =======================

/**
 * 绑定键
 * @description 绑定键的字符串
 * @example 'Shift+A' | 'A'
 */
export type KeyBindingStr = string

/**
 * 绑定键数组
 * @description 绑定键的数组
 * @example ['Shift', 'A'] | ['A']
 */
export type KeyBindingArr = string[]

/**
 * 绑定键
 * @description 绑定键的联合类型。
 */
export type KeyBinding = KeyBindingStr | KeyBindingArr

/**
 * 绑定键组
 */
export type KeyBindings = KeyBindingStr[]

/**
 * 按键显示名称映射
 */
export type DisplayKeyNameMap = Record<string, string>

// ======================= 动作 =======================

/** 动作键 */
export type ActionKey = string

/**
 * 动作分组
 */
export interface ActionGroup {
  /**
   * 键
   */
  key: string
  /**
   * 名称
   */
  name: string
  /**
   * icon
   */
  icon?: string
}

/** 快捷键编辑器展示的动作元数据。 */
export interface ActionMetadata {
  /** 生效场景不同的动作可以复用同一个按键。 */
  context?: string
  fixed?: boolean
  hidden?: boolean
  /**
   * 名称
   */
  name: string
  /**
   * 分组
   * @description 用于界面分组展示
   */
  group?: ActionGroup
  /**
   * 最大快捷键数量
   * @description 用于限制单个动作可以绑定的快捷键数量
   * @default undefined 无限制
   */
  maxShortcuts?: number
  /** 有标签的固定绑定位置；清除绑定时保留空槽，不改变其他位置的含义。 */
  bindingSlots?: readonly string[]
  /**
   * 操作提示说明
   * @description 在设置界面以 tooltip 形式显示的额外说明文本
   */
  tip?: string
}

/** 快捷键动作目录。 */
export type ActionCatalog = Record<ActionKey, ActionMetadata>

/**
 * 动作映射表
 * @description 动作映射表是一个对象，键是动作键，值是动作映射
 */
export type ActionKeyBindings = Record<ActionKey, KeyBindings>

/**
 * 匹配动作
 */
export interface ActionMatch<T> {
  /** 动作键。 */
  actionKey: ActionKey
  /**
   * 绑定键
   */
  keyBinding: KeyBindingStr
  /**
   * 动作
   */
  action: T
  /**
   * 快捷键在映射数组中的索引
   */
  index: number
}

// ======================= Misc =======================

/**
 * 外部快捷键配置
 */
export interface ShortcutsCatalog {
  /**
   * 动作配置表
   */
  actionMap: ActionCatalog
  /**
   * 动作映射表
   */
  actionKeyBindings?: ActionKeyBindings
}

/**
 * 快捷键偏好
 */
export interface ShortcutsPreference {
  /** 动作映射表 */
  actionKeyBindings: ActionKeyBindings
}

/**
 * 操作系统平台
 */
export type Platform = 'mac' | 'windows' | 'linux'

/**
 * 绑定键冲突信息
 */
export interface KeyBindingConflict {
  /** 动作键 */
  actionKey: ActionKey
  /** 绑定键 */
  keyBinding: KeyBindingStr
  /** 索引 */
  index: number
}

/**
 * 绑定键冲突映射表
 */
export type KeyBindingConflictsMap = Map<KeyBindingStr, KeyBindingConflict[]>
