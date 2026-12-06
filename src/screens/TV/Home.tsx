import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { ScrollView, View, findNodeHandle, type ViewStyle } from 'react-native'
import TVAppleScaffold from '@/components/TV/TVAppleScaffold'
import TVTopTabs from '@/components/TV/TVTopTabs'
import TVHeroShelf from '@/components/TV/TVHeroShelf'
import TVShelf from '@/components/TV/TVShelf'
import TVPosterCard from '@/components/TV/TVPosterCard'
import TVButton from '@/components/TV/TVButton'
import TVText from '@/components/TV/TVText'
import type Focusable from '@/components/TV/Focusable'
import { tvColors, tvSize } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { setComponentId, updateSetting } from '@/core/common'
import { COMPONENT_IDS } from '@/config/constant'
import { togglePlay } from '@/core/player/player'
import { useIsPlay, usePlayerMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import settingState from '@/store/setting/state'
import { getList as getSonglist } from '@/core/songlist'
import songlistState, { type ListInfoItem } from '@/store/songlist/state'
import { useBackHandler } from '@/utils/hooks/useBackHandler'
import { useTVRemoteActions } from '@/utils/hooks/useTVRemoteActions'
import { exitApp } from '@/utils/tools'
import { getCachedIsTV } from '@/utils/tvMode'
import { onTVRemoteEvent } from '@/utils/nativeModules/utils'
import { useTVFocusRef } from '@/components/TV/useTVFocusRef'
import { useTVFocusRefresh } from '@/components/TV/useTVFocusRefresh'
import { useNavigationComponentDidAppear, useNavigationComponentDidDisappear } from '@/navigation/hooks'
import {
  pushTVDetailScreen,
  pushTVPlayerScreen,
  pushTVQueueScreen,
} from '@/navigation/navigation'
import { createTVTabs, getSourceName } from './utils'
import { dot, tvText } from './labels'
import { getData } from '@/plugins/storage'
import { isTVDialogVisible, showTVDialog } from '@/components/TV/TVDialog'
import TVPactModal, { isTVPactModalVisible } from '@/components/TV/TVPactModal'
import {
  focusTVTargetByRef,
  getActiveTVTargetRef,
  isActiveTVFocusScope,
  isTVDialogActive,
  isTVTargetRefFocused,
} from '@/components/TV/tvFocusManager'
import { registerTVBack } from '@/components/TV/tvBackManager'
import TVHistory from './History'
import TVMyList from './MyList'
import TVSearch from './Search'
import TVPreferences from './Preferences'
import TVSettings, { isTVSettingsScreenActive } from './Settings'
import {
  resolveStartupTabAction,
  resolveTVStartupTab,
  shouldRunStartupAutoUpdate,
  shouldShowTVPactModal,
  type TVStartupTab,
} from './tvPreferences'
import {
  TV_TAB_FOCUS_DEBOUNCE_MS,
  resolveTVShellBackAction,
  resolveTVTopBarDownAction,
  resolveTVTopBarPressAction,
} from './tvTabShellLogic'
import {
  registerTVMainTabHost,
  requestTVMainTab,
  type TVMainTabRequestOptions,
  type TVTabFocusNode,
} from './tvTabShell'
import pkg from '../../../package.json'

type FocusNode = ComponentRef<typeof Focusable> | null
type FocusRefMap = Record<string, FocusNode>

// 構建標記自動跟隨 package.json（v1.9.25 教訓：手工維護的版本號一定會忘——
// 226 之後連出 9 個構建標記紋絲不動，使用者拿著舊包當新包測）
const BUILD_VERSION = (pkg as { version?: string }).version ?? ''
const BUILD_CODE = String((pkg as { versionCode?: number }).versionCode ?? '')
const STARTUP_UPDATE_DELAY_MS = 10_000
let startupUpdateCheckedThisSession = false
let startupTabConsumedThisSession = false

function TVHome({ componentId }: { componentId: string }) {
  const palette = useTVTheme()
  const musicInfo = usePlayerMusicInfo()
  const isPlay = useIsPlay()
  const isPlayRef = useRef(isPlay)
  isPlayRef.current = isPlay
  const pactAccepted = useSettingValue('tv.pactAccepted')
  const pactAcceptedRef = useRef(pactAccepted)
  pactAcceptedRef.current = pactAccepted
  const startupTab = resolveTVStartupTab(useSettingValue('tv.startupTab'))

  // ── 方案 C 單容器 6-Tab 主殼狀態 ───────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<TVStartupTab>(() => {
    const decision = resolveStartupTabAction({
      pactAccepted: settingState.setting['tv.pactAccepted'],
      startupTab: resolveTVStartupTab(settingState.setting['tv.startupTab']),
      alreadyConsumedThisSession: startupTabConsumedThisSession,
    })
    if (decision.consumeSession) {
      startupTabConsumedThisSession = true
      return decision.targetTab ?? 'home'
    }
    return 'home'
  })
  const activeTabRef = useRef<TVStartupTab>(activeTab)
  activeTabRef.current = activeTab

  const [pendingSearchKeyword, setPendingSearchKeyword] = useState<string | null>(null)
  const [contentPrimaryHandle, setContentPrimaryHandle] = useState<number | undefined>(undefined)

  const tabRefsMap = useRef<Record<string, FocusNode>>({})
  const activeTabFocus = useRef<FocusNode>(null)
  const focusedTabIdRef = useRef<TVStartupTab | null>(null)
  const tabSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const contentPrimaryNodeRef = useRef<FocusNode>(null)
  const lastFocusedNodeBeforeLeaveRef = useRef<FocusNode>(null)
  const scrollTopCallbackRef = useRef<(() => void) | null>(null)
  // 冷啟動直接落內容首焦點；平時頂欄 ← / → 切換時置 false（焦點穩留頂欄）
  const pendingFocusContentRef = useRef<boolean>(true)

  // ── 「推薦」Tab 自身狀態（保留在宿主，切走再回來零閃爍秒出） ──────────────
  const [songlists, setSonglists] = useState<ListInfoItem[]>([])
  const playFocus = useTVFocusRef()
  const queueFocus = useTVFocusRef()
  const searchFocus = useTVFocusRef()
  const firstCardFocus = useTVFocusRef()
  const contentScrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const cardRefs = useRef<FocusRefMap>({})
  const sectionOffsetRef = useRef({ hero: 0, songlists: 0, songlistsHeight: 0 })
  const scrollYRef = useRef(0)
  const viewportHRef = useRef(0)
  const mountedRef = useRef(true)
  const queueFocusRefresh = useTVFocusRefresh()

  const clearTabSwitchTimer = useCallback(() => {
    if (tabSwitchTimerRef.current) {
      clearTimeout(tabSwitchTimerRef.current)
      tabSwitchTimerRef.current = null
    }
  }, [])

  const clearFocusRetryTimer = useCallback(() => {
    if (focusRetryTimerRef.current) {
      clearTimeout(focusRetryTimerRef.current)
      focusRetryTimerRef.current = null
    }
  }, [])

  const focusContentPrimary = useCallback(() => {
    clearFocusRetryTimer()
    let attempts = 0
    const tryFocus = () => {
      if (!mountedRef.current || isTVDialogActive() || isTVPactModalVisible()) return
      // 冷啟動時 TVRemoteFocusController 可能尚未跑完 320ms scope 啟用，排隊等待而不提前放棄
      if (!isActiveTVFocusScope(componentId)) {
        if (++attempts < 16 && pendingFocusContentRef.current) {
          focusRetryTimerRef.current = setTimeout(tryFocus, 65)
        }
        return
      }
      const node = contentPrimaryNodeRef.current
      if (!node) {
        if (++attempts < 16 && pendingFocusContentRef.current) {
          focusRetryTimerRef.current = setTimeout(tryFocus, 65)
        }
        return
      }
      void focusTVTargetByRef(node).then(ok => {
        if (ok) {
          pendingFocusContentRef.current = false
        } else if (++attempts < 16 && mountedRef.current && pendingFocusContentRef.current) {
          focusRetryTimerRef.current = setTimeout(tryFocus, 70)
        }
      })
    }
    requestAnimationFrame(tryFocus)
  }, [clearFocusRetryTimer, componentId])

  const handlePrimaryFocusNodeChange = useCallback((node: TVTabFocusNode) => {
    contentPrimaryNodeRef.current = node
    const handle = node ? (findNodeHandle(node) ?? undefined) : undefined
    setContentPrimaryHandle(prev => (prev === handle ? prev : handle))
    if (node && pendingFocusContentRef.current && pactAcceptedRef.current && !isTVPactModalVisible()) {
      focusContentPrimary()
    }
  }, [focusContentPrimary])

  const handleRegisterScrollTop = useCallback((fn: (() => void) | null) => {
    scrollTopCallbackRef.current = fn
  }, [])

  const switchActiveTab = useCallback((nextTab: TVStartupTab, options?: TVMainTabRequestOptions) => {
    clearTabSwitchTimer()
    const focusContent = Boolean(options?.focusContent)
    if (options?.searchKeyword) {
      setPendingSearchKeyword(options.searchKeyword)
    }
    if (nextTab === activeTabRef.current) {
      if (focusContent) {
        pendingFocusContentRef.current = true
        focusContentPrimary()
      }
      return
    }
    pendingFocusContentRef.current = focusContent
    if (!focusContent) {
      clearFocusRetryTimer()
    }
    contentPrimaryNodeRef.current = null
    setContentPrimaryHandle(undefined)
    activeTabRef.current = nextTab
    setActiveTab(nextTab)
  }, [clearFocusRetryTimer, clearTabSwitchTimer, focusContentPrimary])

  // 註冊主殼 Tab 切換橋（供手機掃碼遠端搜歌、冷啟動自動更新彈窗等跨模組無縫直達）
  useEffect(() => {
    return registerTVMainTabHost({
      componentId,
      getActiveTab: () => activeTabRef.current,
      switchTab: switchActiveTab,
    })
  }, [componentId, switchActiveTab])

  useEffect(() => { setComponentId(COMPONENT_IDS.home, componentId) }, [componentId])
  useEffect(() => {
    mountedRef.current = true
    const refreshTimer = setTimeout(() => { queueFocusRefresh() }, 220)
    // 冷啟動兜底：剛好晚於 TVRemoteFocusController 的 320ms 初始化視窗，確保首焦點穩落內容區
    const coldFocusTimer = setTimeout(() => {
      if (mountedRef.current && pendingFocusContentRef.current && pactAcceptedRef.current && !isTVPactModalVisible()) {
        focusContentPrimary()
      }
    }, 380)
    return () => {
      mountedRef.current = false
      clearTimeout(refreshTimer)
      clearTimeout(coldFocusTimer)
      clearTabSwitchTimer()
      clearFocusRetryTimer()
    }
  }, [clearFocusRetryTimer, clearTabSwitchTimer, focusContentPrimary, queueFocusRefresh])

  // 「推薦」Tab 啟用時同步上報 Hero 首鈕作為內容區入口焦點，並註冊回頂滾動回撥
  const scrollToHero = useCallback((animated = true) => {
    scrollYRef.current = 0
    contentScrollRef.current?.scrollTo({ y: 0, animated })
  }, [])

  useEffect(() => {
    if (activeTab !== 'home') return
    scrollTopCallbackRef.current = () => { scrollToHero(true) }
    const reportHomePrimary = () => {
      const node = playFocus.ref.current as FocusNode
      if (node) handlePrimaryFocusNodeChange(node)
    }
    requestAnimationFrame(reportHomePrimary)
    const timer = setTimeout(() => {
      reportHomePrimary()
      queueFocusRefresh()
    }, 180)
    return () => {
      clearTimeout(timer)
      if (activeTabRef.current !== 'home') scrollTopCallbackRef.current = null
    }
  }, [activeTab, handlePrimaryFocusNodeChange, playFocus.ref, queueFocusRefresh, scrollToHero])

  const handleAcceptPact = useCallback(() => {
    pactAcceptedRef.current = true
    updateSetting({ 'tv.pactAccepted': true, 'common.isAgreePact': true })
    const decision = resolveStartupTabAction({
      pactAccepted: true,
      startupTab: resolveTVStartupTab(settingState.setting['tv.startupTab']),
      alreadyConsumedThisSession: startupTabConsumedThisSession,
    })
    if (decision.consumeSession) {
      startupTabConsumedThisSession = true
      if (decision.targetTab && decision.targetTab !== activeTabRef.current) {
        switchActiveTab(decision.targetTab, { focusContent: true })
        return
      }
    }
    pendingFocusContentRef.current = true
    requestAnimationFrame(() => {
      if (!mountedRef.current) return
      queueFocusRefresh()
      focusContentPrimary()
    })
  }, [focusContentPrimary, queueFocusRefresh, switchActiveTab])

  // 首次同意版權協議後（TVPactModal 解除安裝完成後的 commit），把焦點送進首屏內容首焦點
  useEffect(() => {
    if (!pactAccepted || !pendingFocusContentRef.current) return
    const timer = setTimeout(() => {
      if (mountedRef.current && pendingFocusContentRef.current && !isTVPactModalVisible()) {
        focusContentPrimary()
      }
    }, 120)
    return () => { clearTimeout(timer) }
  }, [focusContentPrimary, pactAccepted])
  useEffect(() => {
    const decision = resolveStartupTabAction({
      pactAccepted,
      startupTab,
      alreadyConsumedThisSession: startupTabConsumedThisSession,
    })
    if (!decision.consumeSession) return
    startupTabConsumedThisSession = true
    if (decision.targetTab && decision.targetTab !== activeTabRef.current) {
      switchActiveTab(decision.targetTab, { focusContent: true })
    } else if (pendingFocusContentRef.current) {
      focusContentPrimary()
    }
  }, [focusContentPrimary, pactAccepted, startupTab, switchActiveTab])

  // 頂欄橫向聚焦 140ms 自動切頁（焦點穩留頂欄不掉焦）
  const handleTopTabFocus = useCallback((tabId: string) => {
    const target = tabId as TVStartupTab
    focusedTabIdRef.current = target
    clearTabSwitchTimer()
    if (target === activeTabRef.current) return
    tabSwitchTimerRef.current = setTimeout(() => {
      tabSwitchTimerRef.current = null
      if (!mountedRef.current || focusedTabIdRef.current !== target) return
      if (!isActiveTVFocusScope(componentId) || isTVDialogActive() || isTVPactModalVisible()) return
      switchActiveTab(target, { focusContent: false })
    }, TV_TAB_FOCUS_DEBOUNCE_MS)
  }, [clearTabSwitchTimer, componentId, switchActiveTab])

  const handleTopTabBlur = useCallback((tabId: string) => {
    if (focusedTabIdRef.current === tabId) {
      focusedTabIdRef.current = null
      clearTabSwitchTimer()
    }
  }, [clearTabSwitchTimer])

  const handleTopTabPress = useCallback((pressedTabId: TVStartupTab) => {
    const action = resolveTVTopBarPressAction({
      activeTab: activeTabRef.current,
      pressedTabId,
    })
    if (action.type === 'focusContent') {
      pendingFocusContentRef.current = true
      focusContentPrimary()
      return
    }
    switchActiveTab(action.targetTab, { focusContent: true })
  }, [focusContentPrimary, switchActiveTab])

  // 防抖視窗早按 ↓ 守衛：焦點已移到目標 Tab 但未滿 140ms 時按下 ↓，立刻切入並落焦新 Tab 首焦點
  useEffect(() => {
    if (!getCachedIsTV()) return
    return onTVRemoteEvent(({ eventType, eventKeyAction }) => {
      if (eventType !== 'down' || eventKeyAction !== 0) return
      if (!isActiveTVFocusScope(componentId) || isTVDialogActive() || isTVPactModalVisible()) return
      const action = resolveTVTopBarDownAction({
        activeTab: activeTabRef.current,
        focusedTabId: focusedTabIdRef.current,
      })
      if (action.type === 'flushAndFocusContent') {
        switchActiveTab(action.targetTab, { focusContent: true })
      }
    })
  }, [componentId, switchActiveTab])

  // 大廠三段式返回鍵：內容區 → 滾頂並回頂欄；非主 Tab 頂欄 → 回主 Tab 頂欄；主 Tab 頂欄 → 退出確認框
  const handleShellBack = useCallback((): boolean => {
    if (isTVPactModalVisible()) return true
    const isTopBarFocused = Boolean(focusedTabIdRef.current) ||
      Object.values(tabRefsMap.current).some(node => isTVTargetRefFocused(node))
    const homeTab = resolveTVStartupTab(settingState.setting['tv.startupTab'])
    const action = resolveTVShellBackAction({
      activeTab: activeTabRef.current,
      homeTab,
      isTopBarFocused,
    })

    if (action.type === 'focusTopBar') {
      clearFocusRetryTimer()
      pendingFocusContentRef.current = false
      scrollTopCallbackRef.current?.()
      const currentTabNode = tabRefsMap.current[activeTabRef.current] ?? activeTabFocus.current
      if (currentTabNode) void focusTVTargetByRef(currentTabNode)
      return true
    }

    if (action.type === 'switchHomeTab') {
      switchActiveTab(action.targetTab, { focusContent: false })
      requestAnimationFrame(() => {
        const targetTabNode = tabRefsMap.current[action.targetTab]
        if (targetTabNode) void focusTVTargetByRef(targetTabNode)
      })
      return true
    }

    showTVDialog({
      title: '退出 ZL-Music',
      message: isPlayRef.current
        ? '當前正在播放音樂，確定要退出應用嗎？'
        : '確定要退出 ZL-Music 嗎？',
      buttons: [
        { label: '繼續使用', tone: 'dark' },
        {
          label: '退出應用',
          tone: 'primary',
          autoFocus: true,
          onPress: () => { exitApp() },
        },
      ],
    })
    return true
  }, [clearFocusRetryTimer, switchActiveTab])

  const isTV = getCachedIsTV()
  useBackHandler(useCallback(() => (isTV ? false : handleShellBack()), [handleShellBack, isTV]))
  useEffect(() => {
    if (!isTV) return
    return registerTVBack({ z: 10, componentId, handler: handleShellBack })
  }, [componentId, handleShellBack, isTV])

  useTVRemoteActions({
    playPause: () => {
      if (isTVPactModalVisible()) return
      if (musicInfo.id) {
        if (activeTabRef.current === 'home') togglePlay()
        pushTVPlayerScreen(componentId)
        return
      }
      switchActiveTab('search', { focusContent: true })
    },
  }, componentId)

  // 排行榜推薦源跟隨排行榜頁選擇（09-22 老闆需求）：
  // 持久化鍵 tv_board_source（History 頁寫入），未選過時回退 sources[0]（酷我）
  const [boardSource, setBoardSource] = useState<LX.OnlineSource | null>(null)
  const readBoardSource = useCallback(() => {
    void getData<LX.OnlineSource>('tv_board_source').then(saved => {
      if (saved && songlistState.sources.includes(saved)) setBoardSource(saved)
    }).catch(() => { })
  }, [])
  useEffect(() => { readBoardSource() }, [readBoardSource])
  useEffect(() => {
    if (activeTab === 'home') readBoardSource()
  }, [activeTab, readBoardSource])
  const songlistSource = boardSource ?? songlistState.sources[0]
  const sortId = songlistSource ? songlistState.sortList[songlistSource]?.[0]?.id : ''

  useEffect(() => {
    let mounted = true
    const load = async() => {
      try {
        const emptySonglistResult: Awaited<ReturnType<typeof getSonglist>> = {
          list: [],
          total: 0,
          page: 1,
          limit: 30,
          maxPage: 1,
          key: null,
          source: songlistSource ?? 'kw',
          tagId: '',
          sortId: sortId ?? '',
        }
        const songlistResult = songlistSource && sortId ? await getSonglist(songlistSource, '', sortId, 1) : emptySonglistResult
        if (!mounted) return
        setSonglists(songlistResult.list.slice(0, 12))
      } catch {
        if (!mounted) return
        setSonglists([])
      }
    }
    void load()
    return () => { mounted = false }
  }, [songlistSource, sortId])

  // 效能關鍵：ref 回撥必須保持穩定引用，並且只在「節點真的換了」時才觸發重新整理。
  const cardRefCallbacks = useRef<Record<string, (node: FocusNode) => void>>({})
  const notifiedCardNodes = useRef<Record<string, FocusNode>>({})

  const getCardRefCallback = (key: string, syncFirst = false) => {
    const cacheKey = `${key}_${syncFirst ? 1 : 0}`
    let callback = cardRefCallbacks.current[cacheKey]
    if (!callback) {
      callback = (node: FocusNode) => {
        cardRefs.current[key] = node
        if (!node) return
        const needSyncFirst = syncFirst && firstCardFocus.ref.current !== node
        if (needSyncFirst) firstCardFocus.ref.current = node as any
        const freshNode = notifiedCardNodes.current[key] !== node
        if (freshNode) notifiedCardNodes.current[key] = node
        if (freshNode || needSyncFirst) queueFocusRefresh()
      }
      cardRefCallbacks.current[cacheKey] = callback
    }
    return callback
  }
  const getActiveTabHandle = () => (activeTabFocus.current ? findNodeHandle(activeTabFocus.current) : null)
  const getCardHandle = (key?: string | null) => (key && cardRefs.current[key] ? findNodeHandle(cardRefs.current[key]) : null)
  const scrollToSonglists = useCallback((animated = true) => {
    const scroller = contentScrollRef.current
    if (!scroller) return
    const top = sectionOffsetRef.current.songlists
    const height = sectionOffsetRef.current.songlistsHeight
    const viewport = viewportHRef.current
    const margin = tvSize(14)
    if (viewport > 0 && height > 0) {
      const bottom = top + height
      const y = scrollYRef.current
      if (bottom > y + viewport - margin) {
        const targetY = Math.min(Math.max(0, top - margin), Math.max(0, bottom - viewport + margin))
        scroller.scrollTo({ y: targetY, animated })
      } else if (top < y + margin) {
        scroller.scrollTo({ y: Math.max(0, top - margin), animated })
      }
      return
    }
    scroller.scrollTo({ y: Math.max(0, top - margin), animated })
  }, [])
  const handleHeroFocusChange = useCallback((focused: boolean) => {
    if (focused) scrollToHero()
  }, [scrollToHero])
  const handleSonglistFocusChange = useCallback((focused: boolean) => {
    if (focused) scrollToSonglists()
  }, [scrollToSonglists])

  // 進入二級頁（播放頁 / 詳情頁 / 歌手頁 / 播放列表 / 改名頁）前記住原焦點，退回主殼時原位無損恢復
  useNavigationComponentDidDisappear(componentId, useCallback(() => {
    clearTabSwitchTimer()
    const current = getActiveTVTargetRef() as FocusNode
    if (current) lastFocusedNodeBeforeLeaveRef.current = current
  }, [clearTabSwitchTimer]))

  // 從二級頁返回主殼時保留當前 Tab，並按優先順序恢復焦點：待落內容首焦點 > 離屏前原位焦點 > 內容首焦點
  useNavigationComponentDidAppear(componentId, useCallback(() => {
    if (activeTabRef.current === 'home') {
      readBoardSource()
    }
    queueFocusRefresh()
    if (!pactAcceptedRef.current || isTVPactModalVisible()) return
    if (pendingFocusContentRef.current) {
      focusContentPrimary()
      return
    }
    const savedNode = lastFocusedNodeBeforeLeaveRef.current
    if (!savedNode) return
    requestAnimationFrame(() => {
      if (!mountedRef.current || !isActiveTVFocusScope(componentId) || isTVDialogActive()) return
      void focusTVTargetByRef(savedNode).then(ok => {
        if (!ok && mountedRef.current && isActiveTVFocusScope(componentId) && !isTVDialogActive()) {
          const fallback = contentPrimaryNodeRef.current ?? tabRefsMap.current[activeTabRef.current]
          if (fallback) void focusTVTargetByRef(fallback)
        }
      })
    })
  }, [componentId, focusContentPrimary, queueFocusRefresh, readBoardSource]))

  const openSonglist = (songlist: ListInfoItem) => {
    pushTVDetailScreen(componentId, { type: 'songlist', id: songlist.id, source: songlist.source, title: songlist.name, subtitle: songlist.desc ?? songlist.author, songlist })
  }

  const tabs = useMemo(
    () => createTVTabs(componentId, activeTab, handleTopTabPress),
    [activeTab, componentId, handleTopTabPress],
  )

  const heroTitle = musicInfo.name || tvText.livingRoom
  const heroSubtitle = musicInfo.id
    ? `${musicInfo.singer || tvText.unknownSinger}${dot}${isPlay ? tvText.playing : tvText.paused}`
    : tvText.allMusicDesc
  const hasSonglists = songlists.length > 0
  const heroNextDownHandle = hasSonglists ? (firstCardFocus.getNodeHandle() ?? undefined) : undefined
  const playHandle = playFocus.getNodeHandle() ?? undefined
  const queueHandle = queueFocus.getNodeHandle() ?? undefined
  const searchHandle = searchFocus.getNodeHandle() ?? undefined

  const handlePendingSearchConsumed = useCallback(() => {
    setPendingSearchKeyword(null)
  }, [])

  return (
    <View style={styles.screenRoot}>
      <TVAppleScaffold image={musicInfo.pic}>
        <TVTopTabs
          items={tabs}
          activeId={activeTab}
          nextFocusDown={contentPrimaryHandle ?? playHandle}
          activeTabRef={activeTabFocus as any}
          tabRefsMap={tabRefsMap as any}
          onActiveTabReady={queueFocusRefresh}
          onTabFocus={handleTopTabFocus}
          onTabBlur={handleTopTabBlur}
          disablePressBlur
          blockDownOnInactiveTabs
          jsPreferredActiveTab
        />

        {activeTab === 'home' ? (
          <ScrollView
            ref={contentScrollRef}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={event => { scrollYRef.current = event.nativeEvent.contentOffset.y }}
            onLayout={event => { viewportHRef.current = event.nativeEvent.layout.height }}
          >
            <View onLayout={event => { sectionOffsetRef.current.hero = event.nativeEvent.layout.y }}>
              <TVHeroShelf kicker={tvText.todayRecommend} title={heroTitle} subtitle={heroSubtitle} image={musicInfo.pic}>
                <TVButton ref={playFocus.ref as any} label={musicInfo.id ? '檢視詳情' : tvText.viewSonglists} tone="dark" onFocus={() => { scrollToHero() }} onTVFocusChange={handleHeroFocusChange} onPress={() => {
                  if (musicInfo.id) { pushTVPlayerScreen(componentId); return }
                  switchActiveTab('mylist', { focusContent: true })
                }} nextFocusUp={getActiveTabHandle() ?? playHandle} nextFocusLeft={playHandle} nextFocusRight={queueHandle ?? searchHandle ?? playHandle} nextFocusDown={hasSonglists ? heroNextDownHandle : playHandle} />
                <TVButton ref={queueFocus.ref as any} label={tvText.playlist} tone="dark" onFocus={() => { scrollToHero() }} onTVFocusChange={handleHeroFocusChange} onPress={() => { pushTVQueueScreen(componentId) }} nextFocusUp={getActiveTabHandle() ?? queueHandle} nextFocusLeft={playHandle ?? queueHandle} nextFocusRight={searchHandle ?? queueHandle} nextFocusDown={hasSonglists ? heroNextDownHandle : queueHandle} />
                <TVButton ref={searchFocus.ref as any} label={tvText.searchSong} tone="dark" onFocus={() => { scrollToHero() }} onTVFocusChange={handleHeroFocusChange} onPress={() => { switchActiveTab('search', { focusContent: true }) }} nextFocusUp={getActiveTabHandle() ?? searchHandle} nextFocusLeft={queueHandle ?? playHandle ?? searchHandle} nextFocusRight={searchHandle} nextFocusDown={hasSonglists ? heroNextDownHandle : searchHandle} />
              </TVHeroShelf>
            </View>

            <View onLayout={event => {
              sectionOffsetRef.current.songlists = event.nativeEvent.layout.y
              sectionOffsetRef.current.songlistsHeight = event.nativeEvent.layout.height
            }}
            >
              <TVShelf title={tvText.recommendSonglist} subtitle={songlistSource ? `${getSourceName(songlistSource)}` : tvText.loading}>
                {songlists.map((item, index) => {
                  const key = `songlist_${item.source}_${item.id}`
                  const nextKey = songlists[index + 1] ? `songlist_${songlists[index + 1].source}_${songlists[index + 1].id}` : null
                  const prevKey = songlists[index - 1] ? `songlist_${songlists[index - 1].source}_${songlists[index - 1].id}` : null
                  const selfHandle = getCardHandle(key) ?? undefined
                  return <TVPosterCard key={key} ref={getCardRefCallback(key, index === 0) as any} title={item.name} subtitle={item.author || tvText.songlist} meta={item.play_count ? `${item.play_count}` : tvText.openSonglist} image={item.img} size="medium" tint={index % 2 ? tvColors.purple : tvColors.primary} onFocus={() => { scrollToSonglists() }} onTVFocusChange={handleSonglistFocusChange} onPress={() => { openSonglist(item) }} nextFocusUp={playHandle ?? getActiveTabHandle() ?? selfHandle} nextFocusLeft={getCardHandle(prevKey) ?? selfHandle} nextFocusRight={getCardHandle(nextKey) ?? selfHandle} nextFocusDown={selfHandle} />
                })}
              </TVShelf>
            </View>
            <View style={styles.bottomSpace} />
          </ScrollView>
        ) : null}

        {activeTab === 'new' ? (
          <TVHistory
            componentId={componentId}
            embedded
            topTabRef={activeTabFocus}
            onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
            onRegisterScrollTop={handleRegisterScrollTop}
          />
        ) : null}

        {activeTab === 'mylist' ? (
          <TVMyList
            componentId={componentId}
            embedded
            topTabRef={activeTabFocus}
            onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
            onRegisterScrollTop={handleRegisterScrollTop}
          />
        ) : null}

        {activeTab === 'search' ? (
          <TVSearch
            componentId={componentId}
            embedded
            topTabRef={activeTabFocus}
            onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
            onRegisterScrollTop={handleRegisterScrollTop}
            pendingSearchKeyword={pendingSearchKeyword}
            onPendingSearchKeywordConsumed={handlePendingSearchConsumed}
          />
        ) : null}

        {activeTab === 'preferences' ? (
          <TVPreferences
            componentId={componentId}
            embedded
            topTabRef={activeTabFocus}
            onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
            onRegisterScrollTop={handleRegisterScrollTop}
          />
        ) : null}

        {activeTab === 'settings' ? (
          <TVSettings
            componentId={componentId}
            embedded
            topTabRef={activeTabFocus}
            onPrimaryFocusNodeChange={handlePrimaryFocusNodeChange}
            onRegisterScrollTop={handleRegisterScrollTop}
          />
        ) : null}

        {/* 版本構建標記（僅在推薦主頁展示，避免遮擋其他頁右下角控制元件） */}
        {activeTab === 'home' ? (
          <View style={styles.buildMark} pointerEvents="none">
            <TVText variant="caption" color={palette.dimText}>{`v${BUILD_VERSION} · ${BUILD_CODE}`}</TVText>
          </View>
        ) : null}
      </TVAppleScaffold>
      <TVPactModal visible={shouldShowTVPactModal(pactAccepted)} onAccept={handleAcceptPact} />
    </View>
  )
}

const styles: Record<string, ViewStyle | any> = {
  screenRoot: { flex: 1 },
  bottomSpace: { height: 60 },
  buildMark: { position: 'absolute', right: tvSize(10), bottom: tvSize(6) },
}

export default memo(TVHome)
