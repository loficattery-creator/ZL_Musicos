package cn.toside.music.mobile.instrumental;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/** Downloads and verifies the official UVR-MDX-Net model for offline inference. */
public final class InstrumentalModelManager {
  private static final String MODEL_URL =
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/UVR-MDX-NET_Voc_FT.onnx";
  private static final String MODEL_SHA256 =
      "e411182ce2c53541fefdcc99a8f46f2fe03978eb22038b9497c1d9d95a00fad4";
  private static final long MAX_MODEL_BYTES = 90L * 1024L * 1024L;

  private InstrumentalModelManager() {}

  public static File ensureModel(File filesDir) throws Exception {
    File directory = new File(filesDir, "models");
    if (!directory.isDirectory() && !directory.mkdirs()) {
      throw new java.io.IOException("無法建立 AI 模型資料夾");
    }
    File model = new File(directory, "UVR-MDX-NET_Voc_FT.onnx");
    if (model.isFile() && model.length() > 0 && MODEL_SHA256.equals(sha256(model))) {
      return model;
    }
    if (model.exists() && !model.delete()) {
      throw new java.io.IOException("無法清除損毀的模型檔");
    }

    File partial = new File(directory, model.getName() + ".download");
    HttpURLConnection connection = null;
    try {
      connection = (HttpURLConnection) new URL(MODEL_URL).openConnection();
      connection.setConnectTimeout(20000);
      connection.setReadTimeout(60000);
      connection.setInstanceFollowRedirects(true);
      connection.setRequestProperty("User-Agent", "ZL-Musicos-Android");
      int response = connection.getResponseCode();
      if (response != HttpURLConnection.HTTP_OK) {
        throw new java.io.IOException("AI 模型下載失敗，HTTP " + response);
      }
      long declared = connection.getContentLengthLong();
      if (declared > MAX_MODEL_BYTES) throw new java.io.IOException("AI 模型檔案大小異常");
      long total = 0;
      try (InputStream in = new BufferedInputStream(connection.getInputStream());
           FileOutputStream out = new FileOutputStream(partial)) {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = in.read(buffer)) != -1) {
          total += read;
          if (total > MAX_MODEL_BYTES) throw new java.io.IOException("AI 模型超過允許大小");
          out.write(buffer, 0, read);
        }
        out.getFD().sync();
      }
      if (total == 0 || (declared > 0 && total != declared)) {
        throw new java.io.IOException("AI 模型下載不完整");
      }
      if (!MODEL_SHA256.equals(sha256(partial))) {
        throw new java.io.IOException("AI 模型 SHA-256 驗證失敗");
      }
      if (!partial.renameTo(model)) throw new java.io.IOException("無法安裝 AI 模型檔");
      return model;
    } catch (Exception error) {
      partial.delete();
      throw error;
    } finally {
      if (connection != null) connection.disconnect();
    }
  }

  private static String sha256(File file) throws Exception {
    MessageDigest digest = MessageDigest.getInstance("SHA-256");
    try (InputStream in = new FileInputStream(file)) {
      byte[] buffer = new byte[64 * 1024];
      int read;
      while ((read = in.read(buffer)) != -1) digest.update(buffer, 0, read);
    }
    StringBuilder hex = new StringBuilder(64);
    for (byte value : digest.digest()) hex.append(String.format("%02x", value & 0xff));
    return hex.toString();
  }
}
