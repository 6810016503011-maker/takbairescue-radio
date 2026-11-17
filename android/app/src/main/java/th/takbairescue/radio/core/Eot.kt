package th.takbairescue.radio.core

import org.json.JSONObject
import kotlin.random.Random

/** Port of src/lib/eot.ts — end-of-transmission packet on data topic "eot". */
data class EndOfTransmission(val identity: String, val transmissionId: String)

object Eot {
    const val TOPIC = "eot"

    fun encode(event: EndOfTransmission): ByteArray =
        JSONObject().put("t", "eot").put("i", event.identity).put("id", event.transmissionId)
            .toString().toByteArray(Charsets.UTF_8)

    fun decode(payload: ByteArray): EndOfTransmission? = try {
        val o = JSONObject(String(payload, Charsets.UTF_8))
        val i = o.opt("i"); val id = o.opt("id")
        if (o.opt("t") != "eot" || i !is String || i.isEmpty() || id !is String || id.isEmpty()) null
        else EndOfTransmission(i, id)
    } catch (_: Exception) {
        null
    }

    fun newTransmission(identity: String, now: Long = System.currentTimeMillis()): EndOfTransmission {
        val rand = (1..6).map { "0123456789abcdefghijklmnopqrstuvwxyz"[Random.nextInt(36)] }.joinToString("")
        return EndOfTransmission(identity, "$identity-${now.toString(36)}-$rand")
    }
}
