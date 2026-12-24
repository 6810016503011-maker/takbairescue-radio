package th.takbairescue.radio.radio

import android.graphics.Bitmap
import android.util.Base64
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

object ChatPhoto {
    const val MAX_BYTES = 450 * 1024

    fun compressJpeg(src: Bitmap, maxEdge: Int = 1280): String {
        val longest = max(src.width, src.height).coerceAtLeast(1)
        val scale = if (longest > maxEdge) maxEdge.toFloat() / longest else 1f
        val width = (src.width * scale).roundToInt().coerceAtLeast(1)
        val height = (src.height * scale).roundToInt().coerceAtLeast(1)
        val scaled = if (width == src.width && height == src.height) src
        else Bitmap.createScaledBitmap(src, width, height, true)
        var quality = 82
        var bytes: ByteArray
        do {
            val out = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, quality, out)
            bytes = out.toByteArray()
            quality -= 8
        } while (bytes.size > MAX_BYTES && quality >= 42)
        if (bytes.size > MAX_BYTES && maxEdge > 640) return compressJpeg(src, (maxEdge * 0.7f).roundToInt())
        return "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
    }
}
