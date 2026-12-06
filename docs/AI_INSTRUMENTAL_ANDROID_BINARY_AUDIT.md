# AI 伴奏：sherpa-onnx v2.0.3 Android 發行資產核對

> 核對日期：2026-12-07。依 GitHub v2.0.3 Release API 與同一 tag 的 C API 建置設定核對；尚未下載二進位、檢查 ELF 或在 Android 裝置執行。

## 發行資產核對

官方 Release：`https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.3`

第一階段 Android arm64-v8a 應優先使用通用 Android archive：

- `sherpa-onnx-v2.0.3-android.tar.bz2`
- 大小：47,988,767 bytes
- Release API digest：`sha256:2a30b222abae6d5cf544df2f1ba0b8fcf896c12118151ee7a25569565e2fbebb`
- URL：`https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-v2.0.3-android.tar.bz2`

其他同版資產不可混淆：

| 資產 | 大小 | 用途判斷 |
|---|---:|---|
| `sherpa-onnx-2.0.3.aar` | 52,411,426 bytes | Android AAR；需檢查是否包含所需 C API 與 native ABI |
| `sherpa-onnx-static-link-onnxruntime-2.0.3.aar` | 39,999,115 bytes | 靜態連結 ONNX Runtime 變體；不可未驗證就替代一般 AAR |
| `sherpa-onnx-v2.0.3-android-aarch64-termux-shared.tar.bz2` | 17,867,876 bytes | Termux shared 變體，不作為 Android app 首選 |
| `sherpa-onnx-v2.0.3-android-armeabi-v7a-termux-shared.tar.bz2` | 17,398,352 bytes | Termux shared 變體，不作為 Android app 首選 |

Release API digest 是 GitHub 資產中繼資料；必須在 CI 或本機實際下載後執行 SHA-256，才能記錄本機核驗成功。

## v2.0.3 C API 匯出設定

同一 tag 的 `sherpa-onnx/c-api/CMakeLists.txt` 建立 `sherpa-onnx-c-api`，並在 Android/Linux 使用 `sherpa-onnx-symbols-c.lds` 作為 version script。

該 version script 的 global 規則為：

```text
SherpaOnnx*;
```

因此從 v2.0.3 原始碼建置設定可確認 SherpaOnnx C API 家族是預期匯出的符號範圍；但這**不能取代**對 Release archive/AAR 實際 ELF 的 `readelf -Ws` / `nm -D` 檢查，也不能證明下載的每個 Android binary 都包含 source-separation 實作。

## 下一個二進位驗收步驟

1. 下載上述通用 Android archive 與一般 AAR，對照 Release digest 執行 SHA-256。
2. 列出 archive 內所有 `.so`、`.a`、`c-api.h` 與 include 路徑，記錄 arm64-v8a 實際目錄結構。
3. 對 arm64-v8a 的 shared library 執行 `readelf -h`、`readelf -Ws` 或 `nm -D`，確認架構及以下符號是否存在：
   - `SherpaOnnxCreateOfflineSourceSeparation`
   - `SherpaOnnxOfflineSourceSeparationProcess`
   - `SherpaOnnxDestroyOfflineSourceSeparation`
   - `SherpaOnnxDestroySourceSeparationOutput`
4. 以最小 JNI smoke-test 專案連結實際 library，先完成 create/destroy，再處理官方 WAV。
5. 只有實際產生 vocals/accompaniment WAV 並驗證可解碼、非全零後，才進入播放器整合。

## 本階段結論

已確認官方 v2.0.3 的發行資產名稱、大小、digest metadata，以及 C API 的 Android symbol export 規則。尚未確認 Release 二進位內的實際 library 名稱、ELF 匯出符號、依賴庫與 stem 輸出順序；不得把原始碼建置設定當成二進位測試結果。
