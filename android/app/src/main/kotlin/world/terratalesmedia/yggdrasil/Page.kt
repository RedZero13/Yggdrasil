package world.terratalesmedia.yggdrasil

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.os.Message
import android.util.Base64
import android.view.View
import android.webkit.*
import androidx.webkit.*
import java.io.ByteArrayOutputStream
import org.json.JSONArray
import org.json.JSONObject

/** One open tab: Android's own Chromium page view, with our rules around it. */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor", "RestrictedApi")
class Page(private val home: MainActivity, val id: String, val isPrivate: Boolean) {
    val view = WebView(home)
    private val shields get() = home.shields
    /** The address of the page being shown or loaded, for the network threads to read. */
    @Volatile var url = ""
    @Volatile private var blocked = 0
    @Volatile private var counting = false
    private var wentHttps: String? = null
    private var insecureOk = HashSet<String>()
    /** Whether it shows an app that came with the browser. Only those can load their files or talk to the interface. */
    @Volatile var trusted = false; private set
    /** What runs in a site's pages before its own scripts. Made here, above init, which already fills it. */
    private val scripts = HashMap<String, ScriptHandler>()

    init {
        if (isPrivate) WebViewCompat.setProfile(view, PRIVATE)
        view.settings.apply {
            javaScriptEnabled = true; domStorageEnabled = true
            allowFileAccess = false; allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(true); javaScriptCanOpenWindowsAutomatically = false
            useWideViewPort = true; loadWithOverviewMode = true
            setSupportZoom(true); builtInZoomControls = true; displayZoomControls = false
            mediaPlaybackRequiresUserGesture = true
            safeBrowsingEnabled = home.wishes.optBoolean("safe", true)
            textZoom = zoom()
            userAgentString = agent(false)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) WebSettingsCompat.setAlgorithmicDarkeningAllowed(view.settings, home.wishes.optBoolean("darken", false))
        // Android tells every site which app this is. Engines that let an app say no are told to. On others only addresses opened
        // from the bar leave it out (see go), as doing so for links would also hide from sites that a link came from elsewhere.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) WebSettingsCompat.setRequestedWithHeaderOriginAllowList(view.settings, emptySet())
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) WebViewCompat.addDocumentStartJavaScript(view, "try{Object.defineProperty(Navigator.prototype,'globalPrivacyControl',{get:()=>true,configurable:true,enumerable:true})}catch{}", setOf("*"))
        cookies().setAcceptThirdPartyCookies(view, false)
        // The bundled apps ask the interface for the lists it keeps for them. No other page has this.
        WebViewCompat.addWebMessageListener(view, "yggApp", setOf("https://*.$APPS")) { _, message, origin, main, reply ->
            if (!main || !trusted) return@addWebMessageListener
            val m = JSONObject(message.data!!)
            home.ask("app", id, { put("app", origin.host!!.removeSuffix(".$APPS")); put("private", isPrivate); put("say", m.opt("say")) }) { a -> reply.postMessage(JSONObject().put("re", m.optInt("n")).put("got", a ?: JSONObject.NULL).toString()) }
        }
        PLAYERS.forEach(::arm) // Players also sit inside other sites' pages.
        view.isVerticalScrollBarEnabled = true
        view.webViewClient = Client(); view.webChromeClient = Chrome()
        view.setDownloadListener { url, agent, disposition, mime, size -> home.saver.offer(this, url, agent, disposition, mime, size) }
        view.setFindListener { at, of, done -> if (done) tell("found") { put("at", if (of == 0) 0 else at + 1); put("of", of) } }
        view.setOnLongClickListener { held() }
        view.setOnScrollChangeListener { _, _, y, _, was -> home.scrolled(this, y, was) }
    }

    private fun cookies() = if (isPrivate) ProfileStore.getInstance().getProfile(PRIVATE)!!.cookieManager else CookieManager.getInstance()
    fun cookieFor(url: String): String? = cookies().getCookie(url)
    /** Sites don't expect their text to grow by itself, and burst out of the side of the screen. Chrome leaves it alone too. Someone who has set theirs to large needs it more than the layout. */
    private fun zoom() = ((home.resources.configuration.fontScale.takeIf { it >= 1.3f } ?: 1f) * home.wishes.optInt("zoom", 100)).toInt().coerceIn(50, 300)
    /** How long the page is, in the screen's own dots. */
    @Suppress("DEPRECATION") fun length() = (view.contentHeight * view.scale).toInt()
    fun agent(desktop: Boolean): String {
        // Without the markers for an embedded view, which make Google and others refuse to sign anyone in.
        val own = WebSettings.getDefaultUserAgent(home).replace("; wv)", ")").replace(Regex(" Version/[\\d.]+"), "").replace(Regex("; [^;)]* Build/[^;)]*"), "; K")
        return if (desktop) own.replace(Regex("\\(Linux; Android[^)]*\\)"), "(X11; Linux x86_64)").replace(" Mobile ", " ") else own
    }
    fun wish() { view.settings.textZoom = zoom(); view.settings.safeBrowsingEnabled = home.wishes.optBoolean("safe", true); if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) WebSettingsCompat.setAlgorithmicDarkeningAllowed(view.settings, home.wishes.optBoolean("darken", false)) }

    fun tell(what: String, more: JSONObject.() -> Unit = {}) = home.tell(what) { put("id", id); more() }
    private fun state() = tell("page") {
        put("url", if (url.startsWith(READ)) url else view.url ?: url); put("title", view.title ?: ""); put("progress", view.progress)
        put("back", view.canGoBack()); put("forward", view.canGoForward()); put("blocked", blocked)
    }

    // ── Scripts that run before a site's own ──

    /** Has to be done before the page is asked for. */
    private fun arm(host: String) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) || host.isEmpty()) return
        val code = shields.script(host)
        if (code == null) { scripts.remove(host)?.remove(); return }
        if (host in scripts) return
        try { scripts[host] = WebViewCompat.addDocumentStartJavaScript(view, code, setOf("https://$host", "http://$host")) } catch (_: IllegalArgumentException) { /* Not a name Android takes. */ }
    }
    /** After the lists or what's switched off have changed. */
    fun rearm() { for (h in scripts.values) h.remove(); scripts.clear(); PLAYERS.forEach(::arm); arm(Sites.hostOf(url)) }

    /** Stops at a warning instead of a site known to be dangerous. */
    private fun stopped(to: String): Boolean {
        val listed = home.dangers.check(to) ?: return false
        url = to
        view.stopLoading()
        tell("failed") { put("url", to); put("why", "danger"); put("http", ""); put("listed", listed) }
        return true
    }
    fun allowDanger(at: String) { home.dangers.trust(at); go(at) }

    fun go(to: String) { if (stopped(to)) return; arm(Sites.hostOf(to)); url = to; trusted = isApp(Uri.parse(to).host); blocked = 0; view.loadUrl(to, mapOf("Sec-GPC" to "1", "DNT" to "1", "X-Requested-With" to "")); state() }
    fun save(): Bundle = Bundle().also { view.saveState(it); it.putString("ygg", url) }
    fun restore(from: Bundle) { url = from.getString("ygg", ""); view.restoreState(from) }
    fun desktop(on: Boolean) { view.settings.userAgentString = agent(on); view.settings.useWideViewPort = true; view.reload() }
    fun close() { home.fullscreen.leave(this); view.stopLoading(); (view.parent as? android.view.ViewGroup)?.removeView(view); view.destroy() }

    /** What's under a long press: a link, a picture, or both. Text keeps Android's own selection. */
    private fun held(): Boolean {
        val hit = view.hitTestResult
        val kind = hit.type
        if (kind != WebView.HitTestResult.SRC_ANCHOR_TYPE && kind != WebView.HitTestResult.IMAGE_TYPE && kind != WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) return false
        val said = Message.obtain(android.os.Handler(android.os.Looper.getMainLooper()) { m ->
            val link = m.data.getString("url"); val image = m.data.getString("src") ?: hit.extra.takeIf { kind == WebView.HitTestResult.IMAGE_TYPE }
            if (link != null || image != null) tell("held") { put("link", link ?: ""); put("image", image ?: ""); put("text", (m.data.getString("title") ?: "").trim().take(200)) }
            true
        })
        view.requestFocusNodeHref(said)
        return true
    }

    // ── Hiding what blocked ads leave behind ──

    private fun hide() {
        val at = view.url ?: return
        if (!at.startsWith("http")) return
        if (!shields.settled) view.postDelayed({ if (view.url == at) hide() }, 1000) // The app has only just started.
        view.evaluateJavascript(HIDE.replace("SELECTORS", JSONArray(shields.hiding(at)).toString())) { found ->
            val names = try { JSONArray(found) } catch (_: Exception) { return@evaluateJavascript }
            val more = shields.hiding(at, List(names.length()) { names.getString(it) })
            if (more.isNotEmpty()) view.evaluateJavascript(HIDE.replace("SELECTORS", JSONArray(more).toString()), null)
        }
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
            val to = r.url.toString()
            when { isApp(r.url.host) -> return if (r.method == "GET" && (trusted || r.isForMainFrame)) home.files.app(r) else Files.none() /* A form on a web page would get past the check on links. */; r.url.host == READER -> return if (r.isForMainFrame && r.method == "GET") home.files.article(r) else Files.none(); r.url.host == FACE -> return Files.none() }
            if (to.startsWith("http") && home.dangers.check(to) != null) { if (r.isForMainFrame) view.post { stopped(to) }; return Files.none() } // A new window's first page, or a frame.
            // Counting starts over here, ahead of anything the new page asks for. When Android says that a page has started, a quick one has already asked.
            if (r.isForMainFrame) blocked = 0
            if (r.isForMainFrame || !to.startsWith("http")) return null
            val kind = Shields.kindOf(to, r.requestHeaders, false)
            if (!shields.blocks(to, url, kind)) return null
            blocked++
            if (!counting) { counting = true; view.postDelayed({ counting = false; if (home.has(this@Page)) state() }, 600) } // Some come long after the page has loaded.
            return Shields.nothing(kind)
        }

        override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
            val to = r.url.toString()
            if (r.url.scheme != "http" && r.url.scheme != "https") {
                if (r.isForMainFrame && (r.hasGesture() || r.isRedirect)) home.outside(this@Page, to)
                return r.url.scheme !in setOf("about", "data", "blob")
            }
            if (!r.isForMainFrame) return false
            if (r.url.host == FACE || r.url.host == READER || isApp(r.url.host)) return !trusted // Nobody else's page may open ours.
            trusted = false
            if (stopped(to)) return true
            url = to
            arm(r.url.host.orEmpty().lowercase())
            val host = r.url.host.orEmpty()
            if (r.url.scheme == "http" && home.wishes.optBoolean("https", true) && !Sites.isLocal(host) && host !in insecureOk && r.url.port == -1) { wentHttps = to; go("https" + to.drop(4)); return true }
            val clean = home.clean(to)
            if (clean != null) { go(clean); return true }
            return false
        }

        override fun onPageStarted(v: WebView, at: String, icon: Bitmap?) {
            if (at != "about:blank") url = at
            home.arriving(this@Page)
            trusted = isApp(Uri.parse(at).host)
            state()
            // Reached by a redirect, or before the lists were read. Late is better than never, and it won't run twice.
            val host = Sites.hostOf(at)
            if (host !in scripts && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) shields.script(host)?.let { v.evaluateJavascript(it, null); arm(host) }
        }
        override fun onPageCommitVisible(v: WebView, at: String) { hide(); state(); tell("arrived") { put("url", at); put("title", v.title ?: "") } }
        override fun onPageFinished(v: WebView, at: String) { hide(); v.postDelayed({ if (v.url == at) hide() }, 1500); state(); cookies().flush() }
        override fun doUpdateVisitedHistory(v: WebView, at: String, reload: Boolean) { url = at; state() }

        override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
            if (!r.isForMainFrame) return
            val was = wentHttps
            wentHttps = null
            tell("failed") { put("url", r.url.toString()); put("why", why(e.errorCode)); put("http", if (was != null && "https" + was.drop(4) == r.url.toString()) was else "") }
        }
        override fun onReceivedSslError(v: WebView, h: SslErrorHandler, e: SslError) {
            h.cancel() // Never carried on past. A page that asks for that is what an attack looks like.
            if (e.url == v.url || e.url == url) tell("failed") { put("url", e.url); put("why", "certificate"); put("http", "") }
        }
        override fun onReceivedHttpAuthRequest(v: WebView, h: HttpAuthHandler, host: String, realm: String) =
            home.ask("signin", id, { put("host", host); put("realm", realm) }) { a -> if (a != null && a.has("user")) h.proceed(a.getString("user"), a.optString("pass")) else h.cancel() }
        override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean { home.lost(this@Page, d.didCrash()); return true }
    }

    fun allowHttp(at: String) { insecureOk.add(Uri.parse(at).host.orEmpty()); go(at) }

    private inner class Chrome : WebChromeClient() {
        override fun onProgressChanged(v: WebView, p: Int) = state()
        override fun onReceivedTitle(v: WebView, t: String?) = state()
        override fun onReceivedIcon(v: WebView, icon: Bitmap) {
            if (isPrivate) return
            val small = Bitmap.createScaledBitmap(icon, 48, 48, true)
            val out = ByteArrayOutputStream().also { small.compress(Bitmap.CompressFormat.PNG, 100, it) }
            tell("icon") { put("host", Uri.parse(v.url ?: "").host ?: ""); put("icon", "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)) }
        }
        override fun onCreateWindow(v: WebView, dialog: Boolean, gesture: Boolean, result: Message): Boolean {
            if (!gesture) return false
            val made = home.opened(this@Page)
            made.trusted = trusted
            (result.obj as WebView.WebViewTransport).webView = made.view
            result.sendToTarget()
            return true
        }
        override fun onCloseWindow(v: WebView) = tell("closing")
        override fun onShowCustomView(v: View, c: CustomViewCallback) = home.fullscreen.enter(this@Page, v, c)
        override fun onHideCustomView() = home.fullscreen.leave(this@Page)
        override fun onShowFileChooser(v: WebView, c: ValueCallback<Array<Uri>>, p: FileChooserParams) = home.choose(c, p)
        override fun onPermissionRequest(r: PermissionRequest) = home.permit(this@Page, r)
        override fun onGeolocationPermissionsShowPrompt(origin: String, c: GeolocationPermissions.Callback) = home.locate(this@Page, origin, c)
        override fun onConsoleMessage(m: ConsoleMessage) = true
        override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
    }

    companion object {
        private val PLAYERS = listOf("www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com")
        const val PRIVATE = "private"
        const val FACE = "ui.yggdrasil.invalid"; const val APPS = "apps.yggdrasil.invalid"; const val READER = "read.yggdrasil.invalid"
        const val READ = "https://$READER/"
        fun isApp(host: String?) = host?.endsWith(".$APPS") == true

        private fun why(code: Int) = when (code) {
            WebViewClient.ERROR_HOST_LOOKUP -> "name"; WebViewClient.ERROR_CONNECT, WebViewClient.ERROR_IO -> "connect"; WebViewClient.ERROR_TIMEOUT -> "slow"
            WebViewClient.ERROR_FAILED_SSL_HANDSHAKE -> "certificate"; WebViewClient.ERROR_REDIRECT_LOOP -> "loop"; WebViewClient.ERROR_UNSAFE_RESOURCE -> "unsafe"; else -> "other"
        }

        /** Adds rules without touching the page's own elements, and says which classes and ids it has. */
        private const val HIDE = """(() => {
            const s = new CSSStyleSheet(); let n = 0;
            for (const x of SELECTORS) { try { s.insertRule(x + '{display:none!important}', n); n++; } catch {} }
            if (n) document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
            const seen = globalThis[Symbol.for('ygg')] ??= new Set(); const out = [];
            for (const e of document.querySelectorAll('[class],[id]')) {
              if (e.id && typeof e.id === 'string' && !seen.has('#' + e.id)) { seen.add('#' + e.id); out.push('#' + e.id); }
              for (const c of e.classList) if (!seen.has('.' + c)) { seen.add('.' + c); out.push('.' + c); }
              if (out.length > 6000) break;
            }
            return out; })()"""
    }
}
