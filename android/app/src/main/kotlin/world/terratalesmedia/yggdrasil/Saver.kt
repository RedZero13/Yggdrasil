package world.terratalesmedia.yggdrasil

import android.app.DownloadManager
import android.content.ContentValues
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.URLUtil
import org.json.JSONArray
import org.json.JSONObject

/** Saves files to the phone's Downloads. */
class Saver(private val home: MainActivity) {
    fun offer(page: Page, url: String, agent: String, disposition: String?, mime: String?, size: Long) {
        val name = URLUtil.guessFileName(url, disposition, mime)
        if (home.dangers.check(url) != null) { page.tell("notice") { put("text", "$name wasn’t saved. The site it comes from is known to be dangerous.") }; return }
        if (url.startsWith("blob:")) { made(page, url, mime); return }
        home.ask("download", page.id, { put("name", name); put("size", size); put("host", Uri.parse(url).host ?: "") }) { a ->
            if (a == null || !a.optBoolean("yes")) return@ask
            try {
                if (url.startsWith("data:")) { write(name, mime ?: "application/octet-stream", dataOf(url)); page.tell("notice") { put("text", "$name was saved to Downloads.") }; return@ask }
                val r = DownloadManager.Request(Uri.parse(url)).setTitle(name).setMimeType(mime).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
                r.addRequestHeader("User-Agent", agent)
                page.cookieFor(url)?.let { r.addRequestHeader("Cookie", it) }
                home.getSystemService(DownloadManager::class.java).enqueue(r)
                page.tell("notice") { put("text", "Saving $name to Downloads.") }
            } catch (_: Exception) { page.tell("notice") { put("text", "$name couldn’t be saved.") } }
        }
    }
    /** A file the page made itself. Only the page can read it, so it's asked to, right away, as many throw it out after a moment. */
    private fun made(page: Page, url: String, mime: String?) = page.view.evaluateJavascript(READ.replace("ADDRESS", JSONObject.quote(url))) { got ->
        val a = try { JSONArray(got) } catch (_: Exception) { page.tell("notice") { put("text", "That file couldn’t be saved.") }; return@evaluateJavascript }
        val type = a.getString(1).ifEmpty { mime ?: "application/octet-stream" }
        val name = a.getString(0).ifEmpty { URLUtil.guessFileName("https://file/", null, type) }
        home.ask("download", page.id, { put("name", name); put("size", a.getString(2).length * 3L / 4); put("host", Uri.parse(page.url).host ?: "") }) { said ->
            if (said?.optBoolean("yes") != true) return@ask
            try { write(name, type.substringBefore(';'), Base64.decode(a.getString(2), 0)); page.tell("notice") { put("text", "$name was saved to Downloads.") } } catch (_: Exception) { page.tell("notice") { put("text", "$name couldn’t be saved.") } }
        }
    }
    private fun dataOf(url: String): ByteArray { val body = url.substringAfter(','); return if (";base64" in url.substringBefore(',')) Base64.decode(Uri.decode(body), 0) else Uri.decode(body).toByteArray() }
    fun write(name: String, mime: String, data: ByteArray) {
        val at = home.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, name.replace(Regex("[/\\\\]"), "_").take(150)); put(MediaStore.Downloads.MIME_TYPE, mime) })!!
        home.contentResolver.openOutputStream(at)!!.use { it.write(data) }
    }

    private companion object {
        const val READ = """(() => {
            const u = ADDRESS; const x = new XMLHttpRequest();
            x.open('GET', u, false); x.overrideMimeType('text/plain; charset=x-user-defined'); x.send();
            const t = x.responseText; if (t.length > 1e8) return null;
            let s = ''; for (let i = 0; i < t.length; i += 8190) s += btoa(String.fromCharCode(...Array.from(t.slice(i, i + 8190), (c) => c.charCodeAt(0) & 255)));
            const a = [...document.querySelectorAll('a[download]')].find((e) => e.href === u);
            return [a?.download ?? '', x.getResponseHeader('content-type') ?? '', s]; })()"""
    }
}
