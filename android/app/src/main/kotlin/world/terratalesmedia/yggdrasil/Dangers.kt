package world.terratalesmedia.yggdrasil

import android.content.Context
import android.net.ConnectivityManager
import java.io.*
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import kotlin.concurrent.thread

/** Sites known for phishing, scams and malware. The list is on the phone, so nobody is told which addresses are opened. */
class Dangers(private val context: Context) {
    @Volatile private var packed = LongArray(0)
    @Volatile var on = true
    private val file = File(context.filesDir, "dangers.bin")
    private val trusted = java.util.concurrent.ConcurrentHashMap.newKeySet<String>() // What a person chose to open anyway, until the app closes.

    fun start() { thread(name = "dangers") { load(); refresh() } }

    private fun load() {
        for (from in listOf({ file.inputStream() as InputStream }, { context.assets.open("filters/dangers.bin.bin") })) try { packed = unpack(GZIPInputStream(from(), 65_536).use { it.readBytes() }); return } catch (_: IOException) { /* The next one, then. */ }
    }

    /** The listed domain this address belongs to, or null. */
    fun check(url: String): String? = if (!on) null else listed(packed, Sites.hostOf(url))?.takeIf { it !in trusted }
    fun trust(url: String) { listed(packed, Sites.hostOf(url))?.let(trusted::add) }

    /** Daily on Wi-Fi, and every three days otherwise: it's four megabytes. */
    private fun refresh() {
        if (!on) return
        val free = !context.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered
        val last = maxOf(file.lastModified(), context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime)
        if (System.currentTimeMillis() - last < (if (free) 1 else 3) * 86_400_000L) return
        try {
            val c = URL(LIST).openConnection() as HttpURLConnection; c.connectTimeout = 20_000; c.readTimeout = 30_000
            val hosts = c.inputStream.bufferedReader().useLines { l -> l.mapNotNull(::hostIn).toList() }
            if (hosts.size < 50_000) return
            val made = pack(hosts)
            val new = File(file.path + ".new")
            GZIPOutputStream(new.outputStream()).use { it.write(bytes(made)) }
            new.renameTo(file); packed = made
        } catch (_: Exception) { /* Offline. The next start tries again. */ }
    }

    companion object {
        // The same list, and the same way of keeping it, as src/shared/dangers.js.
        const val LIST = "https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/tif.medium.txt"

        fun hostIn(line: String): String? = line.trimEnd().takeIf { it.length > 3 && it.startsWith("||") && it.endsWith("^") }?.substring(2, line.trimEnd().length - 1)?.takeIf { h -> h.all { it in 'a'..'z' || it in '0'..'9' || it == '.' || it == '-' } }
        private fun fnv(text: String, seed: Int): Int {
            var h = seed
            for (c in text) h = (h xor c.code) * 0x01000193
            h = h xor (h ushr 16); h *= 0x85ebca6b.toInt()
            return h xor (h ushr 13)
        }
        // Compared as unsigned numbers, which flipping the top bit makes the same as ordinary comparing.
        private fun key(host: String) = ((fnv(host, 0x811c9dc5.toInt()).toLong() shl 32) or (fnv(host, 0x3c6ef372).toLong() and 0xffffffffL)) xor Long.MIN_VALUE
        fun pack(hosts: List<String>) = LongArray(hosts.size) { key(hosts[it]) }.apply { sort() }
        fun unpack(b: ByteArray): LongArray { val n = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN).asIntBuffer(); return LongArray(n.remaining() / 2) { ((n[it * 2].toLong() shl 32) or (n[it * 2 + 1].toLong() and 0xffffffffL)) xor Long.MIN_VALUE } }
        fun bytes(p: LongArray): ByteArray { val out = ByteBuffer.allocate(p.size * 8).order(ByteOrder.LITTLE_ENDIAN); for (x in p) { val k = x xor Long.MIN_VALUE; out.putInt((k ushr 32).toInt()); out.putInt(k.toInt()) }; return out.array() }
        /** The entry that covers this host: itself, or a domain it belongs to. */
        fun listed(packed: LongArray, host: String): String? {
            var h = host.lowercase().removeSuffix(".")
            while ('.' in h) { if (packed.binarySearch(key(h)) >= 0) return h; h = h.substringAfter('.') }
            return null
        }
    }
}
