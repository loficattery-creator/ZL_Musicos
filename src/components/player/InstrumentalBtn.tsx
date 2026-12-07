import { Alert, NativeModules, StyleSheet, Text, TouchableOpacity } from 'react-native'
import { getCurrentTrack } from '@/plugins/player/playList'
import { usePlayMusicInfo } from '@/store/player/hook'
import { useTheme } from '@/store/theme/hook'
import { useEffect, useState } from 'react'
import Focusable from '@/components/TV/Focusable'

type CachedStem = { originalUri: string; accompanimentUri: string }
const stemCache = new Map<string, CachedStem>()
let activeTrackId: string | null = null
let requestToken = 0

type InstrumentalBtnProps = { size: number; tv?: boolean; focusRef?: any; nextFocusLeft?: number; nextFocusRight?: number; onTVFocusChange?: (focused: boolean) => void }

const InstrumentalBtn = ({ size, tv = false, focusRef, nextFocusLeft, nextFocusRight, onTVFocusChange }: InstrumentalBtnProps) => {
  const theme = useTheme()
  const playMusicInfo = usePlayMusicInfo()
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(false)
  const musicId = playMusicInfo.musicInfo?.id ?? null

  useEffect(() => {
    setActive(Boolean(musicId && activeTrackId === musicId))
  }, [musicId])

  const handlePress = async() => {
    if (busy) return
    const track = await getCurrentTrack()
    if (!track || !track.url || !track.musicId) {
      Alert.alert('AI 伴奏', '目前沒有可處理的歌曲')
      return
    }
    const trackId = String(track.musicId)
    const cached = stemCache.get(trackId)
    const nativePlayer = NativeModules.TrackPlayerModule
    const instrumental = NativeModules.InstrumentalModule
    if (!nativePlayer?.replaceCurrentTrackSource || !instrumental?.createAccompaniment) {
      Alert.alert('AI 伴奏', '目前裝置不支援 AI 伴奏功能')
      return
    }
    const token = ++requestToken
    const isSameTrack = async() => {
      const current = await getCurrentTrack()
      return current?.musicId === track.musicId
    }
    setBusy(true)
    try {
      if (cached) {
        if (activeTrackId === trackId) {
          await nativePlayer.replaceCurrentTrackSource(cached.originalUri)
          activeTrackId = null
          setActive(false)
        } else {
          await nativePlayer.replaceCurrentTrackSource(cached.accompanimentUri)
          activeTrackId = trackId
          setActive(true)
        }
        return
      }
      if (!(String(track.url).startsWith('file://') || String(track.url).startsWith('content://'))) {
        Alert.alert('AI 伴奏', '目前播放的是線上串流，請先使用已下載的本機音檔')
        return
      }
      const status = await instrumental.getStatus()
      if (token !== requestToken || !(await isSameTrack())) return
      if (!status?.modelReady) {
        Alert.alert('AI 伴奏', '首次使用需下載約 67 MB 的 AI 模型，將只下載模型，不會上傳歌曲')
        await instrumental.downloadModel()
      }
      if (token !== requestToken || !(await isSameTrack())) return
      const result = await instrumental.createAccompaniment(String(track.url))
      if (token !== requestToken || !(await isSameTrack())) return
      stemCache.set(trackId, { originalUri: String(track.url), accompanimentUri: result.uri })
      await nativePlayer.replaceCurrentTrackSource(result.uri)
      activeTrackId = trackId
      setActive(true)
    } catch (error: any) {
      Alert.alert('AI 伴奏', error?.message || 'AI 分離失敗，已保留原曲播放')
    } finally {
      setBusy(false)
    }
  }

  const label = busy ? '處理中' : active ? '伴奏中' : '伴奏'
  if (tv) {
    return (
      <Focusable
        ref={focusRef}
        style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: 'rgba(255,255,255,0.16)', backgroundColor: 'rgba(255,255,255,0.10)', alignItems: 'center', justifyContent: 'center' }}
        focusStyle={{ backgroundColor: '#F7F9FC', borderColor: '#FFFFFF', transform: [{ scale: 1.08 }] }}
        onPress={() => { void handlePress() }}
        onTVFocusChange={onTVFocusChange}
        nextFocusLeft={nextFocusLeft}
        nextFocusRight={nextFocusRight}
        disabled={busy}
        accessibilityLabel='AI 伴奏'
      >
        {focused => <Text style={{ color: focused ? '#141824' : '#FFFFFF', fontSize: Math.max(11, size * 0.25), fontWeight: '700' }}>{label}</Text>}
      </Focusable>
    )
  }
  return (
    <TouchableOpacity style={{ ...styles.button, width: size * 1.35, height: size }} activeOpacity={0.65} onPress={() => { void handlePress() }} disabled={busy} accessibilityRole='button' accessibilityLabel='AI 伴奏'>
      <Text style={{ color: active ? theme['c-primary'] : theme['c-button-font'], fontSize: Math.max(12, size * 0.28), fontWeight: '600' }}>{label}</Text>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  button: {
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
  },
})

export default InstrumentalBtn
