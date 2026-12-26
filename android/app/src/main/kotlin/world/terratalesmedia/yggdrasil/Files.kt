package world.terratalesmedia.yggdrasil

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.FileNotFoundException
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

/** Our own pages, served from inside the app under names that can't exist on the web. */
class Files(private val context: Context) {
    private val articles = ConcurrentHashMap<String, String>()

    /** The interface. Only its own view can load it. */
    fun face(r: WebResourceRequest) = asset(r.url.path.orEmpty().let { if (it == "/") "/phone/index.html" else it }, FACE_RULES)
    /** The rules each bundled app runs under, from the suite itself. One without rules doesn't run. */
    private val rules by lazy { try { JSONObject(context.assets.open("web/suite/rules.json").bufferedReader().readText()) } catch (_: Exception) { JSONObject() } }
    /** An app from a suite: name.apps… is suite/name. */
    fun app(r: WebResourceRequest): WebResourceResponse {
        val name = r.url.host.orEmpty().removeSuffix(".${Page.APPS}")
        if (!rules.has(name)) return none()
        val path = r.url.path.orEmpty()
        // These work out their own addresses, so a path that isn't a file is the app itself.
        return asset("/suite/$name" + if ('.' in path.substringAfterLast('/')) path else if (path.endsWith("/")) "${path}index.html" else "/index.html", rules.getString(name))
    }

    private fun asset(path: String, rules: String): WebResourceResponse {
        if (".." in path) return none()
        return try {
            val type = TYPES[path.substringAfterLast('.')] ?: "application/octet-stream"
            WebResourceResponse(type, if (type.startsWith("text/") || type == "image/svg+xml") "utf-8" else null, 200, "OK", mapOf("Content-Security-Policy" to rules, "X-Content-Type-Options" to "nosniff", "Referrer-Policy" to "no-referrer"), context.assets.open("web$path"))
        } catch (_: FileNotFoundException) { none() }
    }

    fun keep(key: String, html: String) { if (articles.size > 30) articles.clear(); articles[key] = html }
    fun article(r: WebResourceRequest): WebResourceResponse {
        val html = articles[r.url.lastPathSegment] ?: "<!doctype html><title>Reading mode</title><p>Go back to reload the original page."
        return WebResourceResponse("text/html", "utf-8", 200, "OK", mapOf("Content-Security-Policy" to "default-src 'none'; img-src https: http: data:; media-src https: http:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'", "Referrer-Policy" to "no-referrer"), ByteArrayInputStream(html.toByteArray()))
    }

    companion object {
        private const val FACE_RULES = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        private val TYPES = mapOf("html" to "text/html", "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css", "svg" to "image/svg+xml", "png" to "image/png", "webp" to "image/webp", "woff2" to "font/woff2", "wasm" to "application/wasm", "json" to "application/json", "jpg" to "image/jpeg", "jpeg" to "image/jpeg", "gif" to "image/gif", "avif" to "image/avif", "ico" to "image/x-icon", "ttf" to "font/ttf", "mp3" to "audio/mpeg", "m4a" to "audio/mp4", "ogg" to "audio/ogg", "wav" to "audio/wav", "glb" to "model/gltf-binary", "txt" to "text/plain")
        fun none() = WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }
}
