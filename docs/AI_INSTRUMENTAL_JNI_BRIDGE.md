# AI 伴奏：Android JNI Bridge 實作規格

> 狀態：依 sherpa-onnx 官方 C API 原始標頭核對完成；尚未編譯或裝置執行。此文件不是已完成的 native engine。

## 固定依賴

- sherpa-onnx：v2.0.3
- 官方 Android archive：`sherpa-onnx-v2.0.3-android.tar.bz2`
- 官方 AAR：`sherpa-onnx-2.0.3.aar`
- UVR 模型：`UVR-MDX-NET-Voc_FT.onnx`
- 目標第一階段 ABI：`arm64-v8a`；後續再驗證 armeabi-v7a。

## 官方 C API 已核對的型別與呼叫

來源（已固定至 v2.0.3 tag，非浮動 master）：
`https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.3/sherpa-onnx/c-api/c-api.h`

官方 v2.0.3 header 已再次逐字核對。除了建立／執行／釋放函式外，另有 `SherpaOnnxOfflineSourceSeparationGetOutputSampleRate(engine)` 與 `SherpaOnnxOfflineSourceSeparationGetNumberOfStems(engine)`，可在推論前讀取引擎預期輸出取樣率及 stem 數量。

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

**重要：** v2.0.3 header 明確提供 `GetNumberOfStems()` 與 `GetOutputSampleRate()`，因此建立引擎後先記錄這兩個值，再比對 Process 輸出的 `num_stems`、`sample_rate`，並逐一檢查每個 stem 的 channel 數與 samples 長度。不可僅因模型名稱含 Voc 就推定輸出順序；必須使用 v2.0.3 官方範例或實際測試音檔聽辨／比對 stem，確認 vocals 與 accompaniment 的索引後才可寫出正式檔名。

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

1. 已確認 Android archive 的 arm64 ELF 與四個核心 Source Separation C API 符號均通過 CI 檢測；仍需在實際 APK linker/load 階段確認相依 `.so` 與打包路徑。
2. UVR 模型檔完整性檢測 workflow 已成功；Run #1，Commit `40eb0d187327e0d92431a4640f24a8a4000ac8dc`，Artifact `15997988714`。Workflow 下載模型並以預期 SHA-256 驗證，步驟成功；尚未執行模型推論。
3. v2.0.3 header 提供 stem count 與 output sample rate 查詢，但模型的實際 stem 數量、索引語意仍待執行與聽辨驗證。
4. Android WAV decoder 與輸入取樣率／聲道格式轉換。
5. 目標裝置的推論時間與記憶體占用。
