# AI 伴奏功能實作方案

## 目標

在播放頁控制列最左側加入「伴奏」切換，將目前歌曲分離為人聲與非人聲（伴奏），並在原播放器中切換音源。預設本機處理，不上傳歌曲、不依賴付費 API。

## 已確認的現有架構

- React Native 0.73.11 / TypeScript。
- 播放核心為 react-native-track-player。
- 播放頁控制列：src/screens/PlayDetail/Horizontal/Player/ControlBtn.tsx。
- 播放資源透過 src/plugins/player 與 TrackPlayer 管理。
- Android minSdkVersion 21；目前未包含 ONNX Runtime 或音源分離套件。
- 不應以 UI 假切換或單純降低音量冒充 AI 伴奏。

## 技術方案

採用 UVR MDX-Net 二軌分離模型（Vocals / Instrumental），在 Android 裝置本機推論。

參考實作與資料：
- UVR 專案及模型授權、模型參數：Ultimate Vocal Remover（MIT，需保留作者及模型來源致謝）。
- Android 推論參考：Microsoft ONNX Runtime Android，或經實機驗證的 sherpa-onnx Android native runtime。
- 參考模型：UVR-MDX-NET-Voc_FT.onnx。
- 參考公開模型大小約 66.8 MB；第一次使用才下載，下載後驗證 SHA-256，再存入 App 私有快取。不得將大模型直接塞入 APK。
- 參考音訊規格：44.1 kHz、立體聲；模型前後處理須依模型官方參數實作，不能只將模型檔載入就視為完成。

## 播放流程

1. 使用者按「伴奏」。
2. 取得目前歌曲的可用音訊來源，下載到 App 私有暫存區；不支援直接串流分離。
3. 解碼並轉成模型要求的 PCM 格式。
4. 在本機執行 UVR MDX-Net，輸出人聲與伴奏 PCM。
5. 將伴奏編碼成播放器可讀取的本機音訊檔，快取並記錄歌曲識別碼。
6. 取得目前播放位置，切換 TrackPlayer 資源至伴奏檔，恢復相同播放位置。
7. 再次切換時恢復原始音源；切歌時取消舊工作並清理暫存。
8. 伴奏檔可重用；快取需有容量上限及清理策略。

## 使用者體驗與錯誤處理

- 狀態：未啟用、準備模型、下載音源、分離中、伴奏播放、失敗。
- 首次下載模型需顯示大小與進度，模型校驗失敗必須刪除並重試。
- 分離期間可取消；切歌時不得把舊歌的分離結果套用到新歌。
- 顯示本機運算提示；CPU 推論可能耗時且占用記憶體，不宣稱即時零延遲。
- 無法取得可下載音源、格式不支援或記憶體不足時，提示原因並保持原曲播放。
- Android TV 遙控器 OK/方向鍵可操作；焦點樣式沿用現有控制列。

## 實作階段

1. 完成 Android native runtime、模型前處理/後處理及 WAV/PCM 解碼輸出的獨立驗證。
2. 加入 React Native Native Module：模型下載/校驗、分離任務、進度、取消、快取。
3. 串接 TrackPlayer：保存播放位置、切換本機伴奏檔、恢復原曲。
4. 加入播放列「伴奏」按鈕與狀態 UI。
5. 測試 Android 9+ 手機與 Android TV：短歌/長歌、不同音源、背景播放、切歌取消、記憶體、快取與播放位置。
6. 通過 TypeScript、ESLint、單元測試及 Android CI 後才交付 APK。

## 目前限制

- 尚未整合模型、推論 runtime 或 Native Module。
- 本文件是實作規格，不代表伴奏功能已可使用。
- 必須先在真實 Android arm64 裝置量測效能，再決定預設模型與可接受歌曲長度。
