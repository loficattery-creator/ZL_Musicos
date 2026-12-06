# UVR JNI bridge implementation status

## Added source

- `android/app/src/main/cpp/uvr_source_separation_jni.cpp`
- Commit: `488d60f2831bf23d57eda0f933739bcb8247c5bb`
- Target JNI class: `cn.toside.music.mobile.instrumental.InstrumentalNative`
- Native method: `nativeSeparate(String modelPath, float[] left, float[] right, int sampleRate, int numThreads)`
- Return: one packed interleaved float array per output stem, preserving the stem order reported by sherpa-onnx. The bridge intentionally does not assign vocals/accompaniment names.

## Current boundary

This is native source code only. It is **not yet part of the Android build**:
- No CMakeLists.txt or Gradle externalNativeBuild wiring has been added.
- The sherpa-onnx headers and shared libraries have not yet been copied into the Android source tree.
- No Kotlin `InstrumentalNative` declaration or React Native module/package registration exists yet.
- The bridge has not been compiled, loaded in an APK, or run against the UVR model.

## Required before integration

1. Add the exact v2.0.3 headers and arm64 shared libraries from the audited Android archive, preserving dependent shared libraries and licenses.
2. Add CMake target and link every required sherpa-onnx dependency; build arm64 first.
3. Add Kotlin JNI declaration and a React Native module with background execution and cancellation.
4. Return output metadata (sample rate, channel count, frames per stem) alongside stem buffers; do not infer it from input metadata.
5. Run the official sample through the Android native bridge and validate WAV output and stem identity by listening before naming either stem.
6. Only then add player UI and cache integration.

## Safety and playback behavior

The bridge is synchronous native code and must only be invoked from a worker thread. The future React Native module must not block the UI thread, must cancel stale work when the current track changes, and must leave original playback untouched on any decode/model/separation failure.
