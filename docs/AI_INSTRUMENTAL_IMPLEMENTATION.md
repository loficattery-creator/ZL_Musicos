# AI 伴奏功能實作方案

## 目標

在播放頁控制列最左側加入「伴奏」切換，將目前歌曲分離為人聲與非人聲（伴奏），並在原播放器中切換音源。預設本機處理，不上傳歌曲、不依賴付費 API。

## 已確認的現有架構

- React Native 0.73.11 / TypeScript。
- 播放核心為 react-native-track-player。
- 播放頁控制列：src/screens/PlayDetail/Horizontal/Player/ControlBtn.tsx。
- 播放資源透過 src/plugins/player 與 TrackPlayer 管理。
- Android minSdkVersion 21；Kotlin 1.9.24、NDK 26.1.10909125。
- 目前 package.json 未包含 sherpa-onnx、ONNX Runtime 或 FFmpegKit。
- 不應以 UI 假切換或單純降低音量冒充 AI 伴奏。

## 已選定技術（取代原先 ORT / sherpa 二選一）

採用 **sherpa-onnx Android native runtime + UVR MDX-Net**，不再同時維護另一套 ONNX Runtime 整合。

選擇依據：
- sherpa-onnx 官方文件明確列出 Android 平台及 UVR (MDX-Net) 音源分離支援。
- 官方 C API 有 Offline Source Separation / UVR model config，可輸出 vocals 與 non-vocals。
- 官方提供 Android、Java/Kotlin API 路徑；可由 Android Native Module 呼叫。
- 官方文件建議使用 sherpa-onnx 自己發佈的 source-separation-models 模型版本，不要直接抓舊的 TRvlvr 原始模型。

官方參考：
- 專案：https://github.com/k2-fsa/sherpa-onnx
- UVR 模型與下載說明：https://k2-fsa.github.io/sherpa/onnx/source-separation/models.html
- C API：https://github.com/k2-fsa/sherpa-onnx/blob/master/sherpa-onnx/c-api/docs/source-separation.dox
- 官方 C API 範例以 `UVR-MDX-NET-Voc_FT.onnx` 建立 `SherpaOnnxOfflineSourceSeparation`，輸出 stems 順序為 vocals、non-vocals。
- 官方文件示例支援 WAV；MP3 等格式需先解碼成 16-bit PCM WAV，44.1 kHz、雙聲道。現有 package.json 沒有 FFmpegKit，因此第一版優先評估 Android MediaExtractor/MediaCodec 解碼；遇到不支援編碼再評估加入精簡解碼器，不能假設 FFmpegKit 已存在。

## 模型下載與完整性

- 第一次啟用時才下載模型，不打包進 APK。
- 下載來源固定為 sherpa-onnx 官方 release，使用明確版本／資產 URL，不使用浮動 latest。
- 實作前須取得官方 release asset 的 SHA-256 或自行固定並審核可信摘要；摘要未確認前不可寫入假值或略過校驗。
- 下載至 App 私有目錄，採暫存檔下載、校驗成功後原子改名；失敗刪除暫存檔。
- 顯示下載進度、模型大小及可取消狀態。

## 播放流程

1. 使用者按「伴奏」。
2. 確認目前音源可取得完整音訊檔。若只是不可下載的直播串流或來源禁止下載，提示無法處理並保持原曲播放。
3. 將音訊下載到 App 私有暫存區；不把歌曲上傳第三方。
4. 使用 Android 解碼器轉為模型要求的 WAV/PCM 格式。
5. 透過 sherpa-onnx Offline Source Separation UVR 模型執行本機推論，取得 vocals 與 accompaniment/non-vocals。
6. 將伴奏輸出為播放器可讀取的本機 WAV，快取並記錄歌曲識別碼。
7. 取得 TrackPlayer 當前播放位置及播放／暫停狀態，切換至伴奏檔並恢復狀態。
8. 再次切換時恢復原始音源；切歌時取消舊工作，避免舊結果套用到新歌。
9. 伴奏檔可重用；快取需有容量上限、過期清理及使用中檔案保護。

## React Native / Android Native Module 契約

- Native module 名稱：InstrumentalSeparation。
- JS 可呼叫：getModelStatus、downloadModel、separate(inputPath, outputPath)、cancel。
- 事件：modelDownloadProgress、separationProgress、separationCompleted、separationFailed。
- 所有長時間下載／推論工作放在背景 Executor，不可阻塞 UI thread。
- separate 必須回傳可播放的本機伴奏檔路徑；未完成推論不得回傳成功。
- 需要明確處理重複任務、取消、Activity 重建及 App 背景狀態。

## 使用者體驗與錯誤處理

- 狀態：未啟用、準備模型、下載音源、分離中、伴奏播放、失敗。
- 顯示本機運算提示；CPU 推論可能耗時且占用記憶體，不宣稱即時零延遲。
- 無法取得完整音源、格式不支援、模型下載失敗或記憶體不足時，提示原因並保持原曲播放。
- Android TV 遙控器 OK/方向鍵可操作；焦點樣式沿用現有控制列。
- 第一版先提供「原唱／伴奏」兩態切換，不增加獨立播放器或額外複雜控制。

## 實作階段

1. 建立 sherpa-onnx Android runtime 最小驗證：載入官方 UVR 模型、處理官方測試 WAV、輸出 vocals / accompaniment WAV。
2. 在 arm64 Android 實機量測模型載入時間、處理速度、峰值記憶體與輸出品質；不以桌面數據代替手機結果。
3. 加入 React Native Native Module：模型下載／校驗、解碼、分離任務、進度、取消、快取。
4. 串接 TrackPlayer：保存播放位置、切換本機伴奏檔、恢復原曲。
5. 加入播放列「伴奏」按鈕與狀態 UI。
6. 測試 Android 9+ 手機與 Android TV：短歌／長歌、不同音源、背景播放、切歌取消、記憶體、快取與播放位置。
7. 通過 TypeScript、ESLint、單元測試及 Android CI 後才交付 APK。

## 目前限制

- 目前只完成技術選型文件；尚未整合 runtime、模型、Native Module 或播放 UI。
- sherpa-onnx 官方支援 Android / UVR 不代表本專案已完成整合；必須實際建置及裝置測試。
- 模型 release asset 的固定版本及 SHA-256 尚待下載核對，未核對前不得宣稱模型下載／校驗已完成。
- 第一版不承諾直接處理所有線上音源；必須先驗證各音源能否取得完整音訊檔。


## 2026-12-07 官方 API 核對補充

- sherpa-onnx 官方 C API 文件確認 UVR 模型設定欄位為 `config.model.uvr.model`。
- 官方範例使用 `SherpaOnnxCreateOfflineSourceSeparation` 及 `SherpaOnnxOfflineSourceSeparationProcessWithCallback`。
- 官方輸出 `num_stems`，範例 stem 順序為 `uvr-vocals`、`uvr-non-vocals`；伴奏切換應播放第二軌 non-vocals。
- 官方 Android AAR 文件指出需從對應版本的 Android 發行套件取得 JNI libraries，再建置 `sherpa_onnx-release.aar`；目前不能假設可直接由 Maven Central 加入單一 dependency。
- 官方測試 WAV 與模型皆來自 sherpa-onnx 的 source-separation-models release。Android 整合前需先固定 sherpa-onnx release 版本、下載 AAR/JNI、核對模型 checksum，並以實際 APK 建置驗證。
- 以上是 API 與整合路徑核對，不代表本專案已完成 Native Module 或裝置端推論。


## 專案 Android 整合檢查（2026-12-07）

已直接檢查本分支 Android Gradle 與 Application 設定：

- namespace / applicationId：`cn.toside.music.mobile`。
- Kotlin：`1.9.24`；NDK：`26.1.10909125`；compileSdk：36；minSdk：21。
- APK ABI split 已包含 `armeabi-v7a`、`arm64-v8a`、`x86`、`x86_64`，並產生 universal APK。
- React Native 使用舊架構相容的手動 `ReactPackage` 註冊方式；原生模組應依此模式建立 `InstrumentalSeparationPackage`，並在 `MainApplication.java` 明確註冊。
- 不應只增加 Gradle dependency 就宣稱完成：必須確認 AAR 內 Java/Kotlin API 是否包含 UVR source-separation 類別、各 ABI 的 JNI .so 是否齊全，且與 sherpa-onnx / ONNX Runtime 版本一致。
- 官方 Android Java API 文件有 Android demo 與依賴設定，但目前本專案尚未加入 sherpa-onnx AAR/JNI；應先建立獨立 Android smoke-test，再回填到本專案，避免污染既有播放功能。
- sherpa-onnx 官方 UVR C API 範例明確輸出 vocals 與 non-vocals 兩個 stems；整合測試需檢查輸出 WAV 可解碼、長度與輸入一致，且 non-vocals 確實可播放。

## 下一個可驗收里程碑

**Android arm64 smoke-test**：使用官方測試 WAV 與固定版本 sherpa-onnx runtime / UVR 模型，在 Android arm64 裝置或模擬環境成功輸出兩個 WAV；保存 logcat、處理時間、峰值記憶體及輸出檔資訊。通過前不修改播放器控制列、不開啟正式伴奏切換。


## 2026-12-07 Android runtime 發行套件核對（第二輪）

### 已核對的固定版本

GitHub 官方 Release API 顯示目前核對版本為 **sherpa-onnx v2.0.3**（release published 2026-11-22；資產於 2026-12-06 更新）：

| 資產 | 官方大小 | GitHub 公布 SHA-256 |
|---|---:|---|
| `sherpa-onnx-2.0.3.aar` | 52,411,426 bytes | `4c766e2e74c9d33d595338c21fe3b305c73ba45d47e96a235675c33142a2ec50` |
| `sherpa-onnx-v2.0.3-android.tar.bz2` | 47,988,767 bytes | `2a30b222abae6d5cf544df4a1c27944279449c25dbb9c755097189cb45db1df0` |

官方下載：
- AAR：https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-2.0.3.aar
- Android JNI archive：https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-v2.0.3-android.tar.bz2
- v2.0.3 checksum 清單：https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/checksum.txt

### 關鍵發現：AAR 有 Android API，但目前 Java/Kotlin wrapper 沒有 Source Separation 類別

已檢查官方 `android/SherpaOnnxAar/sherpa_onnx/src/main/java/com/k2fsa/sherpa/onnx` 目錄，未找到 SourceSeparation / OfflineSourceSeparation / UVR 對應的 Java/Kotlin wrapper 類別。官方 C API 文件雖然有 UVR source separation，但不能直接假設一般 Java API 可呼叫該功能。

因此整合方式修正為：
1. 使用 v2.0.3 Android runtime 的 JNI / native libraries。
2. 由本專案自行撰寫精簡 JNI bridge，直接呼叫官方 C API 的 Offline Source Separation functions；不虛構不存在的 Java/Kotlin wrapper。
3. Native bridge 必須確認 AAR / JNI archive 的實際符號、相依庫與 ABI；必要時以官方 Android archive 內的 native libraries 建置 bridge。
4. bridge 完成後先做獨立 arm64 smoke-test，再整合 React Native Native Module。

### UVR 模型資產已取得官方 Release metadata

官方 `source-separation-models` release 中：
- 模型：`UVR-MDX-NET-Voc_FT.onnx`
- 大小：66,762,795 bytes
- GitHub Release asset SHA-256：`e411182ce2c53541fefdcc99a8f46f2fe03978eb22038b9497c1d9d95a00fad4`
- 官方測試音檔：`audio_example.wav`，1,926,188 bytes。

模型下載：https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/UVR-MDX-NET-Voc_FT.onnx
測試 WAV：https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/audio_example.wav
模型 checksum 清單：https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/checksum.txt

上述 SHA-256 是 GitHub Release API 對資產公布的 digest metadata；整合時仍需下載實際資產並在 CI / 本機以 sha256sum 再驗一次。不得只憑 metadata 就宣稱下載檔已完成本機校驗。

### 下一個實作里程碑

建立隔離的 Android arm64 JNI smoke-test：
- 固定 sherpa-onnx v2.0.3。
- 導入官方 arm64 JNI libraries。
- 寫 JNI bridge 呼叫 UVR C API。
- 下載並校驗 UVR 模型及官方 WAV。
- 成功輸出 vocals.wav 與 accompaniment.wav。
- 驗證兩個輸出均可解碼、長度合理、非人聲軌可播放。
- 記錄裝置型號、Android 版本、處理時間、峰值記憶體與 logcat。

在上述 smoke-test 成功前，不把 runtime 加進正式播放器依賴、不增加假功能按鈕，也不宣稱 AI 伴奏已完成。
