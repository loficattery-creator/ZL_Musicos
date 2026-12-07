package cn.toside.music.mobile.instrumental;

import android.net.Uri;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class InstrumentalModule extends ReactContextBaseJavaModule {
  private final ExecutorService worker = Executors.newSingleThreadExecutor();

  InstrumentalModule(ReactApplicationContext context) { super(context); }

  @Override public String getName() { return "InstrumentalModule"; }

  @ReactMethod
  public void getStatus(Promise promise) {
    File model = modelFile();
    WritableMap status = Arguments.createMap();
    status.putBoolean("nativeAvailable", InstrumentalNative.isAvailable());
    status.putBoolean("modelReady", model.isFile() && model.length() > 0);
    status.putBoolean("inferenceAvailable", InstrumentalNative.isAvailable());
    status.putBoolean("audioDecodeReady", true);
    status.putBoolean("separationReady", InstrumentalNative.isAvailable() && model.isFile() && model.length() > 0);
    status.putString("engine", "sherpa-onnx-uvr-mdx-net");
    status.putString("reason", InstrumentalNative.isAvailable() && model.isFile() && model.length() > 0 ? "ready-for-local-audio" : (!InstrumentalNative.isAvailable() ? "native-engine-unavailable" : "model-not-installed"));
    promise.resolve(status);
  }

  @ReactMethod
  public void downloadModel(Promise promise) {
    worker.execute(() -> {
      try {
        File model = InstrumentalModelManager.ensureModel(
            getReactApplicationContext().getFilesDir());
        WritableMap result = Arguments.createMap();
        result.putBoolean("ready", true);
        result.putDouble("sizeBytes", (double) model.length());
        promise.resolve(result);
      } catch (Exception error) {
        promise.reject("E_MODEL_DOWNLOAD", error.getMessage(), error);
      }
    });
  }

  /** Decodes a local/content URI, separates it, and writes only the non-vocal stem. */
  @ReactMethod
  public void createAccompaniment(String audioUri, Promise promise) {
    if (audioUri == null || audioUri.trim().isEmpty()) {
      promise.reject("E_AUDIO_URI", "音訊來源無效");
      return;
    }
    worker.execute(() -> {
      try {
        if (!InstrumentalNative.isAvailable()) throw new IllegalStateException("AI 原生引擎尚未載入");
        File model = modelFile();
        if (!model.isFile() || model.length() == 0) throw new IllegalStateException("尚未安裝 AI 分離模型");
        InstrumentalAudioDecoder.DecodedAudio decoded =
            InstrumentalAudioDecoder.decode(getReactApplicationContext(), Uri.parse(audioUri));
        int outputRate = InstrumentalNative.nativeGetOutputSampleRate(model.getAbsolutePath(), 2);
        if (outputRate < 8000 || outputRate > 192000) throw new IllegalStateException("無法取得模型輸出取樣率");
        float[][] stems = InstrumentalNative.nativeSeparate(model.getAbsolutePath(),
            decoded.left, decoded.right, decoded.sampleRate, 2);
        if (stems == null || stems.length != 2 || stems[1] == null) {
          throw new IllegalStateException("AI 伴奏分離失敗");
        }
        int channels = decoded.right == null ? 1 : 2;
        float[] accompaniment = stems[1];
        if (accompaniment.length == 0 || accompaniment.length % channels != 0) {
          throw new IllegalStateException("AI 伴奏輸出格式不符");
        }
        File outputDir = new File(getReactApplicationContext().getCacheDir(), "instrumental");
        File output = new File(outputDir, Integer.toHexString(audioUri.hashCode()) + ".wav");
        InstrumentalWavWriter.writePcm16(output, accompaniment, outputRate, channels);
        WritableMap result = Arguments.createMap();
        result.putString("uri", Uri.fromFile(output).toString());
        result.putInt("sampleRate", outputRate);
        result.putInt("channels", channels);
        result.putInt("durationFrames", accompaniment.length / channels);
        result.putString("stem", "non-vocals");
        promise.resolve(result);
      } catch (Exception error) {
        promise.reject("E_ACCOMPANIMENT", error.getMessage(), error);
      }
    });
  }

  private File modelFile() {
    return new File(getReactApplicationContext().getFilesDir(), "models/UVR-MDX-NET_Voc_FT.onnx");
  }

  @Override
  public void invalidate() {
    worker.shutdownNow();
    super.invalidate();
  }
}
