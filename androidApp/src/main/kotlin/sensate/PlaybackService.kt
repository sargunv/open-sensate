package sensate

import android.app.*
import android.content.Intent
import android.media.*
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Binder
import dev.sargunv.sensate.R
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

class PlaybackService : Service(), Audio {
    private val scope = MainScope()
    private lateinit var session: MediaSession
    private var media: MediaPlayer? = null
    private val pairings by lazy { getSharedPreferences("audio", MODE_PRIVATE) }
    private val manager by lazy { getSystemService(NotificationManager::class.java) }
    private val sound by lazy { getSystemService(AudioManager::class.java) }
    private val focus by lazy {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setOnAudioFocusChangeListener {
                if (it < 0 && player.state.value.phase == Phase.Playing) player.toggle()
            }
            .build()
    }
    private lateinit var player: Sensate

    inner class Connection(val studio: Studio) : Binder()

    private lateinit var binder: Connection

    override fun onCreate() {
        super.onCreate()
        val catalog = runCatching {
            assets.open("catalog.json").bufferedReader().use { Catalog.parse(it.readText()) }
        }
            .getOrDefault(Catalog())
        player = Sensate(scope, catalog, this)
        binder = Connection(Studio(player, scope))
        manager.createNotificationChannel(
            NotificationChannel("session", "Playback", NotificationManager.IMPORTANCE_LOW)
        )
        session = MediaSession(this, "Open Sensate")
        session.setCallback(
            object : MediaSession.Callback() {
                override fun onPlay() {
                    if (player.state.value.phase == Phase.Paused) player.toggle()
                }

                override fun onPause() {
                    if (player.state.value.phase == Phase.Playing) player.toggle()
                }

                override fun onStop() = player.stop()
            }
        )
        scope.launch {
            var foreground = false
            player.state
                .map {
                    Triple(
                        it.playing,
                        it.phase,
                        it.starting?.title
                            ?: if (it.transfer != null) "Transferring to Sensate" else null,
                    )
                }
                .distinctUntilChanged()
                .collect { (track, phase, pendingTitle) ->
                    session.isActive = track != null
                    if (track == null && pendingTitle == null) {
                        if (foreground) {
                            stopForeground(STOP_FOREGROUND_REMOVE)
                            stopSelf()
                            foreground = false
                        }
                        return@collect
                    }
                    val title = track?.title ?: pendingTitle
                    val state =
                        if (phase == Phase.Playing) PlaybackState.STATE_PLAYING
                        else PlaybackState.STATE_PAUSED
                    session.setMetadata(
                        MediaMetadata.Builder()
                            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                            .build()
                    )
                    session.setPlaybackState(
                        PlaybackState.Builder()
                            .setActions(
                                PlaybackState.ACTION_PAUSE or
                                    PlaybackState.ACTION_PLAY or
                                    PlaybackState.ACTION_STOP
                            )
                            .setState(state, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
                            .build()
                    )
                    val open =
                        PendingIntent.getActivity(
                            this@PlaybackService,
                            0,
                            Intent(this@PlaybackService, MainActivity::class.java),
                            PendingIntent.FLAG_IMMUTABLE,
                        )
                    val notification =
                        Notification.Builder(this@PlaybackService, "session")
                            .setSmallIcon(R.drawable.pebble)
                            .setContentTitle(title)
                            .setContentIntent(open)
                            .setOngoing(true)
                    if (track != null)
                        notification.setStyle(
                            Notification.MediaStyle().setMediaSession(session.sessionToken)
                        )
                    if (!foreground) {
                        startService(Intent(this@PlaybackService, PlaybackService::class.java))
                        foreground = true
                    }
                    startForeground(1, notification.build())
                }
        }
    }

    override fun onBind(intent: Intent) = binder

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_NOT_STICKY

    override fun onDestroy() {
        scope.cancel()
        clear()
        session.release()
        super.onDestroy()
    }

    override suspend fun prepare(track: Track, loop: Boolean) {
        val uri = pairings.getString(track.trackName, null) ?: track.audioUrl ?: return
        val next = MediaPlayer()
        media = next
        next.setDataSource(this, Uri.parse(uri))
        next.isLooping = loop
        withTimeoutOrNull(20000) {
            suspendCancellableCoroutine<Boolean> { continuation ->
                next.setOnPreparedListener { if (continuation.isActive) continuation.resume(true) }
                next.setOnErrorListener { _, _, _ ->
                    val message = "Couldn't play the paired audio. Check the file or network."
                    if (continuation.isActive)
                        continuation.resumeWithException(IllegalStateException(message))
                    else player.notify(message)
                    true
                }
                next.prepareAsync()
            }
        } ?: error("Timed out loading the soundscape.")
    }

    override fun play() {
        val audio = media ?: return
        if (sound.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) audio.start()
        else player.notify("Audio is in use by another app.")
    }

    override fun pause() {
        media?.pause()
    }

    override fun clear() {
        media?.release()
        media = null
        sound.abandonAudioFocusRequest(focus)
    }

    override fun volume(percent: Int) {
        media?.setVolume(percent / 100f, percent / 100f)
    }

    override suspend fun pair(name: String, source: String?) {
        if (source != null)
            contentResolver.takePersistableUriPermission(
                Uri.parse(source),
                Intent.FLAG_GRANT_READ_URI_PERMISSION,
            )
        val previous = pairings.getString(name, null)
        pairings.edit().putString(name, source).apply()
        if (previous != null && previous !in pairings.all.values) {
            runCatching {
                contentResolver.releasePersistableUriPermission(
                    Uri.parse(previous),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION,
                )
            }
        }
    }
}
