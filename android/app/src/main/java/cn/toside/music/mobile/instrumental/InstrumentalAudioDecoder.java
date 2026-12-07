package cn.toside.music.mobile.instrumental;

import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Decodes a local/content audio URI to normalized planar PCM for UVR inference.
 * Call from a worker thread. This deliberately accepts only PCM16/PCM float
 * decoder output and caps duration to avoid unbounded allocations on TV devices.
 */
public final class InstrumentalAudioDecoder {
  private static final long MAX_DECODED_BYTES = 160L * 1024L * 1024L;
  private static final long TIMEOUT_US = 10_000L;

  public static final class DecodedAudio {
    public final float[] left;
    public final float[] right;
    public final int sampleRate;

    DecodedAudio(float[] left, float[] right, int sampleRate) {
      this.left = left;
      this.right = right;
      this.sampleRate = sampleRate;
    }
  }

  private InstrumentalAudioDecoder() {}

  public static DecodedAudio decode(Context context, Uri uri) throws IOException {
    if (context == null || uri == null) throw new IllegalArgumentException("Audio URI is required");

    MediaExtractor extractor = new MediaExtractor();
    MediaCodec codec = null;
    ByteArrayOutputStream pcm = new ByteArrayOutputStream();
    boolean inputDone = false;
    boolean outputDone = false;
    int sampleRate = 0;
    int channels = 0;
    int pcmEncoding = 2; // AudioFormat.ENCODING_PCM_16BIT

    try {
      extractor.setDataSource(context, uri, null);
      int audioTrack = -1;
      MediaFormat inputFormat = null;
      for (int i = 0; i < extractor.getTrackCount(); i++) {
        MediaFormat candidate = extractor.getTrackFormat(i);
        String mime = candidate.getString(MediaFormat.KEY_MIME);
        if (mime != null && mime.startsWith("audio/")) {
          audioTrack = i;
          inputFormat = candidate;
          break;
        }
      }
      if (audioTrack < 0 || inputFormat == null) throw new IOException("No audio track found");

      extractor.selectTrack(audioTrack);
      String mime = inputFormat.getString(MediaFormat.KEY_MIME);
      codec = MediaCodec.createDecoderByType(mime);
      codec.configure(inputFormat, null, null, 0);
      codec.start();

      MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
      while (!outputDone) {
        if (!inputDone) {
          int inputIndex = codec.dequeueInputBuffer(TIMEOUT_US);
          if (inputIndex >= 0) {
            ByteBuffer input = codec.getInputBuffer(inputIndex);
            if (input == null) throw new IOException("Decoder input buffer unavailable");
            int size = extractor.readSampleData(input, 0);
            if (size < 0) {
              codec.queueInputBuffer(inputIndex, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
              inputDone = true;
            } else {
              codec.queueInputBuffer(inputIndex, 0, size, extractor.getSampleTime(), 0);
              extractor.advance();
            }
          }
        }

        int outputIndex = codec.dequeueOutputBuffer(info, TIMEOUT_US);
        if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          MediaFormat outputFormat = codec.getOutputFormat();
          sampleRate = outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE);
          channels = outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
          if (outputFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
            pcmEncoding = outputFormat.getInteger(MediaFormat.KEY_PCM_ENCODING);
          }
          if (channels < 1 || channels > 2 || sampleRate < 8000 || sampleRate > 192000) {
            throw new IOException("Unsupported decoded audio format");
          }
        } else if (outputIndex >= 0) {
          ByteBuffer output = codec.getOutputBuffer(outputIndex);
          if (output != null && info.size > 0) {
            if ((long) pcm.size() + info.size > MAX_DECODED_BYTES) {
              throw new IOException("Audio is too long for on-device separation");
            }
            output.position(info.offset);
            output.limit(info.offset + info.size);
            byte[] chunk = new byte[info.size];
            output.get(chunk);
            pcm.write(chunk);
          }
          outputDone = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
          codec.releaseOutputBuffer(outputIndex, false);
        }
      }
    } catch (IllegalStateException error) {
      throw new IOException("Audio decoder failed", error);
    } finally {
      try { if (codec != null) { codec.stop(); codec.release(); } } catch (RuntimeException ignored) {}
      extractor.release();
    }

    if (sampleRate == 0 || channels == 0 || pcm.size() == 0) {
      throw new IOException("Decoder produced no PCM audio");
    }
    byte[] bytes = pcm.toByteArray();
    int bytesPerSample = pcmEncoding == 4 ? 4 : (pcmEncoding == 2 ? 2 : 0);
    if (bytesPerSample == 0) throw new IOException("Unsupported PCM encoding: " + pcmEncoding);
    int frameBytes = bytesPerSample * channels;
    int frames = bytes.length / frameBytes;
    if (frames <= 0) throw new IOException("Decoded audio is empty");

    float[] left = new float[frames];
    float[] right = channels == 2 ? new float[frames] : null;
    ByteBuffer data = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
    for (int i = 0; i < frames; i++) {
      left[i] = readSample(data, pcmEncoding);
      if (channels == 2) right[i] = readSample(data, pcmEncoding);
    }
    return new DecodedAudio(left, right, sampleRate);
  }

  private static float readSample(ByteBuffer data, int encoding) {
    if (encoding == 4) {
      float value = data.getFloat();
      return Math.max(-1.0f, Math.min(1.0f, value));
    }
    return data.getShort() / 32768.0f;
  }
}
