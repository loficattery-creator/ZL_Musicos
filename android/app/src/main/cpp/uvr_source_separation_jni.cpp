#include <jni.h>
#include <cstdint>
#include <string>
#include <vector>
#include <algorithm>

#include "sherpa-onnx/c-api/c-api.h"

// JNI contract for cn.toside.music.mobile.instrumental.InstrumentalNative.
// Input is decoded, normalized, planar float PCM. This layer does not decode
// MP3/AAC/FLAC and does not write WAV files.
extern "C" JNIEXPORT jobjectArray JNICALL
Java_cn_toside_music_mobile_instrumental_InstrumentalNative_nativeSeparate(
    JNIEnv *env, jclass,
    jstring model_path,
    jfloatArray left_channel,
    jfloatArray right_channel,
    jint sample_rate,
    jint num_threads) {
  if (model_path == nullptr || left_channel == nullptr ||
      sample_rate <= 0 || num_threads <= 0) {
    return nullptr;
  }

  const jsize left_size = env->GetArrayLength(left_channel);
  const bool stereo = right_channel != nullptr;
  const jsize right_size = stereo ? env->GetArrayLength(right_channel) : left_size;
  if (left_size <= 0 || left_size != right_size) return nullptr;

  const char *model_utf = env->GetStringUTFChars(model_path, nullptr);
  if (model_utf == nullptr) return nullptr;
  const std::string model(model_utf);
  env->ReleaseStringUTFChars(model_path, model_utf);

  std::vector<float> left(static_cast<size_t>(left_size));
  std::vector<float> right;
  env->GetFloatArrayRegion(left_channel, 0, left_size, left.data());
  if (env->ExceptionCheck()) return nullptr;

  std::vector<const float *> channels;
  channels.push_back(left.data());
  if (stereo) {
    right.resize(static_cast<size_t>(right_size));
    env->GetFloatArrayRegion(right_channel, 0, right_size, right.data());
    if (env->ExceptionCheck()) return nullptr;
    channels.push_back(right.data());
  }

  SherpaOnnxOfflineSourceSeparationConfig config{};
  config.model.uvr.model = model.c_str();
  config.model.num_threads = num_threads;
  config.model.debug = 0;
  config.model.provider = "cpu";

  const SherpaOnnxOfflineSourceSeparation *engine =
      SherpaOnnxCreateOfflineSourceSeparation(&config);
  if (engine == nullptr) return nullptr;

  const int32_t expected_stems =
      SherpaOnnxOfflineSourceSeparationGetNumberOfStems(engine);
  const int32_t expected_rate =
      SherpaOnnxOfflineSourceSeparationGetOutputSampleRate(engine);

  const SherpaOnnxSourceSeparationOutput *output =
      SherpaOnnxOfflineSourceSeparationProcess(
          engine, channels.data(), static_cast<int32_t>(channels.size()),
          static_cast<int32_t>(left_size), sample_rate);

  jobjectArray result = nullptr;
  if (output != nullptr && output->stems != nullptr &&
      output->num_stems > 0 && output->num_stems == expected_stems &&
      output->sample_rate > 0 && output->sample_rate == expected_rate) {
    jclass float_array_class = env->FindClass("[F");
    if (float_array_class != nullptr) {
      result = env->NewObjectArray(output->num_stems, float_array_class, nullptr);
      for (int32_t stem_index = 0; result != nullptr &&
           stem_index < output->num_stems; ++stem_index) {
        const SherpaOnnxSourceSeparationStem &stem = output->stems[stem_index];
        if (stem.samples == nullptr || stem.num_channels <= 0 ||
            stem.num_channels > 2 || stem.n <= 0) {
          result = nullptr;
          break;
        }

        const jsize packed_count =
            static_cast<jsize>(stem.n * stem.num_channels);
        std::vector<jfloat> packed(static_cast<size_t>(packed_count));
        for (int32_t frame = 0; frame < stem.n; ++frame) {
          for (int32_t channel = 0; channel < stem.num_channels; ++channel) {
            if (stem.samples[channel] == nullptr) {
              result = nullptr;
              break;
            }
            packed[static_cast<size_t>(frame * stem.num_channels + channel)] =
                stem.samples[channel][frame];
          }
          if (result == nullptr) break;
        }
        if (result == nullptr) break;

        jfloatArray stem_array = env->NewFloatArray(packed_count);
        if (stem_array == nullptr) {
          result = nullptr;
          break;
        }
        env->SetFloatArrayRegion(stem_array, 0, packed_count, packed.data());
        if (env->ExceptionCheck()) {
          env->DeleteLocalRef(stem_array);
          result = nullptr;
          break;
        }
        env->SetObjectArrayElement(result, stem_index, stem_array);
        env->DeleteLocalRef(stem_array);
      }
      env->DeleteLocalRef(float_array_class);
    }
  }

  if (output != nullptr) SherpaOnnxDestroySourceSeparationOutput(output);
  SherpaOnnxDestroyOfflineSourceSeparation(engine);
  return result;
}
