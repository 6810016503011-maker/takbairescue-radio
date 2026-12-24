package th.takbairescue.radio.radio

import android.content.Context
import android.content.res.AssetFileDescriptor
import android.media.AudioAttributes
import android.media.MediaMetadataRetriever
import android.media.SoundPool
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import th.takbairescue.radio.Prefs
import th.takbairescue.radio.R
import th.takbairescue.radio.core.ToneRules
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * PTT start tone (only the sender hears it, before the mic opens) and end tone
 * (listeners hear it when someone else stops). Media audio (USAGE_MEDIA), so it
 * works with the screen off, the foreground service, and Bluetooth/USB/side-key PTT.
 *
 * Never throws: a missing or broken custom file falls back to the built-in tone,
 * and if nothing is ready yet the caller just opens TX without a tone.
 */
class TonePlayer(context: Context, private val prefs: Prefs) {
    enum class Kind(val raw: Int, val fileName: String) {
        START(R.raw.start_tone, "start_tone.bin"),
        END(R.raw.end_tone, "end_tone.bin"),
    }

    private class Slot(val soundId: Int, val durationMs: Long)

    private val app = context.applicationContext
    private val pool = SoundPool.Builder().setMaxStreams(3).setAudioAttributes(
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
    ).build()
    private val ready = ConcurrentHashMap<Int, Boolean>()
    private val defaults = HashMap<Kind, Slot>()
    private val customs = HashMap<Kind, Slot>()

    init {
        pool.setOnLoadCompleteListener { _, id, status -> ready[id] = status == 0 }
        for (kind in Kind.entries) {
            runCatching {
                val id = pool.load(app, kind.raw, 1)
                defaults[kind] = Slot(id, rawDuration(kind.raw) ?: if (kind == Kind.START) 235 else 313)
            }.onFailure { Log.w(TAG, "default tone $kind", it) }
            reload(kind)
        }
    }

    fun customFile(kind: Kind): File = File(File(app.filesDir, "tones"), kind.fileName)

    /** Re-reads the custom file for [kind] (after pick / restore). */
    @Synchronized
    fun reload(kind: Kind) {
        customs.remove(kind)?.let { runCatching { pool.unload(it.soundId) } }
        val file = customFile(kind)
        if (!prefs.toneCustom(kind.name) || !file.isFile) return
        runCatching {
            val duration = fileDuration(file) ?: return
            customs[kind] = Slot(pool.load(file.absolutePath, 1), duration)
        }.onFailure { Log.w(TAG, "custom tone $kind", it) }
    }

    @Synchronized
    private fun slot(kind: Kind): Slot? {
        customs[kind]?.takeIf { ready[it.soundId] == true }?.let { return it }
        return defaults[kind]?.takeIf { ready[it.soundId] == true }
    }

    /** Starts the tone. Returns (streamId, how long to wait in ms) or null if nothing could play. */
    fun play(kind: Kind, maxMs: Long): Pair<Int, Long>? = try {
        val s = slot(kind)
        val stream = s?.let { pool.play(it.soundId, 1f, 1f, 1, 0, 1f) } ?: 0
        if (s == null || stream == 0) null else stream to s.durationMs.coerceAtMost(maxMs)
    } catch (e: Exception) {
        Log.w(TAG, "play $kind", e); null
    }

    fun stop(stream: Int) { runCatching { pool.stop(stream) } }

    /**
     * Copies a file picked with the system picker (SAF) into app storage after checking it.
     * Returns null on success (and turns the custom tone on), or a Thai error message.
     */
    fun importFromUri(kind: Kind, uri: Uri): String? {
        val tmp = File(File(app.filesDir, "tones").apply { mkdirs() }, "${kind.fileName}.tmp")
        try {
            val resolver = app.contentResolver
            var name = "เสียงของฉัน"
            var size = -1L
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    c.getString(0)?.takeIf { it.isNotBlank() }?.let { name = it }
                    if (!c.isNull(1)) size = c.getLong(1)
                }
            }
            val mime = resolver.getType(uri)
            if (size > ToneRules.MAX_BYTES) return ToneRules.fileProblem(name, mime, size, 1)
            var copied = 0L
            resolver.openInputStream(uri)?.use { input ->
                tmp.outputStream().use { out ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        copied += n
                        if (copied > ToneRules.MAX_BYTES) return ToneRules.fileProblem(name, mime, copied, 1)
                        out.write(buf, 0, n)
                    }
                }
            } ?: return "เปิดไฟล์ไม่ได้"
            val problem = ToneRules.fileProblem(name, mime, copied, fileDuration(tmp))
            if (problem != null) return problem
            val target = customFile(kind)
            if (target.exists()) target.delete()
            if (!tmp.renameTo(target)) return "บันทึกไฟล์ไม่สำเร็จ"
            prefs.setToneCustom(kind.name, name.take(120))
            prefs.setToneEnabled(kind.name, true)
            reload(kind)
            return null
        } catch (e: Exception) {
            Log.w(TAG, "import $kind", e)
            return "บันทึกไฟล์ไม่สำเร็จ ระหว่างนี้ใช้เสียงเดิมไปก่อน"
        } finally {
            tmp.delete()
        }
    }

    /** Restore Default: forget the custom file, back to the built-in tone. */
    fun restoreDefault(kind: Kind) {
        prefs.setToneCustom(kind.name, null)
        runCatching { customFile(kind).delete() }
        reload(kind)
    }

    private fun rawDuration(raw: Int): Long? = runCatching {
        val afd: AssetFileDescriptor = app.resources.openRawResourceFd(raw)
        afd.use { retrieve { setDataSource(it.fileDescriptor, it.startOffset, it.length) } }
    }.getOrNull()

    private fun fileDuration(file: File): Long? = retrieve { setDataSource(file.absolutePath) }

    private fun retrieve(source: MediaMetadataRetriever.() -> Unit): Long? {
        val r = MediaMetadataRetriever()
        return try {
            r.source()
            r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
        } catch (e: Exception) {
            null
        } finally {
            runCatching { r.release() }
        }
    }

    companion object { private const val TAG = "TonePlayer" }
}
