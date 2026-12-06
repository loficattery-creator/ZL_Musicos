/**
 * TV 端「偏好」开关中心的数据注册表与纯逻辑工具（零 React Native 依赖，供 UI 与单测共用）。
 *
 * 扩展方式：后续新增任何开关型需求，只需：
 * 1) 在 defaultSetting.ts 与 app_setting.d.ts 增加对应布尔键；
 * 2) 在下方 TV_PREFERENCE_GROUPS 对应分组追加一条配置即可自动渲染、接入焦点链与持久化。
 */

import {
  resolveTVFullscreenLyricSize,
  TV_FULLSCREEN_LYRIC_SIZE_OPTIONS,
  type TVFullscreenLyricSize,
} from './fullscreenLyricScale'

export {
  resolveTVFullscreenLyricSize,
  TV_FULLSCREEN_LYRIC_SIZE_OPTIONS,
  type TVFullscreenLyricSize,
}

export type TVStartupTab = 'home' | 'new' | 'mylist' | 'search' | 'preferences' | 'settings'

export const TV_STARTUP_TAB_OPTIONS: ReadonlyArray<{ id: TVStartupTab, label: string }> = [
  { id: 'home', label: '推薦' },
  { id: 'new', label: '音樂館' },
  { id: 'mylist', label: '我的歌單' },
  { id: 'search', label: '搜尋' },
  { id: 'preferences', label: '偏好' },
  { id: 'settings', label: '設定' },
]

export type TVPreferenceKey =
  | 'tv.themeMode'
  | 'tv.fullscreenLyricSize'
  | 'tv.showPlayerSource'
  | 'tv.backgroundPlay'
  | 'tv.showTouchBackButton'
  | 'tv.searchSystemIme'
  | 'tv.startupTab'
  | 'tv.rememberLastSource'

export interface TVPreferenceItem {
  key: TVPreferenceKey
  kind?: 'switch' | 'themeMode' | 'startupTab' | 'fullscreenLyricSize'
  title: string
  desc: string
  onLabel?: string
  offLabel?: string
}

export interface TVPreferenceGroup {
  id: string
  title: string
  subtitle: string
  items: TVPreferenceItem[]
}

export const TV_PREFERENCE_GROUPS: TVPreferenceGroup[] = [
  {
    id: 'playback_visual',
    title: '播放與外觀',
    subtitle: '控制全域性主題外觀、播放資訊展示與後臺播放策略',
    items: [
      {
        key: 'tv.themeMode',
        kind: 'themeMode',
        title: '全域性介面主題',
        desc: '控制整個軟體（首頁、音樂館、歌單、搜尋、設定與播放頁）的外觀模式，支持深色、淺色或跟隨系統自動切換',
      },
      {
        key: 'tv.fullscreenLyricSize',
        kind: 'fullscreenLyricSize',
        title: '全屏歌詞字號',
        desc: '控制播放頁全屏歌詞的文字大小（全屏歌詞中也可按 ↓ 或選單鍵隨時調節，即時生效）；特大與巨幕自動切為 3 行防裁切',
      },
      {
        key: 'tv.showPlayerSource',
        title: '播放頁顯示音源標識',
        desc: '在歌手名後展示來源名稱（已最佳化自定義音源名，不再顯示內部編號）；關閉後徹底隱藏',
      },
      {
        key: 'tv.backgroundPlay',
        title: '後臺繼續播放',
        desc: '開啟後按 Home 鍵回到電視桌面仍保持音樂播放；關閉則切後臺自動暫停',
      },
    ],
  },
  {
    id: 'control_device',
    title: '操控與裝置適配',
    subtitle: '面向觸屏裝置（平板 / 車機）與電視自帶輸入法的相容開關',
    items: [
      {
        key: 'tv.showTouchBackButton',
        title: '觸屏返回按鈕（平板 / 車機模式）',
        desc: '開啟後在播放頁與各二級頁左上角常駐「返回」按鈕，無遙控器也能順暢退回上級介面',
      },
      {
        key: 'tv.searchSystemIme',
        title: '搜尋框呼叫電視自帶輸入法',
        desc: '開啟後遙控器可選中搜尋框按 OK 喚起系統輸入法（預設關閉走內建鍵盤，搜尋頁亦支持手機掃碼輸歌）',
      },
    ],
  },
  {
    id: 'source_startup',
    title: '音源與啟動',
    subtitle: '管理預設啟動頁與冷啟動音源恢復',
    items: [
      {
        key: 'tv.startupTab',
        kind: 'startupTab',
        title: '預設啟動頁',
        desc: '設定每次開啟軟體後預設進入的頁面（對應頂部導航欄 6 個主頁面，下次冷啟動生效）',
      },
      {
        key: 'tv.rememberLastSource',
        title: '啟動時記住上次使用的音源',
        desc: '開啟後重啟 App 自動恢復上次選中的自定義/預置音源；若已刪除則自動回退到可用預置源',
      },

    ],
  },
]

const DEFAULT_PLATFORM_LABELS: Record<string, string> = {
  kw: 'KW',
  kg: 'KG',
  tx: 'TX',
  wy: 'WY',
  mg: 'MG',
  local: '本地',
  tv_preset_juhe: '聚合音源',
  tv_preset_huibq: 'Huibq · 音源',
  tv_preset_grass: 'Grass · 音源',
  tv_preset_flower: 'Flower · 音源',
}

/**
 * 解析播放页歌手后的音源展示名（修复 Issue #19）：
 * - 自定义用户音源（id 形如 user_api_xxx）优先显示脚本真实名称；
 * - 绝不把原始内部 ID（USER_API_0.xxx）直接暴露到播放界面；
 * - 找不到名称时优雅回退到当前歌曲平台缩写（KW/KG/TX/WY/MG），仍无则返回空串。
 */
export const resolvePlayerSourceLabel = (params: {
  apiSource?: string | null
  musicSource?: string | null
  userApis?: ReadonlyArray<{ id: string, name?: string | null }>
  sourceLabels?: Record<string, string>
}): string => {
  const labels = params.sourceLabels ?? DEFAULT_PLATFORM_LABELS
  const apiId = (params.apiSource ?? '').trim()
  const musicSource = (params.musicSource ?? '').trim()

  if (apiId && /^user_api/i.test(apiId)) {
    const matched = params.userApis?.find(item => item.id === apiId)
    const cleanName = matched?.name?.trim()
    if (cleanName) return cleanName
    return musicSource ? (labels[musicSource] ?? '') : ''
  }

  if (apiId && labels[apiId]) return labels[apiId]
  if (musicSource && labels[musicSource]) return labels[musicSource]
  return apiId && !/^user_api/i.test(apiId) ? apiId.toUpperCase() : ''
}

export type TVStartupApiDecision =
  | { mode: 'saved', apiId: string }
  | { mode: 'preset' }

/**
 * 决策 TV 冷启动加载哪个音源（对应偏好「启动时记住上次使用的音源」）：
 * - 开关关闭或上次记录为空 → 沿用预置源加载链路（mode: 'preset'）
 * - 开关开启且上次保存的音源仍然有效（用户音源存在，或预置/内置源未被删除）→ 恢复该音源（mode: 'saved'）
 * - 上次保存的音源已被卸载或删除 → 自动回退预置源链路（mode: 'preset'）
 */
export const resolveTVStartupApiSource = (params: {
  rememberLastSource: boolean
  savedApiSource?: string | null
  userApiIds: readonly string[]
  presetIds: readonly string[]
  removedSources: readonly string[]
  builtinIds: readonly string[]
}): TVStartupApiDecision => {
  if (!params.rememberLastSource) return { mode: 'preset' }
  const saved = (params.savedApiSource ?? '').trim()
  if (!saved) return { mode: 'preset' }

  const removed = new Set(params.removedSources)
  if (params.userApiIds.includes(saved)) return { mode: 'saved', apiId: saved }
  if (params.presetIds.includes(saved) && !removed.has(saved)) return { mode: 'saved', apiId: saved }
  if (params.builtinIds.includes(saved) && !removed.has(saved)) return { mode: 'saved', apiId: saved }

  return { mode: 'preset' }
}

/**
 * 切到后台时是否应自动暂停播放（Issue #16）：
 * 仅在 TV 端且未开启「后台继续播放」时自动暂停。
 */
export const shouldAutoPauseOnBackground = (isTV: boolean, backgroundPlayEnabled: boolean): boolean => {
  return isTV && !backgroundPlayEnabled
}

/** 首次安装或升级到含版权协议的版本后，未确认前必须展示 TV 版权与许可协议弹窗 */
export const shouldShowTVPactModal = (pactAccepted: boolean): boolean => !pactAccepted

/** 规范化默认启动页配置，非法或旧值一律安全回退到 'home'（推荐） */
export const resolveTVStartupTab = (raw?: string | null): TVStartupTab => {
  const matched = TV_STARTUP_TAB_OPTIONS.find(opt => opt.id === raw)
  return matched ? matched.id : 'home'
}

/**
 * 决策本次会话冷启动是否跳转默认启动页：
 * - 未同意版权协议前不消费也不跳转；
 * - 同意协议后首次冷启动立即消费本次会话标记（即便设置为 'home' 也标记已消费），
 *   避免用户在同一次会话中去「偏好」改默认启动页时意外触发立刻跳屏。
 */
export const resolveStartupTabAction = (params: {
  pactAccepted: boolean
  startupTab: TVStartupTab
  alreadyConsumedThisSession: boolean
}): { consumeSession: boolean, targetTab: TVStartupTab | null } => {
  if (!params.pactAccepted || params.alreadyConsumedThisSession) {
    return { consumeSession: false, targetTab: null }
  }
  return {
    consumeSession: true,
    targetTab: params.startupTab === 'home' ? null : params.startupTab,
  }
}
