import { Children, memo, type PropsWithChildren } from 'react'
import { Text, type TextProps, type TextStyle } from 'react-native'
import { tvFont, tvTokens } from '@/theme/tv'
import { useTVTheme } from '@/theme/tvTheme'
import { tranditionalize } from '@/utils/simplify-chinese-main'

interface Props extends TextProps {
  variant?: 'brand' | 'pageTitle' | 'sectionTitle' | 'cardTitle' | 'body' | 'caption' | 'meta'
  color?: string
  /** 保留來源原文，例如歌詞與外文內容 */
  preserveOriginal?: boolean
}

const variants: Record<NonNullable<Props['variant']>, TextStyle> = {
  brand: {
    fontSize: tvFont(28),
    fontWeight: '900',
  },
  pageTitle: {
    fontSize: tvTokens.title,
    fontWeight: '900',
  },
  sectionTitle: {
    fontSize: tvTokens.railTitle,
    fontWeight: '800',
  },
  cardTitle: {
    fontSize: tvTokens.cardTitle,
    fontWeight: '800',
  },
  body: {
    fontSize: tvTokens.body,
  },
  caption: {
    fontSize: tvTokens.caption,
  },
  meta: {
    fontSize: tvFont(15),
  },
}

const TVText = ({ variant = 'body', color, style, children, preserveOriginal = false, ...props }: PropsWithChildren<Props>) => {
  const palette = useTVTheme()
  const defaultColor = variant === 'caption' || variant === 'meta' ? palette.subtext : palette.text
  // TV 共用文字出口：統一轉換介面與動態內容中的簡體中文；歌詞舞台不使用 TVText，維持來源原文。
  const localizedChildren = preserveOriginal ? children : Children.map(children, child =>
    typeof child === 'string' ? tranditionalize(child) : child,
  )
  return (
    <Text
      style={[
        variants[variant],
        { color: color ?? defaultColor },
        style,
      ]}
      {...props}
    >
      {localizedChildren}
    </Text>
  )
}

export default memo(TVText)
