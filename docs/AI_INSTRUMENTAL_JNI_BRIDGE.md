# AI 伴奏：Android JNI Bridge 實作規格

> 狀態：依 sherpa-onnx 官方 C API 原始標頭核對完成；尚未編譯或裝置執行。此文件不是已完成的 native engine。

## 固定依賴

- sherpa-onnx：v2.0.3
- 官方 Android archive：`sherpa-onnx-v2.0.3-android.tar.bz2`
- 官方 AAR：`sherpa-onnx-2.0.3.aar`
- UVR 模型：`UVR-MDX-NET-Voc_FT.onnx`
- 目標第一階段 ABI：`arm64-v8a`；後續再驗證 armeabi-v7a。

## 官方 C API 已核對的型別與呼叫

來源：
`https://github.com/k2-fsa/sherpa-onnx/blob/master/sherpa-onnx/c-api/c-api.h`

### 建立 UVR 引擎

官方結構：
- `SherpaOnnxOfflineSourceSeparationConfig`
- `SherpaOnnxOfflineSourceSeparationModelConfig`
- `SherpaOnnxOfflineSourceSeparationUvrModelConfig`

欄位：
- `config.model.uvr.model`：UVR ONNX 模型完整路徑
- `config.model.num_threads`：推論執行緒數
- `config.model.debug`：除錯輸出
- `config.model.provider`：第一階段使用 `cpu`

建立與釋放：
- `SherpaOnnxCreateOfflineSourceSeparation(&config)`
- `SherpaOnnxDestroyOfflineSourceSeparation(engine)`

### 執行分離

單次處理：
`SherpaOnnxOfflineSourceSeparationProcess(engine, samples, num_channels, num_samples, sample_rate)`

輸入為每個聲道各自的 float PCM 陣列，取值範圍 [-1, 1]，各聲道長度必須一致。第一個 smoke-test 限定解碼後的雙聲道或單聲道 PCM，禁止把壓縮音訊 bytes 直接傳給 C API。

回傳 `SherpaOnnxSourceSeparationOutput`，欄位：
- `stems`
- `num_stems`
- `sample_rate`

每個 `SherpaOnnxSourceSeparationStem`：
- `samples[channel]`
- `num_channels`
- `n`

輸出使用完畢必須呼叫：
`SherpaOnnxDestroySourceSeparationOutput(output)`

完成引擎使用後呼叫：
`SherpaOnnxDestroyOfflineSourceSeparation(engine)`

**重要：** 不可假設 UVR 輸出 stem 順序、stem 數量與取樣率。執行時先讀取 `num_stems`、每個 stem 的 channel 數與 `sample_rate`，並依官方範例確認哪個 stem 是 vocals、哪個是 accompaniment；確認前不可將任意 stem 命名為伴奏。

## JNI 邊界設計

JNI 不負責解碼 MP3/AAC/FLAC。Android 層先使用已確認可用的解碼器取得 PCM，再把 PCM 傳入 native engine。這樣可將「解碼問題」與「AI 分離問題」分開測試。

建議 native API（專案自有介面，不是 sherpa-onnx API）：

```text
createEngine(modelPath, numThreads) -> engineHandle
separate(engineHandle, pcmChannels, sampleRate) -> SeparationResult
destroyEngine(engineHandle)
```

Kotlin 層負責：
1. 驗證模型檔存在且大小非零。
2. 驗證 PCM 聲道長度相同、取樣率有效。
3. 將長時間運算放在背景 Executor，不可阻塞 UI thread。
4. 以工作 ID 綁定目前歌曲；切歌或取消時丟棄舊工作結果。
5. 將 vocals / accompaniment 寫成 PCM WAV，正確寫入 RIFF/WAVE header。
6. 先檢查輸出檔存在、大小、WAV header、取樣率、聲道數及時長，再回報成功。
7. finally 區塊釋放 output 與 engine，避免 native memory leak。

## 第一階段測試範圍

- 僅 arm64-v8a。
- 官方 `audio_example.wav` 作為輸入。
- 模型與音檔先由 CI 下載到測試工作目錄，核對 Release asset digest。
- 先做 engine create/destroy，再做完整分離。
- 產生 vocals.wav 與 accompaniment.wav。
- 驗證兩個 WAV 均可解碼、時長相符、音訊非全零。
- 記錄裝置型號、Android 版本、推論時間、峰值記憶體及 logcat。
- 尚未完成上述項目之前，不整合播放器、不新增 UI 按鈕、不產生功能已完成的 APK。

## 目前尚待驗證

1. v2.0.3 Android archive 內實際 native library 檔名、符號匯出與依賴關係。
2. AAR / archive 是否包含 source-separation C API 所需的完整 native symbol。
3. UVR 在 v2.0.3 的實際輸出 stem 數量與 stem 對應順序。
4. Android WAV decoder 與輸入取樣率／聲道格式轉換。
5. 目標裝置的推論時間與記憶體占用。
