package world.terratalesmedia.yggdrasil

import android.content.Context
import android.os.Process
import android.util.Log
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import kotlin.concurrent.thread

/** The blocker, its lists, and which sites it's switched off for. Every page asks it from its own network thread. */
class Shields(private val context: Context) {
    @Volatile private var blocker: Blocker? = null
    private val ready = CountDownLatch(1)
    /** Everything has been read, or couldn't be. */
    @Volatile var settled = false; private set
    private lateinit var sites: Sites
    private val dir = File(context.filesDir, "filters").apply { mkdirs() }

    @Volatile var on = true
    @Volatile var off: Set<String> = emptySet()
    @Volatile private var groups = GROUPS.toSet()

    fun start() { thread(name = "filters") { Process.setThreadPriority(4); load(); refresh() } } // Drawing comes first.

    fun choose(on: Boolean, off: Set<String>, groups: Set<String>) {
        this.on = on; this.off = off
        if (groups != this.groups) { this.groups = groups; thread(name = "filters") { load() } }
    }

    private fun lines(name: String): Sequence<String> {
        val fresh = File(dir, "$name.gz")
        val from = if (fresh.exists()) fresh.inputStream() else context.assets.open("filters/$name.txt.bin")
        return GZIPInputStream(from, 65_536).bufferedReader().lineSequence()
    }

    @Synchronized private fun load() {
        val from = System.currentTimeMillis()
        try {
            if (!::sites.isInitialized) sites = Sites(lines("suffixes"))
            val made = Blocker(sites)
            for (g in GROUPS) if (g in groups) made.read(lines(g))
            made.prepare()
            val first = blocker == null
            if (first) { blocker = made; ready.countDown() } // Blocking can start. Hiding what's left behind follows.
            val blocking = System.currentTimeMillis() - from
            made.prepareHiding()
            if (scriptlets == null) scriptlets = readScripts()
            if (!first) blocker = made
            compiled.evictAll(); kept.listFiles()?.forEach { it.delete() }
            Log.i("Yggdrasil", "${made.count} rules ready in ${System.currentTimeMillis() - from} ms, blocking after $blocking ms")
        } catch (err: Exception) {
            Log.e("Yggdrasil", "Filters couldn't be read", err)
            dir.listFiles()?.forEach { it.delete() } // A damaged download. The lists that came with the app still work.
        }
        ready.countDown()
        settled = true
    }

    // Scripts that go into pages before their own do.
    @Volatile private var scriptlets: Scriptlets? = null
    private val compiled = android.util.LruCache<String, String>(24)
    private val kept = File(dir, "run").apply { mkdirs() } // For sites opened before the lists are read, when the app has just started.
    private fun readScripts(): Scriptlets {
        val list = org.json.JSONObject(GZIPInputStream(context.assets.open("filters/resources.json.bin"), 65_536).bufferedReader().readText()).getJSONArray("scriptlets")
        val all = HashMap<String, Scriptlets.Script>()
        for (i in 0 until list.length()) {
            val s = list.getJSONObject(i)
            val script = Scriptlets.Script(s.getString("body"), s.getJSONArray("dependencies").let { n -> List(n.length()) { n.getString(it) } })
            all[s.getString("name")] = script
            val also = s.getJSONArray("aliases")
            for (j in 0 until also.length()) all[also.getString(j)] = script
        }
        return Scriptlets(all)
    }
    /** What to run in a site's pages, or null when it needs nothing. */
    fun script(host: String): String? {
        if (host.isEmpty() || offFor(host)) return null
        val b = blocker; val s = scriptlets
        val file = File(kept, host.filter { it.isLetterOrDigit() || it in ".-" })
        if (b == null || s == null || !settled) return try { if (file.exists()) file.readText() else null } catch (_: Exception) { null }
        val made = compiled[host] ?: (try { s.compile(b.scripts(host)) } catch (_: Exception) { null }.orEmpty()).also {
            compiled.put(host, it)
            if (it.isNotEmpty()) thread { try { file.writeText(it) } catch (_: Exception) {} }
        }
        return made.ifEmpty { null }
    }

    /** Asks for newer lists once a week, from the same place as on computers. */
    private fun refresh() {
        val stamp = File(dir, "stamp")
        if (System.currentTimeMillis() - stamp.lastModified() < WEEK) return
        if (!stamp.exists()) { stamp.writeText(""); return } // The lists that came with a new install are fresh enough.
        try {
            for ((name, urls) in LISTS) {
                val out = File(dir, "$name.new")
                java.util.zip.GZIPOutputStream(out.outputStream()).bufferedWriter().use { w ->
                    for (u in urls) { val c = URL(u).openConnection() as HttpURLConnection; c.connectTimeout = 20_000; c.readTimeout = 30_000; c.inputStream.bufferedReader().use { r -> r.forEachLine { w.appendLine(it) } } }
                }
                if (out.length() < if (name == "ai") 2_000 else 50_000) { out.delete(); return }
                out.renameTo(File(dir, "$name.gz"))
            }
            stamp.setLastModified(System.currentTimeMillis())
            load()
        } catch (_: Exception) { /* Offline. The next start tries again. */ }
    }

    fun offFor(host: String) = !on || off.any { host == it || host.endsWith(".$it") }
    fun siteOf(host: String) = if (::sites.isInitialized) sites.siteOf(host) else host

    /** On a network thread. The first page of a cold start waits a moment for the lists, so nothing slips past them. */
    fun blocks(url: String, page: String, kind: Int): Boolean {
        if (page.isEmpty() || offFor(Sites.hostOf(page))) return false
        val b = blocker ?: run { ready.await(4, TimeUnit.SECONDS); blocker } ?: return false
        return try { b.blocks(url, page, kind) } catch (err: Exception) { Log.w("Yggdrasil", "Filter failed on ${url.take(80)}", err); false }
    }
    fun hiding(page: String): List<String> = if (offFor(Sites.hostOf(page))) emptyList() else blocker?.hiding(page).orEmpty()
    fun hiding(page: String, found: Collection<String>): List<String> = if (offFor(Sites.hostOf(page))) emptyList() else blocker?.hiding(page, found).orEmpty()

    companion object {
        private const val WEEK = 7 * 86_400_000L
        val GROUPS = listOf("ads", "trackers", "annoyances", "ai")
        private const val P = "https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets"
        private fun ublock(vararg names: String) = names.map { "$P/ublock-origin/$it.txt" }
        // The same lists as src/shared/filter-lists.js. A test compares the two.
        val LISTS = mapOf(
            "ads" to listOf("$P/easylist/easylist.txt", "$P/peter-lowe/serverlist.txt") + ublock("badware", "filters-2020", "filters-2021", "filters-2022", "filters-2023", "filters-2024", "filters", "quick-fixes", "resource-abuse", "unbreak"),
            "trackers" to listOf("$P/easylist/easyprivacy.txt") + ublock("privacy"),
            "annoyances" to listOf("$P/easylist/easylist-cookie.txt") + ublock("annoyances-others", "annoyances-cookies"),
            "ai" to listOf("https://raw.githubusercontent.com/uBlockOrigin/uAssetsCDN/main/thirdparties/easylist-ai.txt"),
        )

        /** What a request is for. Android doesn't say, so it's read from what the page says it accepts, and the address. */
        fun kindOf(url: String, headers: Map<String, String>, main: Boolean): Int {
            if (main) return Blocker.Kind.PAGE
            val accept = (headers["Accept"] ?: headers["accept"] ?: "").lowercase()
            val path = url.substringBefore('?').substringBefore('#').lowercase()
            return when {
                accept.startsWith("text/html") -> Blocker.Kind.FRAME
                accept.startsWith("text/css") -> Blocker.Kind.STYLE
                accept.startsWith("image/") -> Blocker.Kind.IMAGE
                SCRIPT.containsMatchIn(path) -> Blocker.Kind.SCRIPT
                FONT.containsMatchIn(path) -> Blocker.Kind.FONT
                MEDIA.containsMatchIn(path) || "Range" in headers -> Blocker.Kind.MEDIA
                headers.keys.any { it.equals("Origin", true) || it.equals("X-Requested-With", true) && headers[it] == "XMLHttpRequest" } -> Blocker.Kind.FETCH or Blocker.Kind.FONT
                else -> Blocker.Kind.SCRIPT or Blocker.Kind.FETCH or Blocker.Kind.PING or Blocker.Kind.OTHER
            }
        }
        private val SCRIPT = Regex("\\.m?js$"); private val FONT = Regex("\\.(woff2?|ttf|otf|eot)$"); private val MEDIA = Regex("\\.(mp4|webm|m4[as]|mp3|ogg|opus|m3u8|mpd|ts)$")

        /** An empty answer of the right kind, so pages carry on instead of waiting or complaining. */
        fun nothing(kind: Int): android.webkit.WebResourceResponse {
            val type = when { kind and Blocker.Kind.SCRIPT != 0 -> "text/javascript"; kind == Blocker.Kind.STYLE -> "text/css"; kind == Blocker.Kind.FRAME -> "text/html"; kind == Blocker.Kind.IMAGE -> "image/gif"; else -> "text/plain" }
            val body = if (kind == Blocker.Kind.IMAGE) PIXEL else ByteArray(0)
            return android.webkit.WebResourceResponse(type, "utf-8", 200, "OK", mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store"), ByteArrayInputStream(body))
        }
        private val PIXEL = android.util.Base64.decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", 0)
    }
}
