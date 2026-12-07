import { Alert, NativeModules, Text, TouchableOpacity } from 'react-native'
import TrackPlayer from 'react-native-track-player'
import { getCurrentTrack } from '@/plugins/player/playList'
import { usePlayMusicInfo } from '@/store/player/hook'
import { useTheme } from '@/store/theme/hook'
import { useEffect, useState } from 'react'
import { createStyle } from '@/utils/tools'

type CachedStem = { originalUri: string; accompanimentUri: string }
const stemCache = new Map<string, CachedStem>()
let activeTrackId: string | null = null
let requestToken = 0

const InstrumentalBtn = ({ size }: { size: number }) => {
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
      if (!/^(file|content):\\/\\//i.test(String(track.url))) {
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

  return (
    <TouchableOpacity
      style={{ ...styles.button, width: size * 1.35, height: size }}
      activeOpacity={0.65}
      onPress={() => { void handlePress() }}
      disabled={busy}
      focusable
      accessibilityRole='button'
      accessibilityLabel='AI 伴奏'
    >
      <Text style={{ color: active ? theme['c-primary'] : theme['c-button-font'], fontSize: Math.max(12, size * 0.28), fontWeight: '600' }}>
        {busy ? '處理中' : active ? '伴奏中' : '伴奏'}
      </Text>
    </TouchableOpacity>
  )
}

const styles = createStyle({
  button: {
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
  },
})

export default InstrumentalBtn
