package cn.toside.music.mobile.instrumental;

/**
 * Thin declaration matching uvr_source_separation_jni.cpp.
 *
 * The Android arm64 native library is staged into the app's jniLibs directory
 * by the audited native-build workflow. Call isAvailable() before invoking
 * nativeSeparate(); a false result must leave normal playback unchanged.
 */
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

  public static boolean isAvailable() {
    return LIBRARY_LOADED;
  }

  /**
   * @param modelPath absolute path to UVR ONNX model
   * @param leftChannel normalized PCM float samples in [-1, 1]
   * @param rightChannel second channel, or null for mono
   * @param sampleRate decoded input sample rate in Hz
   * @param numThreads positive inference thread count
   * @return packed interleaved float samples for each stem, in native order;
   *         null if engine creation, inference, or output validation fails
   *
   * Must be called from a worker thread. The caller must not assume which
   * returned stem is vocals or accompaniment until model output is verified.
   */
  public static native float[][] nativeSeparate(
      String modelPath,
      float[] leftChannel,
      float[] rightChannel,
      int sampleRate,
      int numThreads);
}
