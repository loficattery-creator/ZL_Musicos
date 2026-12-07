#include <jni.h>
#include <cstdint>
#include <string>
#include <vector>
#include "sherpa-onnx/c-api/c-api.h"

static bool ReadModelPath(JNIEnv *env, jstring path, std::string *out) {
  if (path == nullptr) return false;
  const char *value = env->GetStringUTFChars(path, nullptr);
  if (value == nullptr) return false;
  *out = value;
  env->ReleaseStringUTFChars(path, value);
  return true;
}

static const SherpaOnnxOfflineSourceSeparation *CreateEngine(
    const std::string &model, jint threads) {
  if (model.empty() || threads <= 0) return nullptr;
  SherpaOnnxOfflineSourceSeparationConfig config{};
  config.model.uvr.model = model.c_str();
  config.model.num_threads = threads;
  config.model.debug = 0;
  config.model.provider = "cpu";
  return SherpaOnnxCreateOfflineSourceSeparation(&config);
}

extern "C" JNIEXPORT jint JNICALL
Java_cn_toside_music_mobile_instrumental_InstrumentalNative_nativeGetOutputSampleRate(
    JNIEnv *env, jclass, jstring model_path, jint num_threads) {
  std::string model;
  if (!ReadModelPath(env, model_path, &model)) return 0;
  const auto *engine = CreateEngine(model, num_threads);
  if (engine == nullptr) return 0;
  const int32_t rate = SherpaOnnxOfflineSourceSeparationGetOutputSampleRate(engine);
  SherpaOnnxDestroyOfflineSourceSeparation(engine);
  return rate;
}

extern "C" JNIEXPORT jobjectArray JNICALL
Java_cn_toside_music_mobile_instrumental_InstrumentalNative_nativeSeparate(
    JNIEnv *env, jclass, jstring model_path, jfloatArray left_channel,
    jfloatArray right_channel, jint sample_rate, jint num_threads) {
  if (left_channel == nullptr || sample_rate <= 0) return nullptr;
  const jsize count = env->GetArrayLength(left_channel);
  const bool stereo = right_channel != nullptr;
  if (count <= 0 || (stereo && env->GetArrayLength(right_channel) != count)) return nullptr;

  std::string model;
  if (!ReadModelPath(env, model_path, &model)) return nullptr;
  const auto *engine = CreateEngine(model, num_threads);
  if (engine == nullptr) return nullptr;

  std::vector<float> left(static_cast<size_t>(count));
  env->GetFloatArrayRegion(left_channel, 0, count, left.data());
  if (env->ExceptionCheck()) {
    SherpaOnnxDestroyOfflineSourceSeparation(engine);
    return nullptr;
  }
  std::vector<float> right;
  std::vector<const float *> channels{left.data()};
  if (stereo) {
    right.resize(static_cast<size_t>(count));
    env->GetFloatArrayRegion(right_channel, 0, count, right.data());
    if (env->ExceptionCheck()) {
      SherpaOnnxDestroyOfflineSourceSeparation(engine);
      return nullptr;
    }
    channels.push_back(right.data());
  }

  const auto *output = SherpaOnnxOfflineSourceSeparationProcess(
      engine, channels.data(), static_cast<int32_t>(channels.size()), count, sample_rate);
  jobjectArray result = nullptr;
  if (output != nullptr && output->stems != nullptr && output->num_stems == 2 &&
      output->sample_rate == SherpaOnnxOfflineSourceSeparationGetOutputSampleRate(engine)) {
    jclass float_array_class = env->FindClass("[F");
    if (float_array_class != nullptr) {
      result = env->NewObjectArray(output->num_stems, float_array_class, nullptr);
      for (int32_t s = 0; result != nullptr && s < output->num_stems; ++s) {
        const auto &stem = output->stems[s];
        if (stem.samples == nullptr || stem.num_channels < 1 || stem.num_channels > 2 ||
            stem.n <= 0 || stem.n > 0x3fffffff / stem.num_channels) {
          result = nullptr;
          break;
        }
        const jsize packed_count = static_cast<jsize>(stem.n * stem.num_channels);
        std::vector<jfloat> packed(static_cast<size_t>(packed_count));
        for (int32_t frame = 0; frame < stem.n; ++frame) {
          for (int32_t channel = 0; channel < stem.num_channels; ++channel) {
            if (stem.samples[channel] == nullptr) { result = nullptr; break; }
            packed[static_cast<size_t>(frame * stem.num_channels + channel)] =
                stem.samples[channel][frame];
          }
          if (result == nullptr) break;
        }
        if (result == nullptr) break;
        jfloatArray array = env->NewFloatArray(packed_count);
        if (array == nullptr) { result = nullptr; break; }
        env->SetFloatArrayRegion(array, 0, packed_count, packed.data());
        if (env->ExceptionCheck()) {
          env->DeleteLocalRef(array);
          result = nullptr;
          break;
        }
        env->SetObjectArrayElement(result, s, array);
        env->DeleteLocalRef(array);
      }
      env->DeleteLocalRef(float_array_class);
    }
  }
  if (output != nullptr) SherpaOnnxDestroySourceSeparationOutput(output);
  SherpaOnnxDestroyOfflineSourceSeparation(engine);
  return result;
}
