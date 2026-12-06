import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Image, Pressable, ScrollView, Text, View, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native'
import { onTVRemoteEvent, debugLog, generateQRCodeBase64, setImePassthrough } from '@/utils/nativeModules/utils'
import { setTVDialogActive } from './tvFocusManager'
import { registerTVBack } from './tvBackManager'
import { isTVPactModalVisible } from './TVPactModal'
import {
  resolveDialogButtonLayout,
  resolveDismissedDialogRequest,
  resolveInitialDialogButtonIndex,
  resolveNextDialogButtonIndex,
} from './tvDialogState'
import TVText from './TVText'
import { tvFont, tvSize } from '@/theme/tv'
import { tranditionalize } from '@/utils/simplify-chinese-main'
import { useTVTheme, type TVPalette } from '@/theme/tvTheme'

export {
  resolveDialogButtonLayout,
  resolveDismissedDialogRequest,
  resolveInitialDialogButtonIndex,
  resolveNextDialogButtonIndex,
}

export interface TVDialogButtonConfig {
  label: string
  tone?: 'primary' | 'dark' | 'ghost' | 'danger'
  /** 顯式指定預設聚焦該按鈕（如二次刪除確認框中的 danger 確認按鈕） */
  autoFocus?: boolean
  onPress?: () => void
}

export interface TVDialogQRCodeConfig {
  /** 要編碼的連結（如 GitHub Releases / 專案主頁） */
  url: string
  /** 二維碼下方主標題 */
  title?: string
  /** 二維碼下方副說明 */
  caption?: string
}

export interface TVDialogRequest {
  title: string
  message?: string
  qrCode?: TVDialogQRCodeConfig
  buttons: TVDialogButtonConfig[]
  onDismiss?: () => void
}

type TVDialogListener = (request: TVDialogRequest | null) => void

// 每個屏的 scaffold 各掛一個 TVDialogHost，這裡必須用登錄檔而不是單值：
// 深層屏 pop 解除安裝時若只是把 activeListener 置 null，底屏的 Host 不會重註冊，
// 全域性彈窗（showTVDialog/confirmDialog/tipDialog）從此靜默失效、await 永掛——
// 「我的歌單 → 歌單詳情 → 返回 → 長按刪除」確認框不彈就是這條鏈路（Settings.tsx 註釋曾記錄過）
const dialogHosts = new Set<TVDialogListener>()
let activeListener: TVDialogListener | null = null
// 首屏 TVDialogHost 掛載前若有彈窗請求（如啟動階段錯誤提示），暫存一份待首個 Host 掛載後立即彈出
let pendingDialogRequest: TVDialogRequest | null = null

/** 註冊一個彈窗宿主，返回反註冊函式（在 Host 解除安裝時呼叫） */
export const setTVDialogListener = (listener: TVDialogListener) => {
  dialogHosts.add(listener)
  activeListener = listener
  if (pendingDialogRequest) {
    const queued = pendingDialogRequest
    pendingDialogRequest = null
    listener(queued)
  }
  return () => {
    dialogHosts.delete(listener)
    if (activeListener === listener) {
      // 回退到仍掛載的宿主（Set 按插入序，最後一個 = 最上層屏）
      const remaining = [...dialogHosts]
      activeListener = remaining.length ? remaining[remaining.length - 1] : null
    }
  }
}

export const showTVDialog = (request: TVDialogRequest) => {
  if (activeListener) {
    activeListener(request)
  } else {
    pendingDialogRequest = request
  }
}

// 彈窗「真實可見」計數（v1.9.25）：與 setTVDialogActive（計數式讓路）區分——
// 那個是「按鍵該不該讓路」（二維碼彈層也持有一份），這個是「彈窗是否正在顯示」。
// 二維碼彈層靠這個訊號區分「這次 OK 是給結果彈窗的還是給自己的
let visibleDialogCount = 0
export const isTVDialogVisible = () => visibleDialogCount > 0

interface TVDialogProps {
  visible: boolean
  title: string
  message?: string
  qrCode?: TVDialogQRCodeConfig
  buttons: TVDialogButtonConfig[]
  onDismiss?: () => void
  /**
   * 彈窗內容標識。一個彈窗的按鈕裡立刻彈下一個彈窗時（例如「管理歌單」→「刪除確認」），
   * visible 一直是 true，若不重置焦點，焦點會停在上一個彈窗停留的按鈕上
   * —— 很容易在確認框裡誤按到「刪除」。傳 request 物件即可每次重置到初始按鈕。
   */
  resetKey?: unknown
}

// 純 Pressable 彈窗按鈕：不用 Focusable/TVButton/引擎，React state → 條件樣式 → 渲染，100% 可靠
const getToneStyle = (tone: string | undefined, p: TVPalette): ViewStyle => {
  switch (tone) {
    case 'danger': return { backgroundColor: p.dangerBg, borderColor: p.dangerBorder }
    case 'primary': return { backgroundColor: p.accentBg, borderColor: p.accentBorder }
    default: return { backgroundColor: p.pillBg, borderColor: p.border }
  }
}

const TVDialog = ({ visible, title, message, qrCode, buttons, onDismiss, resetKey }: TVDialogProps) => {
  const palette = useTVTheme()
  const layout = useMemo(() => resolveDialogButtonLayout(buttons.length), [buttons.length])
  const [focusedIdx, setFocusedIdx] = useState(0)
  const [qrImage, setQrImage] = useState('')
  const focusedIdxRef = useRef(0)
  const buttonsRef = useRef(buttons)
  buttonsRef.current = buttons
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss
  // 彈窗真正可見的時間戳，用於啟動後的短暫「忽略 select」防抖視窗
  const visibleAtRef = useRef(0)

  const qrUrl = qrCode?.url?.trim() ?? ''
  useEffect(() => {
    if (!visible || !qrUrl) {
      setQrImage('')
      return
    }
    let alive = true
    setQrImage('')
    void generateQRCodeBase64(qrUrl, 360).then(base64 => {
      if (alive) setQrImage(base64)
    }).catch(() => {
      if (alive) setQrImage('')
    })
    return () => { alive = false }
  }, [qrUrl, visible])

  useEffect(() => {
    if (!visible) return
    // 彈窗出現時強制關閉系統輸入法按鍵放行，避免彈窗被 IME 吞鍵死鎖
    setImePassthrough(false)
    visibleDialogCount += 1
    setTVDialogActive(true)
    const initialIdx = resolveInitialDialogButtonIndex(buttonsRef.current)
    setFocusedIdx(initialIdx)
    focusedIdxRef.current = initialIdx
    visibleAtRef.current = Date.now()

    const unsub = onTVRemoteEvent(({ eventType, eventKeyAction, repeatCount }) => {
      // 首次版權/許可協議彈窗層（zIndex 更高）顯示期間完全讓路，避免底層彈窗同幀吃掉同一記 OK/方向鍵
      if (isTVPactModalVisible()) {
        visibleAtRef.current = Date.now()
        return
      }
      // 長按連發必須忽略：Android 的 repeat 事件 eventKeyAction 仍然是 0（KEY_ACTION_DOWN），
      // 只有 repeatCount>0。使用者長按 OK 開啟本彈窗後手指還沒鬆開，後續 repeat 會繼續送到這裡；
      // 若不忽略就會被當成一次全新的「確定」，立刻點到按鈕把彈窗關掉。
      if (repeatCount > 0) return
      if (eventKeyAction !== 0) return
      // 雙保險：開啟後的 ~350ms 內忽略 select，保證長按手勢的收尾事件不會誤觸彈窗按鈕。
      if (eventType === 'select' && Date.now() - visibleAtRef.current < 350) return
      if (eventType === 'left' || eventType === 'right' || eventType === 'up' || eventType === 'down') {
        const next = resolveNextDialogButtonIndex(
          focusedIdxRef.current,
          eventType,
          buttonsRef.current.length,
          layoutRef.current,
        )
        if (next !== focusedIdxRef.current) {
          focusedIdxRef.current = next
          setFocusedIdx(next)
        }
      } else if (eventType === 'select') {
        const btn = buttonsRef.current[focusedIdxRef.current]
        if (btn) {
          debugLog(`彈窗按鈕: ${btn.label}`)
          // 必須先執行按鈕動作再通知 onDismiss：confirmDialog 的 onDismiss 是
          // resolve(false)（返回鍵/背景關閉=取消的語義），若先跑 onDismiss，
          // Promise 已以 false 落定，按鈕的 resolve(true) 永遠是空操作。
          btn.onPress?.()
          onDismissRef.current?.()
        }
      }
    })

    // 返回鍵關彈窗走統一路由（z=300 最高優先順序，v1.9.24 返回鍵管線化改造）
    const unregisterBack = registerTVBack({
      z: 300,
      handler: () => {
        onDismissRef.current?.()
        return true
      },
    })

    return () => {
      visibleDialogCount -= 1
      setTVDialogActive(false)
      unsub()
      unregisterBack()
    }
  }, [visible, resetKey])

  if (!visible) return null

  const hasQrPanel = Boolean(qrUrl)
  const cardStyle: ViewStyle[] = [
    styles.card,
    hasQrPanel
      ? styles.cardWithQr
      : (layout.mode === 'grid' ? styles.cardWide : (layout.mode === 'stack' ? styles.cardMenu : styles.cardCompact)),
    { backgroundColor: palette.modalCardBg, borderColor: palette.border },
  ]

  const renderButton = (button: TVDialogButtonConfig, index: number, extraStyle?: ViewStyle) => {
    const focused = index === focusedIdx
    const isDanger = button.tone === 'danger'
    const idleColor = isDanger ? palette.dangerText : (button.tone === 'primary' ? palette.accentText : palette.text)
    const textColor = focused ? (isDanger ? '#FFFFFF' : palette.focusText) : idleColor
    return (
      <Pressable
        key={`${button.label}_${index}`}
        onPress={() => {
          button.onPress?.()
          onDismissRef.current?.()
        }}
        style={[
          styles.btnBase,
          layout.mode === 'stack' ? styles.btnStack : null,
          layout.mode === 'row' ? styles.btnRowEqual : null,
          layout.mode === 'single' ? styles.btnSingle : null,
          extraStyle,
          getToneStyle(button.tone, palette),
          focused && (isDanger
            ? { backgroundColor: palette.focusDangerBg, borderColor: palette.focusBorder, transform: [{ scale: 1.03 }] }
            : { backgroundColor: palette.focusBg, borderColor: palette.focusBorder, transform: [{ scale: 1.03 }] }),
        ]}
      >
        <Text
          style={[
            styles.btnText,
            { color: textColor },
            focused && styles.btnTextFocused,
          ]}
          numberOfLines={1}
        >
          {tranditionalize(button.label)}
        </Text>
      </Pressable>
    )
  }

  const renderButtons = () => {
    if (layout.mode === 'single') {
      return (
        <View style={styles.singleWrap}>
          {buttons.map((button, index) => renderButton(button, index))}
        </View>
      )
    }
    if (layout.mode === 'row') {
      return (
        <View style={styles.rowWrap}>
          {buttons.map((button, index) => renderButton(button, index))}
        </View>
      )
    }
    if (layout.mode === 'stack') {
      return (
        <View style={styles.stackWrap}>
          {buttons.map((button, index) => renderButton(button, index))}
        </View>
      )
    }
    // 2 列等寬對稱網格：每兩項成一排，奇數尾項（通常為「取消」）獨佔整行收底
    const rows: Array<Array<{ button: TVDialogButtonConfig, index: number }>> = []
    for (let i = 0; i < buttons.length; i += 2) {
      const pair = [{ button: buttons[i], index: i }]
      if (i + 1 < buttons.length) pair.push({ button: buttons[i + 1], index: i + 1 })
      rows.push(pair)
    }
    return (
      <ScrollView
        style={styles.gridScroll}
        contentContainerStyle={styles.gridWrap}
        showsVerticalScrollIndicator={false}
      >
        {rows.map((pair, rowIdx) => (
          <View key={`row_${rowIdx}`} style={styles.gridRow}>
            {pair.map(entry => renderButton(entry.button, entry.index, pair.length === 1 ? styles.btnGridFull : styles.btnGridHalf))}
          </View>
        ))}
      </ScrollView>
    )
  }

  return (
    <View style={[styles.backdrop, { backgroundColor: palette.modalBackdrop }]}>
      <View style={cardStyle}>
        <View style={hasQrPanel ? styles.headerWithQr : styles.header}>
          <View style={hasQrPanel ? styles.headerCopyCol : undefined}>
            <TVText variant="cardTitle" style={styles.title} numberOfLines={2}>{title}</TVText>
            {message ? (
              <ScrollView
                style={hasQrPanel ? styles.messageScrollQr : styles.messageScroll}
                showsVerticalScrollIndicator={false}
              >
                <TVText variant="caption" color={palette.subtext} style={styles.message}>{message}</TVText>
              </ScrollView>
            ) : null}
          </View>
          {hasQrPanel ? (
            <View style={[styles.qrPanel, { backgroundColor: palette.subtleBg, borderColor: palette.line }]}>
              <View style={styles.qrFrame}>
                {qrImage
                  ? <Image source={{ uri: qrImage }} style={styles.qrImage as ImageStyle} resizeMode="contain" />
                  : <TVText variant="caption" color="#4B5563">生成中…</TVText>}
              </View>
              {qrCode?.title ? (
                <TVText variant="caption" color={palette.text} style={styles.qrTitle} numberOfLines={1}>
                  {qrCode.title}
                </TVText>
              ) : null}
              {qrCode?.caption ? (
                <TVText variant="caption" color={palette.dimText} style={styles.qrCaption} numberOfLines={2}>
                  {qrCode.caption}
                </TVText>
              ) : null}
            </View>
          ) : null}
        </View>
        <View style={[styles.divider, { backgroundColor: palette.line }]} />
        {renderButtons()}
      </View>
    </View>
  )
}

export const TVDialogHost = memo(() => {
  const [request, setRequest] = useState<TVDialogRequest | null>(null)
  useEffect(() => setTVDialogListener(setRequest), [])
  return (
    <TVDialog
      visible={!!request}
      resetKey={request}
      title={request?.title ?? ''}
      message={request?.message}
      qrCode={request?.qrCode}
      buttons={request?.buttons ?? []}
      onDismiss={() => {
        // 先行 btn.onPress 若已同步開啟二級彈窗（如設定頁「刪除使用中音源」/「開啟更新提醒」），
        // setRequest 佇列裡已是新 request；只有當前仍為正在關閉的這一份才清成 null
        const closing = request
        setRequest(prev => resolveDismissedDialogRequest(prev, closing))
        closing?.onDismiss?.()
      }}
    />
  )
})

const styles: Record<string, ViewStyle | TextStyle> = {
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
    elevation: 48,
  },
  card: {
    maxWidth: '86%',
    maxHeight: '84%',
    borderRadius: tvSize(26),
    borderWidth: 1,
    paddingTop: tvSize(26),
    paddingBottom: tvSize(24),
    paddingHorizontal: tvSize(28),
  },
  cardCompact: {
    width: tvSize(560),
  },
  cardMenu: {
    width: tvSize(540),
  },
  cardWide: {
    width: tvSize(720),
  },
  cardWithQr: {
    width: tvSize(860),
    maxWidth: '90%',
  },
  header: {
    gap: tvSize(6),
  },
  headerWithQr: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: tvSize(22),
  },
  headerCopyCol: {
    flex: 1,
    minWidth: 0,
    gap: tvSize(8),
  },
  title: {
    fontSize: tvFont(24),
    lineHeight: tvFont(31),
  },
  messageScroll: {
    maxHeight: tvSize(280),
  },
  messageScrollQr: {
    maxHeight: tvSize(320),
  },
  message: {
    fontSize: tvFont(15),
    lineHeight: tvFont(22),
  },
  qrPanel: {
    width: tvSize(218),
    borderRadius: tvSize(18),
    borderWidth: 1,
    paddingVertical: tvSize(14),
    paddingHorizontal: tvSize(14),
    alignItems: 'center',
    justifyContent: 'center',
    gap: tvSize(8),
    flexShrink: 0,
  },
  qrFrame: {
    width: tvSize(172),
    height: tvSize(172),
    borderRadius: tvSize(14),
    padding: tvSize(8),
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrImage: {
    width: '100%',
    height: '100%',
  },
  qrTitle: {
    fontSize: tvFont(14),
    fontWeight: '800',
    textAlign: 'center',
  },
  qrCaption: {
    fontSize: tvFont(12),
    lineHeight: tvFont(16),
    textAlign: 'center',
  },
  divider: {
    height: 1,
    marginTop: tvSize(16),
    marginBottom: tvSize(16),
  },
  singleWrap: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  rowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(14),
  },
  stackWrap: {
    gap: tvSize(10),
  },
  gridScroll: {
    maxHeight: tvSize(360),
  },
  gridWrap: {
    gap: tvSize(10),
    paddingVertical: tvSize(2),
  },
  gridRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tvSize(12),
  },
  btnBase: {
    minHeight: tvSize(52),
    paddingHorizontal: tvSize(22),
    paddingVertical: tvSize(12),
    borderRadius: tvSize(16),
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  btnSingle: {
    minWidth: tvSize(176),
    borderRadius: tvSize(26),
  },
  btnRowEqual: {
    flex: 1,
    borderRadius: tvSize(18),
  },
  btnStack: {
    width: '100%',
  },
  btnGridHalf: {
    flex: 1,
    minWidth: 0,
  },
  btnGridFull: {
    flex: 1,
  },
  btnText: {
    fontWeight: '800',
    fontSize: tvFont(17),
  },
  btnTextFocused: {
    fontWeight: '900',
  },
}

export default TVDialog
