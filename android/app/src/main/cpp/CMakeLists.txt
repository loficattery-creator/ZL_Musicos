cmake_minimum_required(VERSION 3.22.1)
project(uvr_source_separation_jni LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT ANDROID)
  message(FATAL_ERROR "This JNI bridge must be built with the Android NDK")
endif()

if(NOT ANDROID_ABI STREQUAL "arm64-v8a")
  message(FATAL_ERROR "Initial UVR integration is restricted to arm64-v8a")
endif()

set(SHERPA_ROOT "${CMAKE_CURRENT_LIST_DIR}/../third_party/sherpa-onnx")
set(SHERPA_INCLUDE_DIR "${SHERPA_ROOT}/include")
set(SHERPA_LIB_DIR "${SHERPA_ROOT}/jniLibs/${ANDROID_ABI}")

foreach(required_file
    "${SHERPA_INCLUDE_DIR}/sherpa-onnx/c-api/c-api.h"
    "${SHERPA_LIB_DIR}/libsherpa-onnx-c-api.so"
    "${SHERPA_LIB_DIR}/libsherpa-onnx-cxx-api.so"
    "${SHERPA_LIB_DIR}/libonnxruntime.so")
  if(NOT EXISTS "${required_file}")
    message(FATAL_ERROR "Missing audited sherpa-onnx dependency: ${required_file}")
  endif()
endforeach()

add_library(sherpa_onnx_c_api SHARED IMPORTED)
set_target_properties(sherpa_onnx_c_api PROPERTIES
    IMPORTED_LOCATION "${SHERPA_LIB_DIR}/libsherpa-onnx-c-api.so")

add_library(sherpa_onnx_cxx_api SHARED IMPORTED)
set_target_properties(sherpa_onnx_cxx_api PROPERTIES
    IMPORTED_LOCATION "${SHERPA_LIB_DIR}/libsherpa-onnx-cxx-api.so")

add_library(onnxruntime SHARED IMPORTED)
set_target_properties(onnxruntime PROPERTIES
    IMPORTED_LOCATION "${SHERPA_LIB_DIR}/libonnxruntime.so")

add_library(uvr-source-separation-jni SHARED uvr_source_separation_jni.cpp)
target_include_directories(uvr-source-separation-jni PRIVATE "${SHERPA_INCLUDE_DIR}")
target_link_libraries(uvr-source-separation-jni
    sherpa_onnx_c_api
    sherpa_onnx_cxx_api
    onnxruntime
    log)
