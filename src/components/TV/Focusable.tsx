import { forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { Pressable, type NativeSyntheticEvent, type PressableProps, type StyleProp, type TargetedEvent, type ViewStyle } from 'react-native'
import { tvColors, tvTokens } from '@/theme/tv'
import { notifyTVTargetFocused, registerTVFocusTarget, subscribeTVTargetFocusState, TVFocusScopeContext, unregisterTVFocusTarget, updateTVFocusTarget } from './tvFocusManager'

export interface FocusableProps extends Omit<PressableProps, 'children'> {
  children?: ReactNode | ((focused: boolean) => ReactNode)
  focusStyle?: StyleProp<ViewStyle>
  onPress?: PressableProps['onPress']
  onLongPress?: PressableProps['onLongPress']
  onTVFocusChange?: (focused: boolean) => void
  hasTVPreferredFocus?: boolean
  /** 僅標記為 JS 焦點引擎兜底 preferred（不下發原生 hasTVPreferredFocus，避免切 Tab 時原生搶焦） */
  tvPreferredFallback?: boolean
  forceFocused?: boolean
  nextFocusUp?: number
  nextFocusDown?: number
  nextFocusLeft?: number
  nextFocusRight?: number
}

type FocusEvent = NativeSyntheticEvent<TargetedEvent>

const Focusable = forwardRef<ComponentRef<typeof Pressable>, FocusableProps>(({
  style,
  focusStyle,
  children,
  onPress,
  onLongPress,
  hasTVPreferredFocus,
  tvPreferredFallback,
  forceFocused,
  nextFocusUp,
  nextFocusDown,
  nextFocusLeft,
  nextFocusRight,
  onFocus,
  onBlur,
  onTVFocusChange,
  ...rest
}, ref) => {
  const [focused, setFocused] = useState(false)
  const nativeRef = useRef<ComponentRef<typeof Pressable> | null>(null)
  const targetIdRef = useRef<number | null>(null)
  const focusScopeId = useContext(TVFocusScopeContext)
  const focusedRef = useRef(false)
  const focusChangeRef = useRef(onTVFocusChange)
  const longPressFiredRef = useRef(false)

  useImperativeHandle(ref, () => nativeRef.current!, [])

  useEffect(() => {
    focusChangeRef.current = onTVFocusChange
  }, [onTVFocusChange])

  const setTVFocused = useCallback((nextFocused: boolean) => {
    if (focusedRef.current === nextFocused) return
    focusedRef.current = nextFocused
    setFocused(nextFocused)
    focusChangeRef.current?.(nextFocused)
  }, [])

  const triggerTVPress = useCallback(() => {
    if (!onPress) return
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false
      return
    }
    // 長按檢測已由 TVRemoteFocusController 通過 repeat 事件處理
    // 這裡直接觸發短按（無延遲）
    ;(onPress as unknown as () => void)()
  }, [onPress])

  const handleLongPress = useCallback(() => {
    longPressFiredRef.current = true
    // TV 側長按回撥均不消費手勢事件引數（型別來自 PressableProps，簽名要求一個 event）
    ;(onLongPress as unknown as () => void)()
  }, [onLongPress])

  const handlePressIn = useCallback(() => {
    longPressFiredRef.current = false
  }, [])

  const handleFocus = useCallback((event: FocusEvent) => {
    setTVFocused(true)
    if (targetIdRef.current) notifyTVTargetFocused(targetIdRef.current)
    onFocus?.(event)
  }, [onFocus, setTVFocused])

  const handleBlur = useCallback((event: FocusEvent) => {
    setTVFocused(false)
    onBlur?.(event)
  }, [onBlur, setTVFocused])

  // 外部直接控制視覺焦點狀態：不走 useEffect（會被引擎回撥覆蓋），
  // 直接在樣式計算裡用 focused || forceFocused，React 渲染 100% 可靠

  useEffect(() => {
    const node = nativeRef.current
    // 註冊時即攜帶 preferred：掛載路徑的初始焦點排程由 registerTVFocusTarget 內部觸發。
    // 舊版性在 update effect 裡重複排程，導致【任何父元件重渲染】都會把焦點搶回
    // preferred 項——設定頁睡眠定時的每秒重渲染讓焦點在音源列表前兩項間來回跳
    // （09-22 老闆實測）。初始焦點只該在掛載時發生一次，不隨重渲染髮生。
    const id = registerTVFocusTarget(focusScopeId, node, Boolean(hasTVPreferredFocus) || Boolean(tvPreferredFallback))
    targetIdRef.current = id
    const unsubscribe = subscribeTVTargetFocusState(id, setTVFocused)

    return () => {
      unsubscribe()
      unregisterTVFocusTarget(id)
      targetIdRef.current = null
    }
  }, [focusScopeId, setTVFocused])

  useEffect(() => {
    const id = targetIdRef.current
    if (!id) return
    updateTVFocusTarget(id, {
      scopeId: focusScopeId,
      ref: nativeRef.current,
      preferred: Boolean(hasTVPreferredFocus) || Boolean(tvPreferredFallback),
      nextFocusUp,
      nextFocusDown,
      nextFocusLeft,
      nextFocusRight,
      onPress: onPress ? triggerTVPress : undefined,
      onLongPress: onLongPress ? handleLongPress : undefined,
    })
  }, [focusScopeId, hasTVPreferredFocus, tvPreferredFallback, nextFocusDown, nextFocusLeft, nextFocusRight, nextFocusUp, onPress, triggerTVPress, onLongPress, handleLongPress])

  // RN 0.73 的 PressableProps 型別未收錄 TV 焦點屬性（hasTVPreferredFocus / nextFocus*，
  // 執行時有效——原生 View 層支持），這裡整體斷言繞過型別缺口
  const tvFocusProps = { hasTVPreferredFocus, nextFocusDown, nextFocusLeft, nextFocusRight, nextFocusUp } as unknown as PressableProps

  const isFocused = focused || !!forceFocused

  return (
    <Pressable
      ref={nativeRef}
      focusable
      accessible
      accessibilityRole="button"
      {...tvFocusProps}
      onPress={onPress ? triggerTVPress : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      onPressIn={handlePressIn}
      onFocus={handleFocus}
      onBlur={handleBlur}
      style={state => [
        styles.base,
        typeof style === 'function' ? style(state) : style,
        isFocused ? styles.focused : null,
        isFocused ? focusStyle : null,
      ]}
      {...rest}
    >
      {typeof children === 'function' ? children(isFocused) : children}
    </Pressable>
  )
})

const styles: Record<string, ViewStyle> = {
  base: {
    borderRadius: tvTokens.radius,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  // 焦點態對齊 Apple tvOS / Material 3 TV（單層高對比，拒絕 Android 硬邊灰塊 elevation）：
  // 純白高光描邊 + 明亮表面提亮，10 英尺外一眼鎖定當前焦點
  focused: {
    borderColor: tvColors.focusRing,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
}

export default Focusable
