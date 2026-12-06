import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { ScrollView, View, findNodeHandle, type TextStyle, type ViewStyle } from 'react-native'
import TVAppleScaffold from '@/components/TV/TVAppleScaffold'
import TVTopTabs from '@/components/TV/TVTopTabs'
import TVText from '@/components/TV/TVText'
import TVPosterCard from '@/components/TV/TVPosterCard'
import TVGlassPanel from '@/components/TV/TVGlassPanel'
import type Focusable from '@/components/TV/Focusable'
import { tvColors, tvSize } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { useMyList } from '@/store/list/hook'
import { getListMusics } from '@/core/list'
import { getPicUrl } from '@/core/music/online'
import { getTVUserListCovers, resolvePlaylistCover, saveTVUserListCover, subscribeTVUserListCovers } from '@/core/tvListCovers'
import { debugLog } from '@/utils/nativeModules/utils'
import { LIST_IDS } from '@/config/constant'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { pushTVDetailScreen, pushTVPlayerScreen, pushTVRenameScreen } from '@/navigation/navigation'
import { useTVFocusRef } from '@/components/TV/useTVFocusRef'
import { useTVFocusRefresh } from '@/components/TV/useTVFocusRefresh'
import { useTVNavigationBack } from '@/utils/hooks/useTVNavigationBack'
import { useTVRemoteActions } from '@/utils/hooks/useTVRemoteActions'
import { tvText } from './labels'
import { createTVTabs, getSourceName } from './utils'
import type { TVTabPanelProps } from './tvTabShell'

type FocusNode = ComponentRef<typeof Focusable> | null
type FocusRefMap = Record<string, FocusNode>
interface SonglistResult { ok: boolean, message: string }

// 手機端匯入/改名/刪除的結果快取在模組級：本頁被切走再回來時元件會重新掛載、
// state 會被重置，這裡留一份，保證使用者回到本頁仍能看到「上次的結果」。
let lastSonglistResultCache: SonglistResult | null = null

// 面板內邊距。抽成常量是為了讓「聚焦滾動」的座標換算與 styles.panel 用同一個值，不會各寫一份。
const PANEL_PADDING = tvSize(28)

function TVMyList({
  componentId,
  embedded,
  topTabRef,
  onPrimaryFocusNodeChange,
  onRegisterScrollTop,
}: TVTabPanelProps) {
  const palette = useTVTheme()
  const musicInfo = usePlayerMusicInfo()
  const allLists = useMyList()
  // 「我的歌單」只展示使用者自己建的（含手機匯入的）列表，試聽列表/我的收藏不在這裡重複出現
  const userSonglists = useMemo(
    () => allLists.filter((item): item is LX.List.UserListInfo => item.id !== LIST_IDS.DEFAULT && item.id !== LIST_IDS.LOVE),
    [allLists],
  )
  // 卡片帶歌曲數：自動命名的歌單名幾乎一樣，沒數量分不出哪張是哪張（09-19 實測：加完歌不知道加到哪張了）；
  // 歌單內容/列表結構變化時即時重算，從播放列表加完歌回本頁，數量立刻更新
  const [songCounts, setSongCounts] = useState<Record<string, number>>({})
  // 卡片封面：優先取收藏時儲存的歌單封面 → 歌單內第一首帶封面的歌曲 → 非同步向平臺補拉首曲封面並持久化
  const [cardCovers, setCardCovers] = useState<Record<string, string>>({})
  const [savedCovers, setSavedCovers] = useState<Record<string, string>>({})
  useEffect(() => subscribeTVUserListCovers(setSavedCovers), [])

  useEffect(() => {
    let mounted = true
    const load = async() => {
      const storedCovers = await getTVUserListCovers()
      const targetIds = [LIST_IDS.LOVE, ...userSonglists.map(list => list.id)]
      const missingOnline: Array<{ listId: string, music: LX.Music.MusicInfoOnline }> = []
      const results = await Promise.all(targetIds.map(async(id): Promise<[string, number, string]> => {
        const musics = await getListMusics(id)
        // 「我的收藏」不讀持久化封面，始終跟隨當前收藏歌曲（清空後自動回退音符圖示）
        const savedForId = id === LIST_IDS.LOVE ? undefined : storedCovers[id]
        const pic = resolvePlaylistCover(
          savedForId,
          musics as unknown as ReadonlyArray<{ meta?: { picUrl?: string | null }, pic?: string | null }>,
        )
        if (!pic && musics.length) {
          const firstOnline = musics.find((m): m is LX.Music.MusicInfoOnline => m.source !== 'local')
          if (firstOnline) missingOnline.push({ listId: id, music: firstOnline })
        }
        return [id, musics.length, pic]
      }))
      if (!mounted) return
      setSongCounts(Object.fromEntries(results.map(([id, count]) => [id, count])))
      setCardCovers(Object.fromEntries(results.map(([id, , pic]) => [id, pic])))
      // 對歌單內歌曲不自帶 picUrl 的平臺（如部分 KW/KG 收藏歌單），靜默補拉首曲真實專輯圖並快取
      for (const entry of missingOnline.slice(0, 6)) {
        void getPicUrl({ musicInfo: entry.music, listId: entry.listId, isRefresh: false, allowToggleSource: false })
          .then(url => {
            if (!mounted || !url) return
            setCardCovers(prev => (prev[entry.listId] ? prev : { ...prev, [entry.listId]: url }))
            if (entry.listId !== LIST_IDS.LOVE) {
              void saveTVUserListCover(entry.listId, url)
            }
          })
          .catch(() => {})
      }
    }
    void load()
    const handleMusicUpdate = (ids: string[]) => {
      if (ids.some(id => id === LIST_IDS.LOVE || userSonglists.some(list => list.id === id))) void load()
    }
    const handleListsChanged = () => { void load() }
    global.app_event.on('myListMusicUpdate', handleMusicUpdate)
    global.state_event.on('mylistUpdated', handleListsChanged)
    return () => {
      mounted = false
      global.app_event.off('myListMusicUpdate', handleMusicUpdate)
      global.state_event.off('mylistUpdated', handleListsChanged)
    }
  }, [userSonglists])
  // 手機端操作歌單的結果（由設定頁廣播），直接顯示在本頁
  const [importResult, setImportResult] = useState<SonglistResult | null>(() => lastSonglistResultCache)
  const firstCardFocus = useTVFocusRef()
  const cardRefs = useRef<FocusRefMap>({})
  const listRefresh = useTVFocusRefresh()
  // 頂部導航接線契約：首排卡片按上直達導航欄（不接的話靠幾何回退兜底，佈局一變就脆）
  const activeTabFocus = useRef<FocusNode>(null)
  const getActiveTabHandle = () => {
    const node = embedded ? topTabRef?.current : activeTabFocus.current
    return node ? findNodeHandle(node) : null
  }

  // ── 「聚焦即滾動」 ──────────────────────────────────────────────
  // 本頁 ScrollView 原先沒有任何滾動管理：卡片換行到第二排及以後時，整排在螢幕外，
  // 但焦點引擎用 measureInWindow 仍量得到（rect 只是 y 越界）→ 焦點能移過去、使用者卻看不見。
  // Home.tsx 已有同款做法；這裡按「聚焦到哪張卡，就把那張卡所在的【整排】露出來」實現，
  // 比 Home 多一步：Home 每屏只有一排（shelf），本頁是 flexWrap 多排網格，只滾到面板頂不夠
  // （實測 960x540dp 6 張卡時仍有 5 張在屏外）。
  const contentScrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const scrollYRef = useRef(0) // 當前滾動位移（onScroll，僅寫 ref → 不觸發重渲染）
  const viewportHRef = useRef(0) // ScrollView 可視高度（onLayout）
  const panelTopRef = useRef(0) // 面板在「滾動內容」座標系裡的 y（onLayout 掛在 ScrollView 直接子節點）
  const cardBoxes = useRef<Record<string, { y: number, height: number }>>({})
  const [gridCols, setGridCols] = useState(4)
  const [gridCardWidth, setGridCardWidth] = useState(tvSize(226))

  const recordCardBox = (key: string, y: number, height: number) => {
    const prev = cardBoxes.current[key]
    if (prev && prev.y === y && prev.height === height) return
    cardBoxes.current[key] = { y, height }
  }

  const allCardKeys = useMemo(
    () => ['mylist_love', ...userSonglists.map(item => `mylist_${item.id}`)],
    [userSonglists],
  )
  const getCardHandle = (key?: string | null) => (key && cardRefs.current[key] ? findNodeHandle(cardRefs.current[key]) : null)

  // 首排卡片獲焦時回滾 y=0 完整露出頁頭；其餘排僅在未完整入屏時滾最小距離
  const revealCardRow = useCallback((key: string) => {
    const scroller = contentScrollRef.current
    const idx = allCardKeys.indexOf(key)
    if (!scroller) return
    if (idx >= 0 && idx < gridCols) {
      if (scrollYRef.current > 0) scroller.scrollTo({ y: 0, animated: true })
      return
    }
    const box = cardBoxes.current[key]
    const viewport = viewportHRef.current
    if (!box || viewport <= 0) return
    const margin = tvSize(12)
    // 卡片是 grid 的直接子節點，onLayout.y 相對 grid；grid 又在面板內、距面板頂一個 PANEL_PADDING
    const rowTop = panelTopRef.current + PANEL_PADDING + box.y
    const rowBottom = rowTop + box.height
    const y = scrollYRef.current
    if (rowBottom > y + viewport - margin) {
      scroller.scrollTo({ y: rowBottom - viewport + margin, animated: true })
    } else if (rowTop < y + margin) {
      scroller.scrollTo({ y: Math.max(0, rowTop - margin), animated: true })
    }
  }, [allCardKeys, gridCols])

  useEffect(() => {
    const handleImportResult = (result: SonglistResult) => {
      lastSonglistResultCache = result
      setImportResult(result)
    }
    global.app_event.on('songlistImportResult', handleImportResult)
    return () => { global.app_event.off('songlistImportResult', handleImportResult) }
  }, [])

  // 頁面掛載後補一次延遲重新整理：首次渲染時卡片 ref 為空 → 頂部 Tab 的 nextFocusDown 拿不到控制代碼，
  // 引擎找不到「下」的目標，焦點會「懸空」。
  const mountRefreshRef = useRef(false)
  useEffect(() => {
    if (mountRefreshRef.current) return
    mountRefreshRef.current = true
    const timer = setTimeout(() => { listRefresh() }, 350)
    return () => { clearTimeout(timer) }
  }, [listRefresh])

  useTVNavigationBack(embedded ? undefined : componentId)
  useTVRemoteActions({
    playPause: () => { if (musicInfo.id) pushTVPlayerScreen(componentId) },
  }, componentId, { enabled: !embedded })

  const primaryFocusCbRef = useRef(onPrimaryFocusNodeChange)
  primaryFocusCbRef.current = onPrimaryFocusNodeChange
  useEffect(() => {
    return () => { primaryFocusCbRef.current?.(null) }
  }, [])
  useEffect(() => {
    if (!onRegisterScrollTop) return
    onRegisterScrollTop(() => {
      scrollYRef.current = 0
      contentScrollRef.current?.scrollTo({ y: 0, animated: true })
    })
    return () => { onRegisterScrollTop(null) }
  }, [onRegisterScrollTop])

  // 效能關鍵：ref 回撥必須保持穩定引用，並且只在「節點真的換了」時才觸發重新整理。
  // 若每次渲染都新建箭頭函式，React 會在每次提交時先以 null、再以節點呼叫它，
  // cardRefs 裡的引用隨之看似變化 → listRefresh() → setState → 再渲染，
  // 於是形成每幀一次的重渲染死迴圈，遙控器移動焦點會明顯示卡頓。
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
        if (needSyncFirst) {
          firstCardFocus.ref.current = node as any
          primaryFocusCbRef.current?.(node)
        }
        const freshNode = notifiedCardNodes.current[key] !== node
        if (freshNode) notifiedCardNodes.current[key] = node
        if (freshNode || needSyncFirst) listRefresh()
      }
      cardRefCallbacks.current[cacheKey] = callback
    }
    return callback
  }

  const openMySonglist = (list: LX.List.UserListInfo) => {
    pushTVDetailScreen(componentId, { type: 'userlist', id: list.id, title: list.name, subtitle: list.source ? getSourceName(list.source) : undefined, source: list.source, userlist: list })
  }

  // 長按鏈路埋點：手機頁執行日誌可查，長按失靈時日誌缺哪一環問題就在哪一環
  // （v1.9.25 老闆拍板：歌單增刪全部集中在手機頁——電視端長按只保留「改名」，
  //  屏上鍵盤可輸入，輸不了中文時引導去手機頁）
  const handleManageSonglistLogged = (list: LX.List.UserListInfo) => {
    debugLog(`長按改名: ${list.name}`)
    pushTVRenameScreen(componentId, { id: list.id, name: list.name })
  }

  const hasLists = userSonglists.length > 0

  const contentBody = (
    <ScrollView
      ref={contentScrollRef}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.content}
      scrollEventThrottle={16}
      onScroll={(e) => { scrollYRef.current = e.nativeEvent.contentOffset.y }}
      onLayout={(e) => { viewportHRef.current = e.nativeEvent.layout.height }}
    >
      <View style={styles.header}>
        <TVText variant="pageTitle">{tvText.mySonglists}</TVText>
        <TVText variant="body" color={palette.subtext} style={styles.subtitle}>{hasLists ? `${userSonglists.length} ${tvText.songlist}` : tvText.emptyMySonglists}</TVText>
        <TVText variant="caption" color={palette.dimText} style={styles.hint}>{tvText.myListHint}</TVText>
        <TVText variant="caption" color={palette.dimText} style={styles.hint}>歌單的新建 / 匯入 / 刪除 / 改名請在手機頁操作：設定 → 手機掃碼匯入</TVText>
      </View>
      {/* TVGlassPanel 只透傳 style/accent、不接受 onLayout，量不到面板在【滾動內容座標系】裡的 y；
          這裡外套一層透明 View 專門取這個 y，作為 revealCardRow 的座標基準 */}
      <View onLayout={(e) => { panelTopRef.current = e.nativeEvent.layout.y }}>
        <TVGlassPanel style={styles.panel}>
          <View
            style={styles.grid}
            onLayout={(e) => {
              const usableW = Math.max(0, e.nativeEvent.layout.width - 2)
              const minCardW = tvSize(188)
              const gap = tvSize(18)
              const nextCols = Math.max(2, Math.floor((usableW + gap) / (minCardW + gap)))
              const nextWidth = Math.max(120, Math.floor((usableW - gap * (nextCols - 1)) / nextCols))
              setGridCols(prev => (prev === nextCols ? prev : nextCols))
              setGridCardWidth(prev => (Math.abs(prev - nextWidth) <= 1 ? prev : nextWidth))
            }}
          >
            {/* 「我的收藏」常駐卡（v1.9.25 起是本頁第一張卡，接管首卡焦點同步）：
                歌單的新建/匯入/刪除/改名全部集中在手機頁（老闆拍板），本頁不再放匯入入口卡 */}
            {(() => {
              const cardNav = (cardIndex: number, key: string) => {
                const total = allCardKeys.length
                const cols = Math.max(1, gridCols)
                const row = Math.floor(cardIndex / cols)
                const col = cardIndex % cols
                const lastRow = Math.floor((total - 1) / cols)
                const selfHandle = getCardHandle(key) ?? undefined
                const upKey = row === 0 ? null : allCardKeys[cardIndex - cols]
                const downKey = cardIndex + cols < total
                  ? allCardKeys[cardIndex + cols]
                  : (row < lastRow ? allCardKeys[total - 1] : null)
                const leftKey = col === 0 ? null : allCardKeys[cardIndex - 1]
                const rightKey = (col === cols - 1 || cardIndex === total - 1) ? null : allCardKeys[cardIndex + 1]
                return {
                  nextFocusUp: row === 0 ? (getActiveTabHandle() ?? selfHandle) : (getCardHandle(upKey) ?? selfHandle),
                  nextFocusDown: downKey ? (getCardHandle(downKey) ?? selfHandle) : selfHandle,
                  nextFocusLeft: leftKey ? (getCardHandle(leftKey) ?? selfHandle) : selfHandle,
                  nextFocusRight: rightKey ? (getCardHandle(rightKey) ?? selfHandle) : selfHandle,
                }
              }
              return (
                <>
                  <TVPosterCard
                    key="mylist_love"
                    ref={getCardRefCallback('mylist_love', true) as any}
                    title="我的收藏"
                    subtitle={`收藏 · ${songCounts[LIST_IDS.LOVE] ?? '…'} 首`}
                    size="medium"
                    cardWidth={gridCardWidth}
                    tint={tvColors.warn}
                    coverFallback="music"
                    image={cardCovers[LIST_IDS.LOVE] || undefined}
                    onPress={() => {
                      pushTVDetailScreen(componentId, { type: 'userlist', id: LIST_IDS.LOVE, title: '我的收藏', subtitle: '收藏', userlist: { id: LIST_IDS.LOVE, name: '我的收藏', locationUpdateTime: null } as unknown as LX.List.UserListInfo })
                    }}
                    onFocus={() => { revealCardRow('mylist_love') }}
                    onLayout={(e) => { recordCardBox('mylist_love', e.nativeEvent.layout.y, e.nativeEvent.layout.height) }}
                    {...cardNav(0, 'mylist_love')}
                  />
                  {userSonglists.map((item, index) => {
                    const key = `mylist_${item.id}`
                    return (
                      <TVPosterCard
                        key={key}
                        ref={getCardRefCallback(key) as any}
                        title={item.name}
                        subtitle={`${item.source ? getSourceName(item.source) : tvText.songlist} · ${songCounts[item.id] ?? '…'} 首`}
                        meta={tvText.longPressManage}
                        size="medium"
                        cardWidth={gridCardWidth}
                        tint={index % 2 ? tvColors.primary : tvColors.purple}
                        coverFallback="music"
                        image={(savedCovers[item.id] || cardCovers[item.id]) || undefined}
                        onPress={() => { openMySonglist(item) }}
                        onLongPress={() => { handleManageSonglistLogged(item) }}
                        onFocus={() => { revealCardRow(key) }}
                        onLayout={(e) => { recordCardBox(key, e.nativeEvent.layout.y, e.nativeEvent.layout.height) }}
                        {...cardNav(index + 1, key)}
                      />
                    )
                  })}
                </>
              )
            })()}
          </View>
          {importResult
            ? <TVText variant="caption" color={importResult.ok ? palette.accentText : palette.warnText} style={styles.resultLine}>{`${tvText.lastImportResult}${importResult.message}`}</TVText>
            : null}
        </TVGlassPanel>
      </View>
    </ScrollView>
  )

  if (embedded) return contentBody

  return (
    <TVAppleScaffold image={musicInfo.pic}>
      <TVTopTabs items={createTVTabs(componentId, 'mylist')} activeId="mylist" backComponentId={componentId} hasTVPreferredFocus nextFocusDown={firstCardFocus.getNodeHandle() ?? undefined} activeTabRef={activeTabFocus} onActiveTabReady={listRefresh} />
      {contentBody}
    </TVAppleScaffold>
  )
}

const styles: Record<string, ViewStyle | TextStyle | any> = {
  content: { paddingBottom: tvSize(40) },
  header: { marginBottom: tvSize(20) },
  subtitle: { marginTop: tvSize(8) },
  hint: { marginTop: tvSize(10) },
  panel: { padding: PANEL_PADDING },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: tvSize(18) },
  // 入口卡：與歌單卡同排的方形卡（寬度沿用原來的 460），用「虛線邊框 + ＋ 號」與歌單卡區分，
  // 刻意不改成獨佔整行的橫幅 —— 橫幅會造成明顯佈局位移，而焦點可達性已由引擎「同帶優先」解決，
  // 卡片換行後的可見性由本頁新補的「聚焦即滾動」保證。
  importCard: {
    width: tvSize(460),
    borderRadius: tvSize(18),
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: tvColors.border,
    backgroundColor: 'rgba(255,255,255,0.04)',
    padding: tvSize(18),
    gap: tvSize(8),
  },
  importCardFocus: { borderColor: tvColors.primaryHigh, borderStyle: 'solid', backgroundColor: 'rgba(255,255,255,0.08)' },
  importHead: { flexDirection: 'row', alignItems: 'center', gap: tvSize(10) },
  importPlus: { color: tvColors.primaryHigh },
  emptyHint: { lineHeight: tvSize(22) },
  resultLine: { marginTop: tvSize(16), lineHeight: tvSize(22) },
}

export default memo(TVMyList)
