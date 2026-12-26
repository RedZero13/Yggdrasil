package world.terratalesmedia.yggdrasil

import java.io.File
import java.util.zip.GZIPInputStream
import org.junit.Assert.*
import org.junit.Test

class BlockerTest {
    private val filters = File(System.getProperty("root"), "resources/filters")
    private fun lines(name: String) = GZIPInputStream(File(filters, "$name.txt.gz").inputStream()).bufferedReader().readLines().asSequence()
    private val sites = Sites(lines("suffixes"))
    private fun of(vararg rules: String) = Blocker(sites).apply { read(rules.asSequence()); prepare(); prepareHiding() }
    private val page = "https://news.example.com/a"
    private val kinds = mapOf("script" to Blocker.Kind.SCRIPT, "image" to Blocker.Kind.IMAGE, "stylesheet" to Blocker.Kind.STYLE, "sub_frame" to Blocker.Kind.FRAME, "xhr" to Blocker.Kind.FETCH, "media" to Blocker.Kind.MEDIA, "font" to Blocker.Kind.FONT, "ping" to Blocker.Kind.PING)

    @Test fun knowsWhichAddressesBelongTogether() {
        for ((host, site) in listOf("a.b.example.co.uk" to "example.co.uk", "example.com" to "example.com", "www.city.kawasaki.jp" to "city.kawasaki.jp", "a.b.c.kawasaki.jp" to "b.c.kawasaki.jp", "me.github.io" to "me.github.io", "localhost" to "localhost", "10.0.2.2" to "10.0.2.2", "com" to "com")) assertEquals(site, sites.siteOf(host))
        assertEquals("a.example", Sites.hostOf("https://u:p@A.example:8/x|y?z={1}"))
        assertTrue(Sites.isLocal("192.168.1.4") && Sites.isLocal("nas") && Sites.isLocal("nas.local") && !Sites.isLocal("example.com"))
    }

    @Test fun readsEveryKindOfRule() {
        val b = of("||ads.test^", "||t.test^\$third-party", "/banner/*/img^", "|https://start.test/x", ".swf|", "||part.test^\$script,domain=example.com|~news.example.com", "@@||ads.test/ok.js", "||x.test^\$important", "@@||x.test^", "||taken.test^", "||taken.test^\$badfilter", "/^https:\\/\\/[a-z]{8}\\.regex\\.test/")
        val hit = { url: String -> b.blocks(url, page, Blocker.Kind.SCRIPT) }
        assertTrue(hit("https://cdn.ads.test/a.js")); assertFalse(hit("https://ads.test/ok.js")); assertFalse(hit("https://notads.test/a.js"))
        assertTrue(hit("https://t.test/a")); assertFalse(b.blocks("https://t.test/a", "https://www.t.test/", Blocker.Kind.SCRIPT))
        assertTrue(hit("https://e.com/banner/foo/img?1")); assertTrue(hit("https://e.com/banner/foo/img")); assertFalse(hit("https://e.com/banner/foo/image"))
        assertTrue(hit("https://start.test/xy")); assertFalse(hit("https://e.com/?u=https://start.test/x"))
        assertTrue(hit("https://e.com/a.swf")); assertFalse(hit("https://e.com/a.swf?x"))
        assertFalse("not on that part of the site", hit("https://part.test/a.js")); assertTrue(b.blocks("https://part.test/a.js", "https://example.com/", Blocker.Kind.SCRIPT)); assertFalse(b.blocks("https://part.test/a.png", "https://example.com/", Blocker.Kind.IMAGE))
        assertTrue(hit("https://x.test/a.js")); assertFalse(hit("https://taken.test/a.js")); assertTrue(hit("https://abcdefgh.regex.test/")); assertFalse(hit("https://abc.regex.test/"))
    }

    @Test fun hidesWhatIsLeftBehind() {
        val b = of("##.ad-box", "##.ad-box > p", "###top-ad", "example.com##.promo", "~example.com##.elsewhere", "news.example.com#@#.promo", "example.*##.any", "example.com##+js(x)", "example.com##.a:has-text(x)", "##div[data-ad]", "other.test#@#.ad-box", "@@||quiet.test^\$generichide")
        assertEquals(setOf(".any", "div[data-ad]", ".elsewhere") - ".elsewhere", b.hiding(page).toSet())
        assertTrue(".promo" in b.hiding("https://example.com/")); assertTrue(".elsewhere" in b.hiding("https://z.test/"))
        assertEquals(listOf(".ad-box", ".ad-box > p"), b.hiding(page, listOf(".ad-box", ".x"))); assertTrue(b.hiding("https://other.test/", listOf(".ad-box")) == listOf(".ad-box > p"))
        assertTrue(b.hiding("https://quiet.test/", listOf(".ad-box")).isEmpty())
    }

    @Test fun scriptsForSites() {
        val b = of("example.com,~shop.example.com##+js(set, a.b, true)", "news.example.com##+js(aeld, click, a%2Cb)", "example.*##+js(x)", "other.test#@#+js(x)", "quiet.example.com#@#+js()", "a.test>>##+js(y)")
        assertEquals(listOf("aeld, click, a%2Cb", "set, a.b, true", "x"), b.scripts("news.example.com")); assertEquals(listOf("x"), b.scripts("shop.example.com")); assertEquals(emptyList<String>(), b.scripts("quiet.example.com"))
        assertEquals(listOf("aeld", "click", "a%2Cb", "", "c,d", "q"), Scriptlets.split("aeld, click, a%2Cb, , c\\,d, 'q'"))
        assertEquals("a,b é 100%", Scriptlets.decode("a%2Cb %C3%A9 100%")); assertEquals("\"a\\\"\\\\\\u003c\"", Scriptlets.quote("a\"\\<"))
    }

    /** Leaves what YouTube gets in build/youtube.js, to try in a browser. */
    @Test fun youTubesScripts() {
        val b = Blocker(sites); for (g in listOf("ads", "trackers", "annoyances")) b.read(lines(g)); b.prepare(); b.prepareHiding()
        val list = org.json.JSONObject(GZIPInputStream(File(filters, "resources.json.gz").inputStream()).bufferedReader().readText()).getJSONArray("scriptlets")
        val all = HashMap<String, Scriptlets.Script>()
        for (i in 0 until list.length()) { val s = list.getJSONObject(i); val x = Scriptlets.Script(s.getString("body"), s.getJSONArray("dependencies").let { n -> List(n.length()) { n.getString(it) } }); all[s.getString("name")] = x; s.getJSONArray("aliases").let { n -> for (j in 0 until n.length()) all[n.getString(j)] = x } }
        val rules = b.scripts("m.youtube.com"); assertTrue("${rules.size}", rules.size > 8)
        assertTrue(rules.filter { r -> Scriptlets.split(r)[0].let { (if (it.endsWith(".js")) it else "$it.js") !in all } }.toString(), rules.all { r -> Scriptlets.split(r)[0].let { (if (it.endsWith(".js")) it else "$it.js") in all } })
        File(System.getProperty("root"), "android/app/build/youtube.js").writeText(Scriptlets(all).compile(rules)!!)
    }

    /** Written by scripts/phone-corpus.mjs. */
    @Test fun agreesWithTheDesktop() {
        val corpus = File(System.getProperty("root"), "android/app/build/corpus.tsv")
        org.junit.Assume.assumeTrue("run scripts/phone-corpus.mjs first", corpus.exists())
        val all = listOf("ads", "trackers", "annoyances")
        val start = System.nanoTime()
        val b = Blocker(sites)
        for (g in all) b.read(lines(g))
        b.prepare(); println("blocking after ${(System.nanoTime() - start) / 1_000_000} ms"); b.prepareHiding()
        println("read ${b.count} rules in ${(System.nanoTime() - start) / 1_000_000} ms")
        val rows = corpus.readLines().map { it.split('\t') }
        val from = System.nanoTime()
        val wrong = rows.filter { (want, type, page, url) -> b.blocks(url, page, kinds.getValue(type)) != (want == "1") }
        println("${(System.nanoTime() - from) / rows.size / 1000} µs each; ${wrong.size} of ${rows.size} differ")
        wrong.take(40).forEach { println(it.joinToString("  ")) }
        assertTrue("${wrong.size} of ${rows.size} differ", wrong.size < rows.size / 100)
    }
}
