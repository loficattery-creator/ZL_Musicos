package cn.toside.music.mobile.instrumental;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** Writes interleaved normalized float PCM as a standard little-endian PCM16 WAV. */
public final class InstrumentalWavWriter {
  private InstrumentalWavWriter() {}

  public static File writePcm16(File destination, float[] interleaved,
      int sampleRate, int channels) throws IOException {
    if (destination == null || interleaved == null) {
      throw new IllegalArgumentException("Destination and PCM samples are required");
    }
    if (sampleRate < 8000 || sampleRate > 192000 ||
        (channels != 1 && channels != 2) ||
        interleaved.length == 0 || interleaved.length % channels != 0) {
      throw new IOException("Invalid WAV audio format");
    }
    long dataBytesLong = (long) interleaved.length * 2L;
    if (dataBytesLong > 0x7fffffffL - 36L) {
      throw new IOException("WAV output exceeds RIFF size limit");
    }
    int dataBytes = (int) dataBytesLong;
    File parent = destination.getParentFile();
    if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
      throw new IOException("Unable to create WAV output directory");
    }
    File temporary = new File(destination.getPath() + ".partial");
    boolean complete = false;
    try (OutputStream out = new BufferedOutputStream(new FileOutputStream(temporary))) {
      writeAscii(out, "RIFF");
      writeLe32(out, 36 + dataBytes);
      writeAscii(out, "WAVE");
      writeAscii(out, "fmt ");
      writeLe32(out, 16);
      writeLe16(out, 1);
      writeLe16(out, channels);
      writeLe32(out, sampleRate);
      writeLe32(out, sampleRate * channels * 2);
      writeLe16(out, channels * 2);
      writeLe16(out, 16);
      writeAscii(out, "data");
      writeLe32(out, dataBytes);
      for (float sample : interleaved) {
        float clipped = Math.max(-1.0f, Math.min(1.0f, sample));
        int value = clipped <= -1.0f ? -32768 :
            Math.round(clipped * 32767.0f);
        writeLe16(out, value & 0xffff);
      }
      out.flush();
      complete = true;
    } finally {
      if (!complete) temporary.delete();
    }
    if (destination.exists() && !destination.delete()) {
      temporary.delete();
      throw new IOException("Unable to replace previous WAV output");
    }
    if (!temporary.renameTo(destination)) {
      temporary.delete();
      throw new IOException("Unable to finalize WAV output");
    }
    return destination;
  }

  private static void writeAscii(OutputStream out, String value) throws IOException {
    for (int i = 0; i < value.length(); i++) out.write((byte) value.charAt(i));
  }

  private static void writeLe16(OutputStream out, int value) throws IOException {
    out.write(value & 0xff);
    out.write((value >>> 8) & 0xff);
  }

  private static void writeLe32(OutputStream out, int value) throws IOException {
    out.write(value & 0xff);
    out.write((value >>> 8) & 0xff);
    out.write((value >>> 16) & 0xff);
    out.write((value >>> 24) & 0xff);
  }
}
