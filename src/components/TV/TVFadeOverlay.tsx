import { memo } from 'react'
import { Image, type ImageStyle, type StyleProp } from 'react-native'

interface Props {
  height: number
  /** 最濃一端的透明度（疊加在漸變 PNG 的 alpha 之上） */
  peak?: number
  /** down = 頂部最濃向下淡出；up = 底部最濃向上淡出 */
  direction?: 'down' | 'up'
  style?: StyleProp<ImageStyle>
}

// 512 級水平均勻漸變 PNG + stretch 雙線性插值：
// 1. 切片堆疊方案會在電視大屏上顯形為「條條」（v1.9.21 實測），必須用連續漸變；
// 2. React Native Android 的 Image 會把靜態資源固有 { width, height } 合併在 props.style 前面，
//    Yoga 下顯式固有 width 會壓過 left: 0 + right: 0，導致遮罩被鎖死在左側極窄一條（Issue #25），
//    因此必須顯式宣告 width: '100%' 覆蓋固有寬度，使漸變橫跨整屏。
const TVFadeOverlay = ({ height, peak = 0.4, direction = 'up', style }: Props) => (
  <Image
    source={direction === 'up' ? require('@/resources/images/fade_up.png') : require('@/resources/images/fade_down.png')}
    resizeMode="stretch"
    style={[
      { position: 'absolute', left: 0, right: 0, width: '100%', height, opacity: peak },
      direction === 'up' ? { bottom: 0 } : { top: 0 },
      style,
    ]}
  />
)

export default memo(TVFadeOverlay)
