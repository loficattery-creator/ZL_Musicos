import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Image, Pressable, ScrollView, Text, View, findNodeHandle, type TextStyle, type ViewStyle } from 'react-native'
import TVAppleScaffold from '@/components/TV/TVAppleScaffold'
import TVTopTabs from '@/components/TV/TVTopTabs'
import TVText from '@/components/TV/TVText'
import TVGlassPanel from '@/components/TV/TVGlassPanel'
import TVSourceManagerModal, { type TVSourceManagerItem } from '@/components/TV/TVSourceManagerModal'
import ScriptImportExport, { type ScriptImportExportType } from '@/screens/Home/Views/Setting/settings/Basic/UserApiEditModal/ScriptImportExport'
import { isTVDialogVisible, showTVDialog, type TVDialogButtonConfig } from '@/components/TV/TVDialog'
import Focusable from '@/components/TV/Focusable'
import { tvColors, tvFont, tvSize } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { useSettingValue } from '@/store/setting/hook'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useStatus, useUserApiList } from '@/store/userApi/hook'
import apiSourceInfo from '@/utils/musicSdk/api-source-info'
import { resolveFallbackApiSource, setApiSource } from '@/core/apiSource'
import { updateSetting } from '@/core/common'
import { debugLog, generateQRCodeBase64, onTVRemoteEvent } from '@/utils/nativeModules/utils'
import { removeUserApi, setUserApiAllowShowUpdateAlert } from '@/core/userApi'
import { confirmDialog } from '@/utils/tools'
import { startTvLanSession, stopTvLanSession, subscribeTvLanSession } from '@/core/tvLan'
import { TV_PRESET_USER_API_CANDIDATES } from '@/config/tvPresetUserApi'
import { useTVFocusRef } from '@/components/TV/useTVFocusRef'
import { useTVFocusRefresh } from '@/components/TV/useTVFocusRefresh'
import { focusTVTargetByRef, getActiveTVFocusScope, isActiveTVFocusScope, setTVDialogActive } from '@/components/TV/tvFocusManager'
import { registerTVBack } from '@/components/TV/tvBackManager'
import { pushTVPlayerScreen } from '@/navigation/navigation'
import { useNavigationComponentDidDisappear } from '@/navigation/hooks'
import { useTVNavigationBack } from '@/utils/hooks/useTVNavigationBack'
import { useTVRemoteActions } from '@/utils/hooks/useTVRemoteActions'
import { dot, tvText } from './labels'
import { createTVTabs, getSourceName } from './utils'
import type { TVTabPanelProps } from './tvTabShell'

interface SourceItem {
  id: string
  name: string
  desc?: string
  status?: string
}

type FocusNode = ComponentRef<typeof Focusable> | null
// 原生區域網服務（LanImportServer）是【單例】，生命週期比本頁長：
// 一旦起來就會一直跑到 stopServer() 為止。因此同一時刻只能有一個 Settings 例項「擁有」這個會話，
// 否則從設定頁再 push 一個設定頁時，同一次手機提交會被兩個例項各處理一遍（歌單被匯入兩遍）。

const settingsScopeIds = new Set<string>()
/** 當前棧頂活動屏是否已經是設定頁（防止首頁 10s 自動更新彈窗疊推第二層設定頁） */
export const isTVSettingsScreenActive = () => {
  const active = getActiveTVFocusScope()
  return !!active && settingsScopeIds.has(active)
}

// 音樂音質四檔（v1.9.23）：寫 player.playQuality，核心鏈路按歌逐首自動降檔（getPlayQuality）
const QUALITY_OPTIONS: Array<{ q: LX.Quality, label: string, short: string }> = [
  { q: '128k', label: '流暢 · 128K', short: '流暢' },
  { q: '320k', label: '高畫質 · 320K', short: '高畫質' },
  { q: 'flac', label: '無損 · FLAC', short: '無損' },
  { q: 'flac24bit', label: 'Hi-Res · FLAC 24bit', short: 'Hi-Res' },
]
const qualityLabel = (q: LX.Quality) => QUALITY_OPTIONS.find(o => o.q == q)?.label ?? q
const qualityShortLabel = (q: LX.Quality) => QUALITY_OPTIONS.find(o => o.q == q)?.short ?? q
// 當前音源申報的最高音質：global.lx.qualityList 在源初始化時填充（只覆蓋使用中的源），
// 未安裝/未初始化的源要切過去用一次才知道
const getMaxSupportedQuality = (): LX.Quality | null => {
  const all = new Set<LX.Quality>()
  for (const qs of Object.values(global.lx.qualityList ?? {})) qs?.forEach(q => all.add(q))
  for (let i = QUALITY_OPTIONS.length - 1; i >= 0; i--) {
    if (all.has(QUALITY_OPTIONS[i].q)) return QUALITY_OPTIONS[i].q
  }
  return null
}

function TVSettings({
  componentId,
  embedded,
  topTabRef,
  onPrimaryFocusNodeChange,
  onRegisterScrollTop,
}: TVTabPanelProps) {
  const palette = useTVTheme()
  const apiSource = useSettingValue('common.apiSource')
  const playQuality = useSettingValue('player.playQuality')
  const removedSources = useSettingValue('common.tvRemovedSources')
  const alertsMigrated = useSettingValue('common.tvUpdateAlertsOffMigrated')
  const musicInfo = usePlayerMusicInfo()
  const userApiList = useUserApiList()
  const apiStatus = useStatus()
  const [importMessage, setImportMessage] = useState('')
  const mountedRef = useRef(true)
  const sourceRowFocus = useTVFocusRef()
  const qualityRowFocus = useTVFocusRef()
  const lanRowFocus = useTVFocusRef()
  const [sourceModalVisible, setSourceModalVisible] = useState(false)
  const localScriptImportRef = useRef<ScriptImportExportType>(null)
  const [qrImage, setQrImage] = useState('')
  // 二維碼對應的完整網址（含一次性 token）：顯示在二維碼下方——
  // 電腦模擬器測試時網路是 NAT 隔離的（手機掃了也連不進模擬器），可在電腦上
  // `adb forward tcp:9527 tcp:9527` 後用瀏覽器直接開啟；也是掃碼失敗的兜底入口
  const [qrUrl, setQrUrl] = useState('')
  const [lanRunning, setLanRunning] = useState(false)
  const qrOpenSeqRef = useRef(0)
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const scrollYRef = useRef(0)
  const viewportHRef = useRef(0)
  const panelTopRef = useRef(0)
  const rowBoxRef = useRef<Record<string, { y: number, height: number }>>({})
  const settingsFocusRefresh = useTVFocusRefresh()
  // 頂部導航接線契約：首行按上直達導航欄
  const activeTabFocus = useRef<FocusNode>(null)
  const getActiveTabHandle = () => {
    const node = embedded ? topTabRef?.current : activeTabFocus.current
    return node ? findNodeHandle(node) : null
  }
  const primaryFocusCbRef = useRef(onPrimaryFocusNodeChange)
  primaryFocusCbRef.current = onPrimaryFocusNodeChange

  useEffect(() => {
    mountedRef.current = true
    settingsScopeIds.add(componentId)
    const reportPrimary = () => {
      const target = sourceRowFocus.ref.current as FocusNode
      if (target) primaryFocusCbRef.current?.(target)
    }
    requestAnimationFrame(reportPrimary)
    // 首幀掛載後補刷一次焦點控制代碼，保證四行 nextFocusUp/Down/Left/Right 鎖邊全部就位
    const refreshTimer = setTimeout(() => {
      reportPrimary()
      settingsFocusRefresh()
    }, 200)
    return () => {
      mountedRef.current = false
      settingsScopeIds.delete(componentId)
      primaryFocusCbRef.current?.(null)
      clearTimeout(refreshTimer)
    }
  }, [componentId, settingsFocusRefresh, sourceRowFocus.ref])

  useEffect(() => {
    if (!onRegisterScrollTop) return
    onRegisterScrollTop(() => {
      scrollYRef.current = 0
      scrollRef.current?.scrollTo({ y: 0, animated: true })
    })
    return () => { onRegisterScrollTop(null) }
  }, [onRegisterScrollTop])

  useTVNavigationBack(embedded ? undefined : componentId)
  useTVRemoteActions({ playPause: () => { if (musicInfo.id) pushTVPlayerScreen(componentId) } }, componentId, { enabled: !embedded })

  useEffect(() => {
    if (alertsMigrated || !userApiList.length) return
    updateSetting({ 'common.tvUpdateAlertsOffMigrated': true })
    for (const api of userApiList) {
      if (api.allowShowUpdateAlert) void setUserApiAllowShowUpdateAlert(api.id, false)
    }
  }, [alertsMigrated, userApiList])

  const defaultSources = useMemo<SourceItem[]>(() => apiSourceInfo.filter(item => !removedSources.includes(item.id)).map(item => ({
    id: item.id,
    name: getSourceName(item.id) || item.name,
    desc: item.disabled ? tvText.unavailable : tvText.builtinSource,
    status: item.disabled ? tvText.unavailable : tvText.available,
  })), [removedSources])

  const presetSources = useMemo<SourceItem[]>(() => TV_PRESET_USER_API_CANDIDATES.filter(item => !removedSources.includes(item.id)).map(item => ({
    id: item.id,
    name: getSourceName(item.id),
    desc: `TV ${tvText.preset}${tvText.userApi}`,
    status: apiSource === item.id ? (apiStatus.status ? tvText.loaded : apiStatus.message === 'initing' ? tvText.loading : tvText.loadFailed) : tvText.preset,
  })), [apiSource, apiStatus.message, apiStatus.status, removedSources])

  // 不再插入 id='' 的偽「聚合音源」佔位項（底層 apiSource='' 是未選源，選了所有歌必報 Api is not found）
  const baseSources = useMemo<SourceItem[]>(() => ([
    ...presetSources,
    ...defaultSources,
  ]), [defaultSources, presetSources])

  const userApiById = useMemo(() => new Map(userApiList.map(item => [item.id, item])), [userApiList])
  const allSources = useMemo<SourceItem[]>(() => [
    ...userApiList.map(item => ({
      id: item.id,
      name: item.name,
      desc: item.version ? `${tvText.userApi}${dot}v${item.version}` : tvText.userApi,
      status: apiSource === item.id ? (apiStatus.status ? tvText.loaded : apiStatus.message === 'initing' ? tvText.loading : tvText.loadFailed) : '',
    })),
    ...baseSources,
  ], [apiSource, apiStatus.message, apiStatus.status, baseSources, userApiList])

  // 視口感知最小滾動：1080p 下 4 行一屏全裝下（純 no-op）；小屏或文案展開時
  // 保證「整張卡片（標題 + 說明 + 右側膠囊）」一起完整入屏，徹底杜絕文字被頂走裁切
  const revealSettingRow = useCallback((rowKey: 'source' | 'quality' | 'lan') => {
    const scroller = scrollRef.current
    if (!scroller) return
    if (rowKey === 'source') {
      if (scrollYRef.current > 0) scroller.scrollTo({ y: 0, animated: true })
      return
    }
    const box = rowBoxRef.current[rowKey]
    const viewport = viewportHRef.current
    if (!box || viewport <= 0) return
    const margin = tvSize(20)
    const top = panelTopRef.current + tvSize(22) + box.y
    const bottom = top + box.height
    const y = scrollYRef.current
    if (bottom > y + viewport - margin) {
      scroller.scrollTo({ y: Math.max(0, bottom - viewport + margin), animated: true })
    } else if (top < y + margin) {
      scroller.scrollTo({ y: Math.max(0, top - margin), animated: true })
    }
  }, [])

  // 手機互聯會話狀態（v1.9.25 全域性單例化：二維碼只是展示視窗，會話獨立於本元件存活）
  const [tvLanSession, setTvLanSessionState] = useState({ running: false, url: '', phoneConnected: false })
  useEffect(() => subscribeTvLanSession(setTvLanSessionState), [])
  // 簡化語義（v1.9.25 老闆拍板）：不跟蹤即時線上——掃碼連上顯示「已連上」後不再變；
  // 只有長按確認退出後顯示「已關閉手機互聯」，重新開啟時復位
  const [everStopped, setEverStopped] = useState(false)

  const handleOpenLanImport = async() => {
    const seq = ++qrOpenSeqRef.current
    try {
      // 會話的開啟/事件處理/快照推送都在全域性單例裡（src/core/tvLan.ts）；
      // 這裡只負責生成並展示二維碼。URL 帶一次性 token：服務綁 0.0.0.0，沒鑑權的話同區域網任意裝置都能操作
      const session = await startTvLanSession()
      if (!mountedRef.current || seq !== qrOpenSeqRef.current || !isActiveTVFocusScope(componentId)) return
      setEverStopped(false)
      const qr = await generateQRCodeBase64(session.url, 560)
      if (!mountedRef.current || seq !== qrOpenSeqRef.current || !isActiveTVFocusScope(componentId)) return
      setQrUrl(session.url)
      setQrImage(qr)
      setLanRunning(true)
    } catch (err: unknown) {
      if (!mountedRef.current || seq !== qrOpenSeqRef.current || !isActiveTVFocusScope(componentId)) return
      const detail = err instanceof Error ? err.message : ''
      const message = detail ? `${tvText.lanStartFailed}：${detail}` : tvText.lanStartFailed
      showTVDialog({
        title: tvText.lanStartFailed,
        message,
        buttons: [{ label: tvText.knowIt, tone: 'primary' }],
      })
    }
  }

  // 收起二維碼彈層——只是隱藏展示，手機頁連線保持（v1.9.25 老闆實測反饋：
  // 「返回/OK 關二維碼導致手機頁斷連」——斷開只能走長按按鈕 → 確認 → stopTvLanSession）
  const handleCloseLanImport = useCallback(() => {
    qrOpenSeqRef.current += 1
    setLanRunning(false)
    setQrImage('')
    setQrUrl('')
  }, [])
  // 離開設定頁（例如手機遠端搜歌直接拉起搜尋頁）時自動收起彈層，釋放 setTVDialogActive 防止凍結前臺頁
  const handleDisappearCleanup = useCallback(() => {
    setSourceModalVisible(false)
    handleCloseLanImport()
  }, [handleCloseLanImport])
  useNavigationComponentDidDisappear(componentId, handleDisappearCleanup)

  const handleStopLanSession = useCallback(() => {
    if (isTVDialogVisible()) return // 防重複彈窗（repeat 風暴下可能被觸發多次）
    debugLog('長按: 請求關閉互聯，彈確認框')
    void confirmDialog({
      title: '關閉手機互聯',
      message: '斷開後手機頁面將無法操作電視（音樂播放不受影響）。確定關閉嗎？',
      confirmButtonText: '關閉互聯',
      cancelButtonText: tvText.cancelAction,
    }).then(confirmed => {
      debugLog(`長按: 確認結果=${confirmed}`)
      if (!confirmed) return
      setEverStopped(true)
      handleCloseLanImport()
      void stopTvLanSession()
    })
  }, [handleCloseLanImport])

  // 二維碼彈層期間接管按鍵：彈層裡沒有可聚焦項，焦點控制器讓路（setTVDialogActive），
  // OK 短按收起 / 長按 OK 關閉互聯（244 實測修復：彈層開著時焦點控制器已讓路，
  // 長按底下的按鈕永遠到不了——這就是「關閉後文字不變、手機頁仍可用」的根因）。
  // 長按判定與遙控控制器同款：repeat 連發立即觸發 + 550ms 兜底（部分韌體 OK 鍵無連發）。
  // 有結果/確認彈窗在顯示時按鍵讓給彈窗（isTVDialogVisible 守衛）。
  useEffect(() => {
    if (!qrImage) return
    // 計數式讓路：彈層開啟即獲取一份，關閉時在 cleanup 裡釋放。
    setTVDialogActive(true)
    const openedAt = Date.now()
    let longTimer: ReturnType<typeof setTimeout> | null = null
    let longFired = false
    let selectDownOnQr = false
    const clearLongTimer = () => { if (longTimer) { clearTimeout(longTimer); longTimer = null } }
    const unsub = onTVRemoteEvent(({ eventType, eventKeyAction, repeatCount }) => {
      if (eventType === 'select') {
        if (eventKeyAction === 0 && repeatCount > 0 && !longFired && selectDownOnQr && !isTVDialogVisible()) {
          // 韌體有連發：立即按長按處理
          clearLongTimer()
          longFired = true
          selectDownOnQr = false
          handleStopLanSession()
          return
        }
        if (eventKeyAction === 0 && repeatCount === 0) {
          if (isTVDialogVisible()) {
            selectDownOnQr = false
            return
          }
          // 按下：起 550ms 兜底計時器
          selectDownOnQr = true
          longFired = false
          clearLongTimer()
          longTimer = setTimeout(() => {
            longTimer = null
            longFired = true
            selectDownOnQr = false
            handleStopLanSession()
          }, 550)
          return
        }
        if (eventKeyAction === 1) {
          clearLongTimer()
          const matchedDown = selectDownOnQr
          selectDownOnQr = false
          if (longFired || !matchedDown) return // 長按觸發或由彈窗吃掉的按下：不收起彈層
          if (isTVDialogVisible()) return
          if (Date.now() - openedAt > 400) handleCloseLanImport() // 400ms 防抖：忽略開啟彈層那次的餘波
        }
      }
    })
    // 返回鍵關彈層走統一路由（z=200 彈層級，低於 TVDialog 的 300）
    const unregisterBack = registerTVBack({
      z: 200,
      componentId,
      handler: () => {
        if (isTVDialogVisible()) return false // 讓給確認彈窗的 z=300
        handleCloseLanImport()
        return true
      },
    })
    return () => {
      setTVDialogActive(false)
      clearLongTimer()
      unsub()
      unregisterBack()
    }
  }, [qrImage, componentId, handleCloseLanImport, handleStopLanSession])

  const handleRemove = async(id: string) => {
    setImportMessage('')
    try {
      const removedIsActive = apiSource === id
      await removeUserApi([id])
      if (removedIsActive) setApiSource(resolveFallbackApiSource(id))
      setImportMessage(tvText.removeSuccess)
    } catch (err: unknown) {
      setImportMessage(err instanceof Error ? err.message : tvText.removeFailed)
    }
  }

  const handleToggleUpdateAlert = async(id: string, enable: boolean) => {
    setImportMessage('')
    try {
      await setUserApiAllowShowUpdateAlert(id, enable)
      setImportMessage(enable ? tvText.updateAlertOn : tvText.updateAlertOff)
    } catch (err: unknown) {
      setImportMessage(err instanceof Error ? err.message : tvText.updateAlertFailed)
    }
  }

  const removePresetOrBuiltinSource = (id: string) => {
    const nextRemoved = Array.from(new Set([...(removedSources ?? []), id]))
    updateSetting({ 'common.tvRemovedSources': nextRemoved })
    debugLog(`[音源] 已刪除預置/內建源: ${id}`)
    if (apiSource === id) setApiSource(resolveFallbackApiSource(id, nextRemoved))
    setImportMessage('已刪除該音源')
  }

  const doRemoveSource = async(id: string) => {
    if (userApiById.has(id)) {
      await handleRemove(id)
      return
    }
    removePresetOrBuiltinSource(id)
  }

  const confirmRemoveSource = (src: SourceItem) => {
    if (apiSource === src.id) {
      const fallbackId = resolveFallbackApiSource(src.id)
      const fallbackItem = allSources.find(item => item.id === fallbackId)
      const fallbackTip = fallbackItem
        ? `刪除後將自動切換到「${fallbackItem.name}」，當前歌曲會繼續播放完。確定刪除嗎？`
        : '刪除後當前沒有其他可用音源，需要通過「手機掃碼匯入」新增新音源。確定刪除嗎？'
      showTVDialog({
        title: '刪除正在使用的音源',
        message: `「${src.name}」正在使用中。\n${fallbackTip}`,
        buttons: [
          { label: '取消', tone: 'dark' },
          { label: '刪除', tone: 'danger', autoFocus: true, onPress: () => { void doRemoveSource(src.id) } },
        ],
      })
      return
    }
    void doRemoveSource(src.id)
  }

  const showSourceActionMenu = (src: SourceItem) => {
    if (src.id === '') return
    const userApi = userApiById.get(src.id)
    const buttons: TVDialogButtonConfig[] = []
    if (userApi) {
      buttons.push({
        label: userApi.allowShowUpdateAlert ? '關閉更新提醒' : '開啟更新提醒',
        tone: 'dark',
        onPress: () => {
          if (userApi.allowShowUpdateAlert) {
            void handleToggleUpdateAlert(src.id, false)
            return
          }
          showTVDialog({
            title: '開啟更新提醒',
            message: '好處：音源介面失效後，作者釋出新版時你會第一時間收到彈窗提醒，可及時更新修復。\n\n代價：偶爾會有彈窗打擾。確定開啟嗎？',
            buttons: [
              { label: '取消', tone: 'dark' },
              { label: '開啟', tone: 'primary', onPress: () => { void handleToggleUpdateAlert(src.id, true) } },
            ],
          })
        },
      })
    }
    buttons.push(
      { label: '刪除音源', tone: 'danger', onPress: () => { confirmRemoveSource(src) } },
      // 一級音源操作選單預設焦在「取消」防誤刪，同時保持「取消置底」的全域性視覺統一
      { label: '取消', tone: 'dark', autoFocus: true },
    )
    showTVDialog({ title: src.name, message: '選擇要執行的操作', buttons })
  }

  // 音樂音質選擇（v1.9.23）：選高檔位後逐首自動匹配，取鏈失敗同源降檔重試、全敗才換源
  const showQualityPicker = () => {
    const maxQ = getMaxSupportedQuality()
    showTVDialog({
      title: '音樂音質',
      message: maxQ
        ? `當前音源申報最高支持${dot}${qualityLabel(maxQ)}\n選高檔位後逐首自動匹配，歌曲/音源不支持或取鏈失敗時自動降檔`
        : '選高檔位後逐首自動匹配，歌曲/音源不支持或取鏈失敗時自動降檔',
      buttons: [
        ...QUALITY_OPTIONS.map(o => ({
          label: (playQuality == o.q ? '● ' : '') + o.label,
          tone: (playQuality == o.q ? 'primary' : 'dark') as 'primary' | 'dark',
          onPress: () => { updateSetting({ 'player.playQuality': o.q }) },
        })),
        { label: '取消', tone: 'dark' },
      ],
    })
  }
  const maxSupportedQuality = getMaxSupportedQuality()
  const activeSource = useMemo(() => allSources.find(item => item.id === apiSource) ?? null, [allSources, apiSource])
  const sourceModalItems = useMemo<TVSourceManagerItem[]>(() => allSources.map(src => ({
    id: src.id,
    name: src.name,
    desc: src.desc ?? (src.id || tvText.defaultSource),
    status: src.status,
    active: apiSource === src.id,
    activeBadge: `${tvText.currentUsing}${maxSupportedQuality ? `${dot}${qualityShortLabel(maxSupportedQuality)}` : ''}`,
  })), [allSources, apiSource, maxSupportedQuality])

  const handleCloseSourceModal = useCallback(() => {
    setSourceModalVisible(false)
    requestAnimationFrame(() => {
      if (mountedRef.current && isActiveTVFocusScope(componentId)) {
        void focusTVTargetByRef(sourceRowFocus.ref.current as FocusNode)
      }
    })
  }, [componentId, sourceRowFocus.ref])

  const handleOpenLanFromSourceModal = () => {
    setSourceModalVisible(false)
    void handleOpenLanImport()
  }

  const handleOpenLocalImportFromSourceModal = () => {
    setSourceModalVisible(false)
    requestAnimationFrame(() => localScriptImportRef.current?.import())
  }

  const sourceSubtitle = activeSource
    ? `當前使用：${activeSource.name}${maxSupportedQuality ? `${dot}最高 ${qualityShortLabel(maxSupportedQuality)}` : ''}${dot}共 ${allSources.length} 個可用音源`
    : (allSources.length > 0
        ? `共 ${allSources.length} 個可用音源${dot}按 OK 選擇音源`
        : '還沒有可用音源，請使用下方「手機互聯」掃碼匯入音源指令碼')
  const sourcePillLabel = allSources.length > 0 ? '切換 / 管理 ›' : '匯入音源 ›'

  const lanSubtitle = tvLanSession.running
    ? (tvLanSession.phoneConnected
        ? '手機互聯中 · 手機頁面可正常操作 · 長按 OK 關閉互聯'
        : '二維碼已開啟 · 等待手機掃碼 · 長按 OK 關閉互聯')
    : (everStopped
        ? '互聯已關閉 · 按 OK 重新開啟二維碼'
        : '按 OK 開啟二維碼 · 手機掃碼管理音源、歌單與遠端搜歌')
  const lanPillLabel = lanRunning
    ? '收起二維碼'
    : tvLanSession.running
      ? (tvLanSession.phoneConnected ? '二維碼 · 互聯中' : '二維碼 · 等待掃碼')
      : '手機掃碼匯入'

  const sourceRowHandle = sourceRowFocus.getNodeHandle() ?? undefined
  const qualityRowHandle = qualityRowFocus.getNodeHandle() ?? undefined
  const lanRowHandle = lanRowFocus.getNodeHandle() ?? undefined

  const contentBody = (
    <>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        scrollEventThrottle={16}
        onScroll={event => { scrollYRef.current = event.nativeEvent.contentOffset.y }}
        onLayout={event => { viewportHRef.current = event.nativeEvent.layout.height }}
      >
        <View style={styles.header}>
          <TVText variant="pageTitle" style={styles.title}>{tvText.settings}</TVText>
          <TVText variant="body" color={palette.subtext} style={styles.subtitle}>音源管理、音質選擇與手機互聯 · 按 OK 立即操作</TVText>
        </View>

        <View onLayout={event => { panelTopRef.current = event.nativeEvent.layout.y }}>
          <TVGlassPanel style={styles.panel}>
            <View style={styles.rowList}>
              <View onLayout={event => { rowBoxRef.current.source = { y: event.nativeEvent.layout.y, height: event.nativeEvent.layout.height } }}>
                <Focusable
                  ref={sourceRowFocus.ref as any}
                  style={[
                    styles.row,
                    { backgroundColor: palette.cardBg, borderColor: palette.border },
                    activeSource ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder } : null,
                  ]}
                  focusStyle={{ backgroundColor: palette.focusSurfaceBg, borderColor: palette.focusSurfaceBorder }}
                  hasTVPreferredFocus={!embedded}
                  onTVFocusChange={focused => { if (focused) revealSettingRow('source') }}
                  onPress={() => { setSourceModalVisible(true) }}
                  nextFocusUp={getActiveTabHandle() ?? undefined}
                  nextFocusDown={qualityRowHandle}
                  nextFocusLeft={sourceRowHandle}
                  nextFocusRight={sourceRowHandle}
                >
                  {focused => (
                    <>
                      <View style={styles.rowBody}>
                        <TVText variant="cardTitle" color={focused ? palette.focusSurfaceText : palette.text} numberOfLines={1}>
                          {`${tvText.source}管理`}
                        </TVText>
                        <TVText variant="caption" color={focused ? palette.focusSurfaceSubtext : palette.subtext} style={styles.rowDesc} numberOfLines={2}>
                          {sourceSubtitle}
                        </TVText>
                        {importMessage ? (
                          <TVText
                            variant="caption"
                            color={focused
                              ? (importMessage === tvText.importSuccess ? palette.focusSurfaceAccent : '#B45309')
                              : (importMessage === tvText.importSuccess ? palette.accentText : palette.warnText)}
                            style={styles.rowExtra}
                            numberOfLines={1}
                          >
                            {importMessage}
                          </TVText>
                        ) : null}
                      </View>
                      <View
                        style={[
                          styles.actionPill,
                          focused
                            ? { backgroundColor: palette.focusSurfaceAccent, borderColor: palette.focusSurfaceAccent }
                            : { backgroundColor: palette.accentBg, borderColor: palette.accentBorder },
                        ]}
                      >
                        <Text
                          style={[
                            styles.actionPillText,
                            { color: focused ? '#FFFFFF' : palette.accentText },
                            focused ? styles.actionPillTextBold : null,
                          ]}
                          numberOfLines={1}
                        >
                          {sourcePillLabel}
                        </Text>
                      </View>
                    </>
                  )}
                </Focusable>
              </View>

              <View onLayout={event => { rowBoxRef.current.quality = { y: event.nativeEvent.layout.y, height: event.nativeEvent.layout.height } }}>
                <Focusable
                  ref={qualityRowFocus.ref as any}
                  style={[styles.row, { backgroundColor: palette.cardBg, borderColor: palette.border }]}
                  focusStyle={{ backgroundColor: palette.focusSurfaceBg, borderColor: palette.focusSurfaceBorder }}
                  onTVFocusChange={focused => { if (focused) revealSettingRow('quality') }}
                  onPress={showQualityPicker}
                  nextFocusUp={sourceRowHandle}
                  nextFocusDown={lanRowHandle}
                  nextFocusLeft={qualityRowHandle}
                  nextFocusRight={qualityRowHandle}
                >
                  {focused => (
                    <>
                      <View style={styles.rowBody}>
                        <TVText variant="cardTitle" color={focused ? palette.focusSurfaceText : palette.text} numberOfLines={1}>
                          音樂音質
                        </TVText>
                        <TVText variant="caption" color={focused ? palette.focusSurfaceSubtext : palette.subtext} style={styles.rowDesc} numberOfLines={1}>
                          逐首自動匹配 · 不支持自動降檔 · 失敗換源
                        </TVText>
                      </View>
                      <View
                        style={[
                          styles.actionPill,
                          focused
                            ? { backgroundColor: palette.focusSurfacePillBg, borderColor: palette.focusSurfacePillBorder }
                            : { backgroundColor: palette.pillBg, borderColor: palette.border },
                        ]}
                      >
                        <Text
                          style={[
                            styles.actionPillText,
                            { color: focused ? palette.focusSurfacePillText : palette.accentText },
                            focused ? styles.actionPillTextBold : null,
                          ]}
                          numberOfLines={1}
                        >
                          {`${qualityLabel(playQuality)} ›`}
                        </Text>
                      </View>
                    </>
                  )}
                </Focusable>
              </View>

              <View onLayout={event => { rowBoxRef.current.lan = { y: event.nativeEvent.layout.y, height: event.nativeEvent.layout.height } }}>
                <Focusable
                  ref={lanRowFocus.ref as any}
                  style={[
                    styles.row,
                    { backgroundColor: palette.cardBg, borderColor: palette.border },
                    tvLanSession.running ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder } : null,
                  ]}
                  focusStyle={{ backgroundColor: palette.focusSurfaceBg, borderColor: palette.focusSurfaceBorder }}
                  onTVFocusChange={focused => { if (focused) revealSettingRow('lan') }}
                  onPress={() => {
                    if (lanRunning) handleCloseLanImport()
                    else void handleOpenLanImport()
                  }}
                  onLongPress={tvLanSession.running ? handleStopLanSession : undefined}
                  nextFocusUp={qualityRowHandle}
                  nextFocusDown={lanRowHandle}
                  nextFocusLeft={lanRowHandle}
                  nextFocusRight={lanRowHandle}
                >
                  {focused => (
                    <>
                      <View style={styles.rowBody}>
                        <TVText variant="cardTitle" color={focused ? palette.focusSurfaceText : palette.text} numberOfLines={1}>
                          {tvText.importApi}
                        </TVText>
                        <TVText
                          variant="caption"
                          color={focused
                            ? (tvLanSession.running && tvLanSession.phoneConnected ? palette.focusSurfaceAccent : palette.focusSurfaceSubtext)
                            : (tvLanSession.running ? (tvLanSession.phoneConnected ? palette.accentText : palette.subtext) : (everStopped ? palette.warnText : palette.subtext))}
                          style={styles.rowDesc}
                          numberOfLines={2}
                        >
                          {lanSubtitle}
                        </TVText>
                      </View>
                      <View
                        style={[
                          styles.actionPill,
                          focused
                            ? (tvLanSession.running
                                ? { backgroundColor: palette.focusSurfaceAccent, borderColor: palette.focusSurfaceAccent }
                                : { backgroundColor: palette.focusSurfacePillBg, borderColor: palette.focusSurfacePillBorder })
                            : (tvLanSession.running
                                ? { backgroundColor: palette.accentBg, borderColor: palette.accentBorder }
                                : { backgroundColor: palette.pillBg, borderColor: palette.border }),
                        ]}
                      >
                        <Text
                          style={[
                            styles.actionPillText,
                            {
                              color: focused
                                ? (tvLanSession.running ? '#FFFFFF' : palette.focusSurfacePillText)
                                : (tvLanSession.running ? palette.accentText : palette.text),
                            },
                            focused ? styles.actionPillTextBold : null,
                          ]}
                          numberOfLines={1}
                        >
                          {lanPillLabel}
                        </Text>
                      </View>
                    </>
                  )}
                </Focusable>
              </View>

            </View>
          </TVGlassPanel>
        </View>
      </ScrollView>

      <TVSourceManagerModal
        visible={sourceModalVisible}
        componentId={componentId}
        sources={sourceModalItems}
        onSelect={src => { setApiSource(src.id) }}
        onManage={src => { showSourceActionMenu(src) }}
        onOpenLanImport={handleOpenLanFromSourceModal}
        onOpenLocalImport={handleOpenLocalImportFromSourceModal}
        onClose={handleCloseSourceModal}
      />
      <ScriptImportExport ref={localScriptImportRef} />

      {/* 手機側操作的結果彈窗統一走全域性 showTVDialog（本頁 Host 渲染），
          避免區域性彈窗與其他全域性彈窗疊加、雙彈窗同時吃按鍵 */}
      {qrImage ? (
        <Pressable focusable={false} onPress={handleCloseLanImport} style={styles.qrOverlay}>
          <View style={styles.qrCard}>
            <Image source={{ uri: qrImage }} style={styles.qrBigImage} />
          </View>
          <TVText variant="body" color="#F7F8FB" style={styles.qrOverlayHint}>手機掃碼開啟頁面，可匯入音源/歌單、新建歌單、配置資料同步或遠端搜歌</TVText>
          <TVText variant="caption" color="rgba(247,248,251,0.72)" style={styles.qrUrlText} numberOfLines={2}>{qrUrl}</TVText>
          <TVText variant="caption" color={tvColors.warn} style={styles.qrOverlayHint}>⚠ 手機與電視需同一區域網 · 按 OK / 返回鍵或輕點螢幕收起二維碼（手機頁保持連線，斷開請到設定頁長按手機互聯）</TVText>
        </Pressable>
      ) : null}
    </>
  )

  if (embedded) return contentBody

  return (
    <TVAppleScaffold image={musicInfo.pic}>
      <TVTopTabs
        items={createTVTabs(componentId, 'settings')}
        activeId="settings"
        subtitle={tvText.settings}
        backComponentId={componentId}
        nextFocusDown={sourceRowHandle}
        activeTabRef={activeTabFocus}
        onActiveTabReady={settingsFocusRefresh}
      />
      {contentBody}
    </TVAppleScaffold>
  )
}

const styles: Record<string, ViewStyle | TextStyle | any> = {
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: tvSize(36) },
  header: { marginBottom: tvSize(18) },
  title: { fontSize: tvFont(40), lineHeight: tvFont(48) },
  subtitle: { marginTop: tvSize(6) },
  panel: { padding: tvSize(22) },
  rowList: { gap: tvSize(12) },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: tvSize(20),
    paddingHorizontal: tvSize(22),
    paddingVertical: tvSize(18),
    borderRadius: tvSize(20),
    borderWidth: 2,
  },
  rowBody: { flex: 1, minWidth: 0, gap: tvSize(5) },
  rowDesc: { lineHeight: tvFont(21) },
  rowExtra: { fontWeight: '700', lineHeight: tvFont(20) },
  actionPill: {
    minHeight: tvSize(42),
    paddingHorizontal: tvSize(18),
    paddingVertical: tvSize(9),
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    flexShrink: 0,
  },
  actionPillText: {
    fontSize: tvFont(16),
    fontWeight: '800',
  },
  actionPillTextBold: {
    fontWeight: '900',
  },
  // 二維碼居中彈層：全屏遮罩 + 中央白卡（elevation 嚴格低於 TVDialog=48，防止長按關閉確認框被遮擋）
  qrOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(2,3,8,0.92)', alignItems: 'center', justifyContent: 'center', zIndex: 900, elevation: 24, gap: tvSize(18), paddingHorizontal: tvSize(80) },
  qrCard: { backgroundColor: '#FFFFFF', borderRadius: tvSize(24), padding: tvSize(28), elevation: 26 },
  qrBigImage: { width: tvSize(420), height: tvSize(420) },
  qrOverlayHint: { textAlign: 'center' },
  qrUrlText: { textAlign: 'center', marginTop: tvSize(6) },
}

export default memo(TVSettings)
