'use strict'

const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..', 'node_modules', 'react-native-track-player')
const files = {
  playback: path.join(root, 'android/src/main/java/com/guichaguri/trackplayer/service/player/ExoPlayback.java'),
  module: path.join(root, 'android/src/main/java/com/guichaguri/trackplayer/module/MusicModule.java'),
  js: path.join(root, 'src/trackPlayer.ts')
}

function patch(file, marker, insertion, label) {
  if (!fs.existsSync(file)) throw new Error(`TrackPlayer patch target missing: ${file}`)
  const source = fs.readFileSync(file, 'utf8')
  if (source.includes(label)) return
  const at = source.indexOf(marker)
  if (at < 0) throw new Error(`TrackPlayer patch anchor missing (${label}): ${file}`)
  fs.writeFileSync(file, source.slice(0, at) + insertion + source.slice(at), 'utf8')
}

patch(
  files.playback,
  '    public Integer getCurrentTrackIndex() {',
  `    /** Replaces the current source while retaining its queue slot and playback state. */
    public void replaceCurrentTrackSource(String sourceUri, Promise promise) {
        int index = player.getCurrentMediaItemIndex();
        if (index < 0 || index >= queue.size()) {
            promise.reject("no_current_track", "There is no current track");
            return;
        }
        Track track = queue.get(index);
        long position = Math.max(0L, player.getCurrentPosition());
        boolean playWhenReady = player.getPlayWhenReady();
        android.net.Uri replacementUri = android.net.Uri.parse(sourceUri);
        track.uri = replacementUri;
        track.resourceId = 0;
        track.type = com.guichaguri.trackplayer.service.models.TrackType.DEFAULT;
        track.originalItem.putString("url", sourceUri);
        player.replaceMediaItem(index, MediaItem.fromUri(replacementUri));
        player.seekTo(index, position);
        player.setPlayWhenReady(playWhenReady);
        manager.getMetadata().updateMetadata(this, track, Utils.isPlaying(getState()));
        promise.resolve(null);
    }

`,
  'replaceCurrentTrackSource(String sourceUri'
)

patch(
  files.module,
  '    @ReactMethod\n    public void updateMetadataForTrack(',
  `    @ReactMethod
    public void replaceCurrentTrackSource(String sourceUri, final Promise callback) {
        if (sourceUri == null || sourceUri.trim().isEmpty()) {
            callback.reject("invalid_source_uri", "The replacement source URI is empty");
            return;
        }
        waitForConnection(() -> binder.getPlayback().replaceCurrentTrackSource(sourceUri, callback));
    }

`,
  'replaceCurrentTrackSource(String sourceUri'
)

patch(
  files.js,
  '// MARK: - Control Center / Notifications API',
  `async function replaceCurrentTrackSource(sourceUri: string): Promise<void> {
  if (!isSetupedPlayer) throw new Error('TrackPlayer is not initialized')
  return TrackPlayer.replaceCurrentTrackSource(sourceUri)
}

`,
  'async function replaceCurrentTrackSource(sourceUri'
)

const exportMarker = '  updateMetadataForTrack,'
const js = fs.readFileSync(files.js, 'utf8')
if (!js.includes('  replaceCurrentTrackSource,')) {
  if (!js.includes(exportMarker)) throw new Error('TrackPlayer JS export anchor missing')
  fs.writeFileSync(files.js, js.replace(exportMarker, '  replaceCurrentTrackSource,\n' + exportMarker), 'utf8')
}

console.log('TrackPlayer local-source replacement patch applied')
