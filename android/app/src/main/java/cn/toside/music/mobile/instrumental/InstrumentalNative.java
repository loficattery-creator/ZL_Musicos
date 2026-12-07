package cn.toside.music.mobile.instrumental;

/** JNI bridge to the sherpa-onnx UVR source-separation engine. */
public final class InstrumentalNative {
  private static final boolean LIBRARY_LOADED;

  static {
    boolean loaded;
    try {
      System.loadLibrary("uvr-source-separation-jni");
      loaded = true;
    } catch (UnsatisfiedLinkError | SecurityException error) {
      loaded = false;
    }
    LIBRARY_LOADED = loaded;
  }

  private InstrumentalNative() {}

  public static boolean isAvailable() { return LIBRARY_LOADED; }

  /** Returns the model's output sample rate, or zero if the engine cannot load. */
  public static native int nativeGetOutputSampleRate(String modelPath, int numThreads);

  /**
   * Returns packed interleaved stems in sherpa-onnx order:
   * index 0 = vocals, index 1 = non-vocals/accompaniment.
   * Invoke only from a worker thread.
   */
  public static native float[][] nativeSeparate(String modelPath, float[] leftChannel,
      float[] rightChannel, int sampleRate, int numThreads);
}
