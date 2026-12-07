package cn.toside.music.mobile.instrumental;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.io.File;

public final class InstrumentalModule extends ReactContextBaseJavaModule {
  InstrumentalModule(ReactApplicationContext context) {
    super(context);
  }

  @Override
  public String getName() {
    return "InstrumentalModule";
  }

  @ReactMethod
  public void getStatus(Promise promise) {
    ReactApplicationContext context = getReactApplicationContext();
    File model = new File(context.getFilesDir(), "models/UVR-MDX-NET_Voc_FT.onnx");
    com.facebook.react.bridge.WritableMap status =
        com.facebook.react.bridge.Arguments.createMap();
    status.putBoolean("nativeAvailable", InstrumentalNative.isAvailable());
    status.putBoolean("modelReady", model.isFile() && model.length() > 0);
    status.putBoolean("separationReady",
        InstrumentalNative.isAvailable() && model.isFile() && model.length() > 0);
    status.putString("engine", "sherpa-onnx-uvr-mdx-net");
    promise.resolve(status);
  }
}
