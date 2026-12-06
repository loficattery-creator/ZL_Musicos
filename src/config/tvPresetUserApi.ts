export const TV_PRESET_USER_API_ID = 'user_api_tv_preset_default'
export const TV_PRESET_USER_API_CANDIDATES = [
  {
    id: 'tv_preset_juhe',
    name: '聚合API接口 (CF)',
    author: 'lerd',
    homepage: 'https://raw.githubusercontent.com/pdone/lx-music-source/main/juhe/latest.js',
    assetPath: 'script/tv-default-user-api-juhe.js',
  },
  {
    id: 'tv_preset_grass',
    name: '野草',
    author: 'pdone',
    homepage: 'https://cdn.jsdelivr.net/gh/pdone/lx-music-source@main/grass/latest.js',
    assetPath: 'script/tv-default-user-api.js',
  },
  {
    id: 'tv_preset_wildflower',
    name: '野花🌷',
    author: 'loficattery-creator',
    homepage: '',
    assetPath: 'script/tv-default-user-api-wildflower.js',
    manualOnly: true,
  },
] as const

export const TV_AUTO_PRESET_USER_API_CANDIDATES = TV_PRESET_USER_API_CANDIDATES.filter(candidate => !('manualOnly' in candidate && candidate.manualOnly))
