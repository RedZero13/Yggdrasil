package world.terratalesmedia.yggdrasil

import android.Manifest
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.app.SearchManager
import android.app.UiModeManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Insets
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.print.PrintManager
import android.util.Base64
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import android.webkit.*
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import androidx.webkit.ProfileStore
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlin.concurrent.thread
import org.json.JSONObject

/**
 * The window. The interface is one web view that fills it, and pages sit on top of that in the space the interface leaves
 * for them. When a panel opens, the interface comes to the front, see-through where there's nothing to show.
 */
@SuppressLint("SetJavaScriptEnabled")
class MainActivity : Activity() {
    val shields get() = (application as App).shields
    val dangers get() = (application as App).dangers
    val files by lazy { Files(this) }
    val saver by lazy { Saver(this) }
    val fullscreen = Fullscreen()
    var wishes = JSONObject(); private set
    private val keep by lazy { Keep(this) }
    private lateinit var root: FrameLayout
    private lateinit var face: WebView
    private lateinit var pages: FrameLayout
    private var line: androidx.webkit.JavaScriptReplyProxy? = null
    private val waiting = ArrayDeque<String>()
    private val open = LinkedHashMap<String, Page>(16, 0.75f, true) // Oldest use first.
    private val asleep = HashMap<String, Bundle>()
    private var shown: Page? = null
    private var top = 0; private var bottom = 0; private var covered = true; private var docked = false
    private var tracking: Regex? = null
    private val asks = HashMap<String, (JSONObject?) -> Unit>()
    private var chosen: ValueCallback<Array<Uri>>? = null
    private val allowed = HashMap<Int, (Boolean) -> Unit>()

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        window.setDecorFitsSystemWindows(false)
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        val engine = WebViewCompat.getCurrentWebViewPackage(this)?.versionName?.substringBefore('.')?.toIntOrNull() ?: 0
        if (engine < OLDEST) { tooOld(); return }
        face = WebView(this); pages = FrameLayout(this).apply { visibility = View.INVISIBLE; setBackgroundColor(Color.WHITE) }
        root = FrameLayout(this).apply { addView(pages, MATCH_PARENT, MATCH_PARENT); addView(face, MATCH_PARENT, MATCH_PARENT) }
        setContentView(root)
        root.setOnApplyWindowInsetsListener { _, i -> place(); tellInsets(i); i }
        // The bar already keeps pages clear of the phone's own edges. Told of them as well, sites would leave the same room twice.
        pages.setOnApplyWindowInsetsListener { _, i ->
            val low = if (spread) lowest(i) else 0
            WindowInsets.Builder(i).setDisplayCutout(null).setInsets(WindowInsets.Type.displayCutout(), Insets.NONE).setInsets(WindowInsets.Type.ime(), Insets.NONE)
                .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 0, 0, (i.getInsets(WindowInsets.Type.systemBars()).bottom - low).takeIf { spread } ?: 0)).build()
        }
        root.viewTreeObserver.addOnGlobalFocusChangeListener { _, now -> if (now === face) tuck(false) } // Someone on a keyboard has reached the bar.
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        if (many()) ProfileStore.getInstance().run { if (Page.PRIVATE in allProfileNames) try { deleteProfile(Page.PRIVATE) } catch (_: Exception) { /* still in use */ } }
        ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(object : ServiceWorkerClientCompat() {
            override fun shouldInterceptRequest(r: WebResourceRequest): WebResourceResponse? {
                val from = r.requestHeaders["Referer"] ?: r.requestHeaders["Origin"] ?: return null
                val kind = Shields.kindOf(r.url.toString(), r.requestHeaders, false)
                return if (shields.blocks(r.url.toString(), from, kind)) Shields.nothing(kind) else null
            }
        })
        startFace()
        take(intent)
    }

    /** Phones keep their page engine up to date through the app shop. One that hasn't is missing years of security fixes. */
    private fun tooOld() {
        val pad = dp(28.0)
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = android.view.Gravity.CENTER_VERTICAL; setPadding(pad, pad, pad, pad)
            addView(TextView(context).apply { setText(R.string.old_title); textSize = 24f; isAccessibilityHeading = true })
            addView(TextView(context).apply { setText(R.string.old_text); textSize = 16f; setPadding(0, pad / 2, 0, pad / 2) })
            addView(Button(context).apply { setText(R.string.old_button); setOnClickListener { try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.webview"))) } catch (_: Exception) {} } })
        })
    }

    private fun startFace() {
        face.setBackgroundColor(Color.TRANSPARENT)
        face.overScrollMode = View.OVER_SCROLL_NEVER
        face.settings.apply { textZoom = 100 /* The interface grows everything with the phone's text size itself, so it knows what still fits. */; javaScriptEnabled = true; domStorageEnabled = false; allowFileAccess = false; allowContentAccess = false; blockNetworkLoads = false; mediaPlaybackRequiresUserGesture = false; saveFormData = false }
        // Nothing but our own files can load here, whatever the interface is made to ask for.
        face.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest) = if (r.url.host == Page.FACE && r.url.scheme == "https") files.face(r) else Files.none()
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true
            override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean { recreate(); return true }
        }
        face.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(r: PermissionRequest) { // The camera, to scan a sync code.
                if (r.resources.toList() == listOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) need(Manifest.permission.CAMERA) { if (it) r.grant(r.resources) else r.deny() } else r.deny()
            }
            override fun onConsoleMessage(m: ConsoleMessage): Boolean { Log.println(if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) Log.ERROR else Log.DEBUG, "Yggdrasil", "${m.message()} (${m.sourceId()}:${m.lineNumber()})"); return true }
            override fun onShowFileChooser(v: WebView, c: ValueCallback<Array<Uri>>, p: FileChooserParams) = choose(c, p)
        }
        WebViewCompat.addWebMessageListener(face, "yggNative", setOf("https://${Page.FACE}")) { _, message, _, main, reply -> if (main) { line = reply; heard(JSONObject(message.data!!), reply) } }
        face.loadUrl("https://${Page.FACE}/")
    }

    // ── Talking to the interface ──

    fun tell(what: String, more: JSONObject.() -> Unit = {}) {
        val text = JSONObject().put("on", what).apply(more).toString()
        runOnUiThread { line?.postMessage(text) ?: waiting.addLast(text) }
    }
    /** Asks the person something. The answer is null if they closed the question. */
    fun ask(what: String, page: String, more: JSONObject.() -> Unit, then: (JSONObject?) -> Unit) {
        val key = UUID.randomUUID().toString()
        runOnUiThread { asks[key] = then; tell("ask") { put("what", what); put("id", page); put("key", key); more() } }
    }

    private fun heard(m: JSONObject, reply: androidx.webkit.JavaScriptReplyProxy) {
        val n = m.optInt("n")
        fun done(v: Any? = null) = runOnUiThread { reply.postMessage(JSONObject().put("re", n).put("ok", v ?: JSONObject.NULL).toString()) }
        fun sorry(why: String) = runOnUiThread { reply.postMessage(JSONObject().put("re", n).put("no", why).toString()) }
        val id = m.optString("id")
        val page = open[id]
        try {
            when (m.getString("do")) {
                "boot" -> { done(boot()); while (waiting.isNotEmpty()) reply.postMessage(waiting.removeFirst()) }
                "save" -> { keep.save(m.getString("name"), m.getString("text")); if (m.getString("name") == "glances") Widgets.refresh(this); done() }
                "pin" -> done(Widgets.canPin(this) && Widgets.pin(this, m.getString("item")))
                "lock" -> done(keep.lock(m.getString("text")))
                "unlock" -> done(keep.unlock(m.getString("text")))
                "confirm" -> confirm(m.optString("title"), m.optString("text")) { done(it) }
                "secret" -> { secret = m.getBoolean("on"); private(shown?.isPrivate == true) }
                "http" -> thread { try { done(http(m)) } catch (err: Exception) { sorry(err.message ?: "failed") } }
                "wishes" -> { wish(m); done() }
                "layout" -> { val was = bottom; top = dp(m.getDouble("top")); bottom = dp(m.getDouble("bottom")); if (bottom != was) settle() /* It has something to say. */; place() }
                "cover" -> { docked = m.optBoolean("dock"); cover(m.getBoolean("on")) }
                "ready" -> { Log.i("Yggdrasil", "Interface ready in ${android.os.SystemClock.elapsedRealtime() - android.os.Process.getStartElapsedRealtime()} ms"); reportFullyDrawn() }
                "bars" -> window.insetsController?.setSystemBarsAppearance(if (m.getBoolean("light")) LIGHT else 0, LIGHT)
                "open" -> { show(at(id, m.optBoolean("private")).also { p -> m.optString("url").takeIf { it.isNotEmpty() }?.let(p::go) }, m.optBoolean("behind")); done() }
                "show" -> { show(wake(id, m.optBoolean("private"), m.optString("url")), false); done() }
                "none" -> { settle(); shown = null; pages.visibility = View.INVISIBLE; private(false) }
                "close" -> close(id)
                "go" -> page?.go(m.getString("url"))
                "http-ok" -> page?.allowHttp(m.getString("url"))
                "danger-ok" -> page?.allowDanger(m.getString("url"))
                "back" -> page?.view?.goBack()
                "forward" -> page?.view?.goForward()
                "reload" -> page?.view?.reload()
                "stop" -> page?.view?.stopLoading()
                "desktop" -> page?.desktop(m.getBoolean("on"))
                "find" -> page?.view?.run { val t = m.optString("text"); if (t.isEmpty()) clearMatches() else findAllAsync(t) }
                "next" -> page?.view?.findNext(m.optBoolean("down", true))
                "run" -> page?.view?.evaluateJavascript(m.getString("code")) { done(it) } ?: done("null")
                "article" -> { val key = UUID.randomUUID().toString(); files.keep(key, m.getString("html")); page?.go(Page.READ + key); done(Page.READ + key) }
                "answer" -> asks.remove(m.getString("key"))?.invoke(m.optJSONObject("say"))
                "copy" -> getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("", m.getString("text")).apply { if (m.optBoolean("secret")) description.extras = android.os.PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) } })
                "share" -> startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, m.getString("text")).putExtra(Intent.EXTRA_SUBJECT, m.optString("title")), null))
                "print" -> page?.view?.let { getSystemService(PrintManager::class.java).print(it.title ?: "Page", it.createPrintDocumentAdapter(it.title ?: "Page"), null) }
                "keepFile" -> { saver.write(m.getString("name"), m.optString("type", "application/octet-stream"), Base64.decode(m.getString("data"), 0)); done() }
                "fetchFile" -> page?.let { saver.offer(it, m.getString("url"), it.agent(false), null, null, -1) }
                "forget" -> { forget(m); done() }
                "clearPrivate" -> clearPrivate()
                "default" -> asDefault()
                "outside" -> startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(m.getString("url"))).addCategory(Intent.CATEGORY_BROWSABLE))
                "leave" -> moveTaskToBack(true)
                else -> sorry("unknown")
            }
        } catch (err: Exception) { 
            Log.w("Yggdrasil", "${m.optString("do")} failed", err); sorry(err.message ?: "failed")
            // Never a blank screen without a word.
            if (m.optString("do") in setOf("open", "show", "go")) tell("failed") { put("id", id); put("url", m.optString("url").ifEmpty { page?.url ?: "" }); put("why", "other"); put("http", "") }
        }
    }

    private fun boot() = JSONObject().put("kept", JSONObject(keep.all() as Map<*, *>)).put("dark", dark()).put("scale", resources.configuration.fontScale.toDouble()).put("version", BuildConfig.VERSION_NAME).put("device", Build.MODEL).put("engine", WebViewCompat.getCurrentWebViewPackage(this)?.versionName ?: "")
        .put("private", many()).put("suite", assets.list("web/suite")?.isNotEmpty() == true).put("isDefault", isDefault()).put("pins", Widgets.canPin(this)).also { root.requestApplyInsets() }

    private fun wish(m: JSONObject) {
        wishes = m
        fun list(k: String) = m.optJSONArray(k)?.let { a -> (0 until a.length()).mapTo(HashSet()) { a.getString(it) } } ?: emptySet<String>()
        if (Build.VERSION.SDK_INT >= 31) getSystemService(UiModeManager::class.java).setApplicationNightMode(when (m.optString("theme")) { "light" -> UiModeManager.MODE_NIGHT_NO; "dark" -> UiModeManager.MODE_NIGHT_YES; else -> UiModeManager.MODE_NIGHT_AUTO })
        shields.choose(m.optBoolean("shields", true), list("off"), list("groups"))
        dangers.on = m.optBoolean("danger", true)
        tracking = m.optString("tracking").takeIf { it.isNotEmpty() }?.let { Regex(it, RegexOption.IGNORE_CASE) }
        if (!m.optBoolean("tuck", true)) settle()
        open.values.forEach { it.wish(); it.rearm() }
    }
    /** The address without the parts that only follow people around, or null if it had none. */
    fun clean(url: String): String? {
        val re = tracking ?: return null
        val q = url.indexOf('?'); if (q < 0 || '#' in url.substring(0, q)) return null
        val end = url.indexOf('#', q).let { if (it < 0) url.length else it }
        val parts = url.substring(q + 1, end).split('&')
        val kept = parts.filter { !re.matches(it.substringBefore('=')) }
        return if (kept.size == parts.size) null else url.substring(0, q) + (if (kept.isEmpty()) "" else "?" + kept.joinToString("&")) + url.substring(end)
    }

    /** For the interface only: sync's file, and the book catalogues of bundled apps. Never with a page's cookies. */
    private fun http(m: JSONObject): JSONObject {
        var url = URL(m.getString("url"))
        val first = url
        lateinit var c: HttpURLConnection
        for (hop in 0..6) {
            require(url.protocol == "https" || (url.protocol == "http" && Sites.isLocal(url.host))) { "That address needs https." }
            c = request(url, m, url.authority == first.authority)
            if (!m.optBoolean("follow") || c.responseCode !in 301..308 || c.responseCode == 304) break
            url = URL(url, c.getHeaderField("Location") ?: break); c.disconnect()
        }
        val status = c.responseCode
        val body = (if (status < 400) c.inputStream else c.errorStream)?.use { s ->
            val out = java.io.ByteArrayOutputStream(); val buf = ByteArray(65_536)
            while (true) { val k = s.read(buf); if (k < 0) break; out.write(buf, 0, k); require(out.size() < 150_000_000) { "too large" } }
            out.toByteArray()
        } ?: ByteArray(0)
        return JSONObject().put("status", status).put("etag", c.getHeaderField("ETag") ?: "").put("type", c.contentType ?: "").put("url", url.toString()).put("body", Base64.encodeToString(body, Base64.NO_WRAP))
    }
    /** @param known whether this is still the place that was asked for, so that a password isn't handed on to another */
    private fun request(url: URL, m: JSONObject, known: Boolean): HttpURLConnection {
        val c = url.openConnection() as HttpURLConnection
        c.requestMethod = m.getString("method"); c.connectTimeout = 15_000; c.readTimeout = 30_000; c.instanceFollowRedirects = false; c.useCaches = false
        m.getJSONObject("headers").let { h -> for (k in h.keys()) if (known || !k.equals("authorization", true)) c.setRequestProperty(k, h.getString(k)) }
        if (m.has("body")) { val b = Base64.decode(m.getString("body"), 0); c.doOutput = true; c.setFixedLengthStreamingMode(b.size); c.outputStream.use { it.write(b) } }
        return c
    }

    // ── Pages ──

    fun has(p: Page) = open.containsValue(p)
    private fun at(id: String, isPrivate: Boolean) = open.getOrPut(id) { Page(this, id, isPrivate && many()) }
    private fun wake(id: String, isPrivate: Boolean, url: String): Page = open[id] ?: at(id, isPrivate).also { p -> asleep.remove(id)?.let(p::restore) ?: p.go(url) }
    private fun show(p: Page, behind: Boolean) {
        if (p.view.parent == null) pages.addView(p.view, MATCH_PARENT, MATCH_PARENT)
        if (behind) { p.view.visibility = View.GONE; return }
        shown?.takeIf { it !== p }?.view?.apply { visibility = View.GONE; onPause() }
        if (shown !== p) settle()
        shown = p; open[p.id] // Marks it as just used.
        p.view.visibility = View.VISIBLE; p.view.onResume(); pages.visibility = View.VISIBLE
        private(p.isPrivate)
        rest(KEEP)
    }
    /** Private tabs stay out of screenshots and the list of recent apps. */
    private fun private(on: Boolean) = if (on || secret) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    /** Puts the tabs used longest ago to sleep. They come back with their history and place. */
    private fun rest(most: Int) {
        for (p in open.values.toList()) { if (open.size <= most) return; if (p === shown) continue; asleep[p.id] = p.save(); open.remove(p.id); p.close(); tell("slept") { put("id", p.id) } }
    }
    private fun close(id: String) { asleep.remove(id); open.remove(id)?.let { if (shown === it) { shown = null; pages.visibility = View.INVISIBLE; private(false) }; it.close() } }
    fun opened(from: Page): Page {
        val id = "w" + UUID.randomUUID().toString().take(8)
        val p = at(id, from.isPrivate)
        tell("opened") { put("id", id); put("from", from.id); put("private", from.isPrivate) }
        return p
    }
    fun lost(p: Page, crashed: Boolean) { open.remove(p.id); if (shown === p) { shown = null; pages.visibility = View.INVISIBLE }; p.close(); p.tell("lost") { put("crashed", crashed) } }

    private fun many() = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
    private fun clearPrivate() {
        for (p in open.values.filter { it.isPrivate }) close(p.id)
        if (!many()) return
        val store = ProfileStore.getInstance()
        store.getProfile(Page.PRIVATE)?.let { it.cookieManager.removeAllCookies(null); it.webStorage.deleteAllData() }
        // The profile itself goes when nothing uses it any more, which is at the next start at the latest.
        try { store.deleteProfile(Page.PRIVATE) } catch (_: Exception) {}
    }
    private fun forget(m: JSONObject) {
        if (m.optBoolean("sites")) { CookieManager.getInstance().removeAllCookies(null); WebStorage.getInstance().deleteAllData(); GeolocationPermissions.getInstance().clearAll() }
        if (m.optBoolean("cache")) (shown?.view ?: face).clearCache(true)
        if (m.optBoolean("history")) { open.values.forEach { it.view.clearHistory() }; asleep.clear() }
        m.optString("site").takeIf { it.isNotEmpty() }?.let { url ->
            val jar = CookieManager.getInstance(); val host = Uri.parse(url).host.orEmpty(); val site = shields.siteOf(host)
            for (c in jar.getCookie(url)?.split(';').orEmpty()) { val name = c.substringBefore('=').trim(); for (d in listOf("", "; domain=$host", "; domain=$site")) jar.setCookie(url, "$name=; path=/; max-age=0$d") }
            WebStorage.getInstance().deleteOrigin(Uri.parse(url).run { "$scheme://$authority" }); jar.flush()
        }
    }

    // ── Layout ──

    private fun dp(v: Double) = (v * resources.displayMetrics.density).toInt()
    private fun insets() = root.rootWindowInsets?.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
    private fun place() {
        val i = insets() ?: return
        val keys = root.rootWindowInsets.getInsets(WindowInsets.Type.ime()).bottom
        val p = pages.layoutParams as FrameLayout.LayoutParams
        val (l, t, r, b) = listOf(i.left, i.top + top, i.right, if (docked && keys > 0) keys + bottom else maxOf(if (spread) lowest(root.rootWindowInsets) else i.bottom + bottom, if (covered) 0 else keys))
        if (p.leftMargin != l || p.topMargin != t || p.rightMargin != r || p.bottomMargin != b) { p.setMargins(l, t, r, b); pages.layoutParams = p }
        val f = face.layoutParams as FrameLayout.LayoutParams
        val typing = if (covered) keys else 0
        if (f.bottomMargin != typing) { f.bottomMargin = typing; face.layoutParams = f }
    }
    private fun tellInsets(w: WindowInsets) {
        val i = w.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()); val d = resources.displayMetrics.density
        tell("insets") { put("top", i.top / d); put("bottom", i.bottom / d); put("left", i.left / d); put("right", i.right / d); put("keys", w.isVisible(WindowInsets.Type.ime())) }
    }

    // ── The bar steps aside while someone scrolls down ──

    private var tucked = false; private var spread = false // Out of the way, and whether pages have its room. They keep it until it's back.
    private var ran = 0; private var calm = 0L; private var slide: ValueAnimator? = null
    /** Buttons for back and home keep their strip. A line to swipe on lies over the page. */
    private fun lowest(w: WindowInsets) = w.getInsets(WindowInsets.Type.tappableElement()).bottom
    fun arriving(p: Page) { if (p === shown) tuck(false) }
    fun scrolled(p: Page, y: Int, was: Int) {
        if (p !== shown || covered) return
        if (y <= 0) { tuck(false); return }
        if (android.os.SystemClock.uptimeMillis() < calm) { ran = 0; return } // The page is finding its place at its new height, which isn't someone scrolling.
        val by = y - was
        ran = if ((by > 0) == (ran > 0)) ran + by else by
        if (ran > dp(24.0)) tuck(true) else if (ran < -dp(24.0)) tuck(false)
    }
    private fun mayTuck() = wishes.optBoolean("tuck", true) && top == 0 && bottom > 0 && !docked && !getSystemService(AccessibilityManager::class.java).isTouchExplorationEnabled &&
        shown?.let { it.length() - it.view.height > 3 * bottom } == true // On a page barely longer than the screen it would only flicker.
    fun tuck(on: Boolean) {
        if (on == tucked || (on && !mayTuck())) return
        tucked = on; ran = 0; calm = android.os.SystemClock.uptimeMillis() + 400
        val from = pages.clipBounds?.bottom ?: pages.height
        slide?.cancel()
        if (on) { spread = true; place(); pages.requestApplyInsets() }
        val i = insets() ?: return settle()
        val to = root.height - i.top - top - if (on) lowest(root.rootWindowInsets) else i.bottom + bottom
        pages.clipBounds = Rect(0, 0, pages.width, from)
        slide = ValueAnimator.ofInt(from, to).apply {
            duration = 180
            addUpdateListener { pages.clipBounds = Rect(0, 0, root.width, it.animatedValue as Int) }
            addListener(object : android.animation.AnimatorListenerAdapter() {
                private var stopped = false
                override fun onAnimationCancel(a: android.animation.Animator) { stopped = true }
                override fun onAnimationEnd(a: android.animation.Animator) { if (stopped) return; slide = null; if (tucked) pages.clipBounds = null else settle() }
            })
            start()
        }
    }
    /** The bar is back at once. */
    private fun settle() {
        slide?.cancel(); slide = null; ran = 0
        pages.clipBounds = null
        if (!tucked && !spread) return
        tucked = false; spread = false; calm = android.os.SystemClock.uptimeMillis() + 400
        place(); pages.requestApplyInsets()
    }

    private fun cover(on: Boolean) {
        covered = on
        settle()
        (if (on) face else pages).bringToFront()
        // A screen reader must not wander into what's behind a panel.
        pages.importantForAccessibility = if (on) View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        if (on) face.requestFocus() else shown?.view?.requestFocus()
        place()
    }

    inner class Fullscreen {
        private var view: View? = null; private var done: WebChromeClient.CustomViewCallback? = null; private var of: Page? = null
        val on get() = view != null
        fun enter(p: Page, v: View, c: WebChromeClient.CustomViewCallback) {
            if (view != null) { c.onCustomViewHidden(); return }
            view = v; done = c; of = p
            root.addView(v.apply { setBackgroundColor(Color.BLACK) }, MATCH_PARENT, MATCH_PARENT)
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            window.insetsController?.run { systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE; hide(WindowInsets.Type.systemBars()) }
        }
        fun leave(p: Page? = of) {
            if (view == null || p !== of) return
            root.removeView(view); view = null; of = null
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            window.insetsController?.show(WindowInsets.Type.systemBars())
            done?.onCustomViewHidden(); done = null
        }
    }

    // ── What pages ask for ──

    private fun need(vararg names: String, then: (Boolean) -> Unit) {
        if (names.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) { then(true); return }
        val code = 100 + allowed.size
        allowed[code] = then
        requestPermissions(names, code)
    }
    override fun onRequestPermissionsResult(code: Int, names: Array<String>, said: IntArray) { allowed.remove(code)?.invoke(said.isNotEmpty() && said.any { it == PackageManager.PERMISSION_GRANTED }) }

    fun permit(p: Page, r: PermissionRequest) {
        val wants = r.resources.mapNotNull { WANTS[it] }
        // Protected video needs no permission on Android, where the phone's maker built the player in.
        if (r.resources.all { it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID }) { if (p.isPrivate) r.deny() else ask("video", p.id, { put("host", r.origin.host) }) { if (it?.optBoolean("yes") == true) r.grant(r.resources) else r.deny() }; return }
        if (wants.isEmpty() || r.origin.scheme != "https") { r.deny(); return }
        ask(wants.joinToString("+") { it.first }, p.id, { put("host", r.origin.host) }) { a ->
            if (a?.optBoolean("yes") != true) { r.deny(); return@ask }
            need(*wants.map { it.second }.toTypedArray()) { if (it) r.grant(r.resources.filter { x -> x in WANTS }.toTypedArray()) else r.deny() }
        }
    }
    fun locate(p: Page, origin: String, c: GeolocationPermissions.Callback) = ask("location", p.id, { put("host", Uri.parse(origin).host) }) { a ->
        if (a?.optBoolean("yes") != true) c.invoke(origin, false, false) else need(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION) { c.invoke(origin, it, false) }
    }
    fun choose(c: ValueCallback<Array<Uri>>, p: WebChromeClient.FileChooserParams): Boolean {
        chosen?.onReceiveValue(null); chosen = c
        return try { startActivityForResult(p.createIntent().apply {
            // Android knows few kinds of file by their ending, and would hide the ones it doesn't.
            if (p.acceptTypes.any { it.startsWith(".") && MimeTypeMap.getSingleton().getMimeTypeFromExtension(it.drop(1)) == null }) { type = "*/*"; removeExtra(Intent.EXTRA_MIME_TYPES) }
            if (p.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true) }, FILE); true } catch (_: Exception) { chosen = null; false }
    }
    @Deprecated("The replacement needs a library this app does without")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        if (code == CONFIRM) { confirming?.invoke(result == RESULT_OK); confirming = null; return }
        if (code != FILE) { super.onActivityResult(code, result, data); return }
        val many = data?.clipData?.let { c -> Array(c.itemCount) { c.getItemAt(it).uri } }
        chosen?.onReceiveValue(many ?: WebChromeClient.FileChooserParams.parseResult(result, data)); chosen = null
    }
    private var secret = false
    private var confirming: ((Boolean) -> Unit)? = null
    /** Asks for the phone's own screen lock: a fingerprint, a face, or the code. A phone without one has nothing to ask for. */
    private fun confirm(title: String, text: String, then: (Boolean) -> Unit) {
        @Suppress("DEPRECATION") // The replacement hides the code behind a fingerprint, and differs between versions of Android.
        val asks = getSystemService(android.app.KeyguardManager::class.java).createConfirmDeviceCredentialIntent(title, text) ?: return then(true)
        confirming?.invoke(false); confirming = then
        @Suppress("DEPRECATION") startActivityForResult(asks, CONFIRM)
    }
    /** An address for another app, such as mailto: or a shop's own app. Always asked about first. */
    fun outside(p: Page, url: String) {
        val intent = try { Intent.parseUri(url, Intent.URI_INTENT_SCHEME) } catch (_: Exception) { return }
        // Only what a link in any browser may do: no choosing one of our own screens, or a part of an app that isn't for links.
        intent.addCategory(Intent.CATEGORY_BROWSABLE); intent.component = null; intent.selector = null
        intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK
        if (intent.`package` == packageName) return
        val to = packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
        if (to == null) { intent.getStringExtra("browser_fallback_url")?.takeIf { it.startsWith("https://") }?.let { p.go(it) } ?: p.tell("notice") { put("text", "No app on this phone opens that link.") }; return }
        ask("outside", p.id, { put("app", to.loadLabel(packageManager).toString()); put("scheme", intent.scheme ?: "") }) { if (it?.optBoolean("yes") == true) try { startActivity(intent) } catch (_: Exception) {} }
    }

    // ── From and to the rest of the phone ──

    private fun take(i: Intent?) {
        if (i?.action == START) { val to = i.data?.schemeSpecificPart ?: "home"; tell("asked") { put("start", to) }; i.action = null; return } // From a widget.
        val text = when (i?.action) { Intent.ACTION_VIEW -> i.dataString; Intent.ACTION_WEB_SEARCH -> i.getStringExtra(SearchManager.QUERY); Intent.ACTION_SEND -> i.getStringExtra(Intent.EXTRA_TEXT); else -> null } ?: return
        tell("asked") { put("text", text.take(8000)) }
        i?.action = null // So that turning the phone doesn't open it again.
    }
    override fun onNewIntent(i: Intent) { super.onNewIntent(i); take(i) }
    private fun isDefault() = packageManager.resolveActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName == packageName
    private fun asDefault() {
        val roles = getSystemService(android.app.role.RoleManager::class.java)
        if (roles.isRoleAvailable(android.app.role.RoleManager.ROLE_BROWSER)) startActivityForResult(roles.createRequestRoleIntent(android.app.role.RoleManager.ROLE_BROWSER), 2) else startActivity(Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
    }

    private fun back() { if (fullscreen.on) fullscreen.leave() else tell("back") }
    @Deprecated("Used below Android 13") @SuppressLint("GestureBackNavigation", "MissingSuperCall")
    override fun onBackPressed() = back()

    private fun dark() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    override fun onConfigurationChanged(c: Configuration) { super.onConfigurationChanged(c); tell("dark") { put("dark", dark()); put("scale", c.fontScale.toDouble()) }; open.values.forEach { it.wish() } }
    override fun onPause() { super.onPause(); tell("away"); shown?.view?.onPause(); CookieManager.getInstance().flush() }
    override fun onResume() { super.onResume(); shown?.view?.onResume(); tell("here") { put("isDefault", isDefault()) } }
    override fun onTrimMemory(level: Int) { super.onTrimMemory(level); if (level >= TRIM_MEMORY_BACKGROUND) rest(1) }
    override fun onDestroy() { open.values.toList().forEach { it.close() }; if (::face.isInitialized) face.destroy(); super.onDestroy() }

    companion object {
        const val START = "world.terratalesmedia.yggdrasil.START"
        const val KEEP = 5; const val FILE = 1; const val CONFIRM = 3; const val OLDEST = 120
        const val LIGHT = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        val WANTS = mapOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE to ("camera" to Manifest.permission.CAMERA), PermissionRequest.RESOURCE_AUDIO_CAPTURE to ("microphone" to Manifest.permission.RECORD_AUDIO))
    }
}
