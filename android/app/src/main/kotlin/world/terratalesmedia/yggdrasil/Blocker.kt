package world.terratalesmedia.yggdrasil

/**
 * Decides what to block, from the same EasyList and uBlock lists as on computers. Knows nothing about Android, so it's
 * tested on its own against the desktop engine's answers.
 */
class Blocker(private val sites: Sites) {
    /** What a request is for, as a set of bits. One that can't be told apart has several. */
    object Kind {
        const val SCRIPT = 1; const val IMAGE = 2; const val STYLE = 4; const val FRAME = 8; const val FETCH = 16
        const val MEDIA = 32; const val FONT = 64; const val OTHER = 128; const val SOCKET = 256; const val PING = 512; const val PAGE = 1024
        const val POPUP = 2048
        const val ANY = SCRIPT or IMAGE or STYLE or FRAME or FETCH or MEDIA or FONT or OTHER or SOCKET or PING
    }

    private class Rule(
        val text: String, val fromHost: Boolean, val fromStart: Boolean, val toEnd: Boolean, val kinds: Int,
        val third: Boolean?, val only: Array<String>?, val except: Array<String>?, val allowTo: Array<String>?, val regex: Lazy<Regex?>?, val exact: Boolean,
    )

    /** Rules filed under a hash of a word they contain, so only a few are tried for each address. */
    private class Shelf {
        private val byWord = HashMap<Int, Any>(8192)
        private val rest = ArrayList<Rule>()
        fun add(rule: Rule, word: Int) {
            if (word == 0) { rest.add(rule); return }
            when (val old = byWord[word]) {
                null -> byWord[word] = rule
                is Rule -> byWord[word] = arrayListOf(old, rule)
                else -> @Suppress("UNCHECKED_CAST") (old as ArrayList<Rule>).add(rule)
            }
        }
        fun holds(word: Int) = when (val x = byWord[word]) { null -> 0; is Rule -> 1; else -> (x as ArrayList<*>).size }
        inline fun any(words: IntArray, count: Int, test: (Rule) -> Boolean): Boolean {
            for (i in 0 until count) when (val x = byWord[words[i]]) {
                null -> {}
                is Rule -> if (test(x)) return true
                else -> @Suppress("UNCHECKED_CAST") for (r in x as ArrayList<Rule>) if (test(r)) return true
            }
            for (r in rest) if (test(r)) return true
            return false
        }
    }

    // Most rules only name a host, and those need no more than a set.
    private val hosts = HashSet<String>(65_536)
    private val hostsThird = HashSet<String>(16_384)
    private val block = Shelf(); private val allow = Shelf(); private val always = Shelf()

    // Hiding: selectors for everywhere by the class or id they start with, and those for certain sites.
    private val byName = HashMap<String, Any>(16_384)
    private val everywhere = ArrayList<String>()
    private val forSite = HashMap<String, ArrayList<String>>(16_384)
    private val notFor = HashMap<String, HashSet<String>>()
    private val never = HashSet<String>()
    private val plain = HashSet<String>(); private val bare = HashSet<String>() // Sites with no general hiding, or none at all.
    private val open = HashSet<String>() // Sites whose pages are let be entirely.
    var count = 0; private set

    // Phones are slow at this, so it goes in steps: lines are sorted first, then blocking is made ready, then hiding.
    private var toBlock = ArrayList<String>(65_536); private var toHide = ArrayList<String>(65_536)
    private val broken = HashSet<String>()
    @Volatile private var hides = false

    /** Takes in a list. Nothing is done with it until [prepare]. */
    fun read(lines: Sequence<String>) {
        // Lines only meant for other blockers are fenced off with !#if.
        var skip = 0
        for (raw in lines) {
            val line = raw.trim()
            if (line.isEmpty()) continue
            if (line[0] == '!') {
                if (line.startsWith("!#if")) { if (skip > 0 || !holds(line.substring(4).trim())) skip++ else depth.addLast(true) }
                else if (line.startsWith("!#else")) { if (skip == 1) { skip = 0; depth.addLast(true) } else if (skip == 0 && depth.isNotEmpty()) { depth.removeLast(); skip = 1 } }
                else if (line.startsWith("!#endif")) { if (skip > 0) skip-- else if (depth.isNotEmpty()) depth.removeLast() }
                continue
            }
            if (skip > 0 || line[0] == '[' || (line[0] == '#' && line.getOrNull(1).let { it == null || it == ' ' })) continue
            if (isHiding(line)) toHide.add(line)
            // One list can take back a rule of another, written the same way.
            else if ("badfilter" in line) broken.add(line.replace(",badfilter", "").replace("badfilter,", "").removeSuffix("\$badfilter"))
            else toBlock.add(line)
        }
        depth.clear()
    }

    /** Makes the blocker ready to answer. It hides nothing until [prepareHiding] is done too. */
    fun prepare() {
        for (line in toBlock) if (broken.isEmpty() || line !in broken) network(line)
        toBlock = ArrayList(0)
    }
    fun prepareHiding() {
        for (line in toHide) readHiding(line)
        toHide = ArrayList(0)
        hides = true
    }
    private val depth = ArrayDeque<Boolean>()
    private fun holds(cond: String): Boolean = cond.split("||").any { part -> part.split("&&").all { val t = it.trim(' ', '(', ')'); if (t.startsWith("!")) t.drop(1) !in TRUE else t in TRUE } }

    private fun isHiding(line: String): Boolean {
        var at = line.indexOf('#')
        while (at >= 0) {
            val rest = line.length - at
            if (rest > 2 && line[at + 1] == '#') return true
            if (rest > 3 && (line[at + 1] == '@' || line[at + 1] == '?' || line[at + 1] == '$' || line[at + 1] == '%') && line[at + 2] == '#') return true
            if (rest > 4 && line[at + 1] == '@' && line[at + 3] == '#') return true
            at = line.indexOf('#', at + 1)
        }
        return false
    }
    private fun readHiding(line: String) {
        var at = line.indexOf('#')
        while (at >= 0) {
            val rest = line.length - at
            if (rest > 2 && line[at + 1] == '#') { hide(line.substring(0, at), line.substring(at + 2), false); return }
            if (rest > 3 && line[at + 1] == '@' && line[at + 2] == '#') { hide(line.substring(0, at), line.substring(at + 3), true); return }
            if (rest > 3 && line[at + 1] != '#' && line[at + 2] == '#') return // Needs scripts of its own.
            at = line.indexOf('#', at + 1)
        }
    }

    private fun hide(where: String, selector: String, undo: Boolean) {
        if (selector.startsWith("+js(") && selector.endsWith(")")) { script(where, selector.substring(4, selector.length - 1), undo); return }
        if (selector.isEmpty() || selector[0] == '+' && selector.startsWith("+js") || selector[0] == '^' || beyondCss(selector) || '{' in selector || '}' in selector) return
        count++
        if (where.isEmpty()) {
            if (undo) { never.add(selector); return }
            val name = nameOf(selector)
            // Something like .ad .box is only looked up when the page has an .ad.
            if (name == null || ',' in selector) everywhere.add(selector) else when (val old = byName[name]) {
                null -> byName[name] = selector
                is String -> byName[name] = arrayListOf(old, selector)
                else -> @Suppress("UNCHECKED_CAST") (old as ArrayList<String>).add(selector)
            }
            return
        }
        var from = 0
        var only = true // Every site named is one to leave out.
        while (from <= where.length) {
            val to = where.indexOf(',', from).let { if (it < 0) where.length else it }
            val not = from < to && where[from] == '~'
            if (!not) only = false
            val site = where.substring(if (not) from + 1 else from, to).trim()
            from = to + 1
            if (site.isEmpty() || site[0] == '/') continue
            if (undo != not) notFor.getOrPut(site) { HashSet() }.add(selector) else forSite.getOrPut(site) { ArrayList(1) }.add(selector)
        }
        if (!undo && only) everywhere.add(selector)
    }

    private val scriptsFor = HashMap<String, ArrayList<String>>(4096); private val scriptsNot = HashMap<String, HashSet<String>>()
    private fun script(where: String, what: String, undo: Boolean) {
        for (part in where.split(',')) {
            val site = part.trim()
            if (site.isEmpty() || site[0] == '/' || site.endsWith(">>")) continue
            val not = site[0] == '~'
            if (undo != not) scriptsNot.getOrPut(site.removePrefix("~")) { HashSet() }.add(what) else scriptsFor.getOrPut(site.removePrefix("~")) { ArrayList(1) }.add(what)
        }
    }
    /** The scripts a site's pages need, as the rules write them. */
    fun scripts(host: String): List<String> {
        if (!hides || host.isEmpty() || under(host, open)) return emptyList()
        val out = LinkedHashSet<String>(); val not = HashSet<String>()
        names(host) { scriptsFor[it]?.let(out::addAll); scriptsNot[it]?.let(not::addAll) }
        return if ("" in not) emptyList() else out.filter { it !in not }
    }

    private fun network(line: String) {
        // Half of the rules only name a host.
        if (line.length > 4 && line[0] == '|' && line[1] == '|') {
            val end = line.indexOf('^')
            if (end > 0 && isHost(line, 2, end)) {
                if (end == line.length - 1) { count++; hosts.add(line.substring(2, end)); return }
                if (line.length - end == 13 && line.endsWith("\$third-party") || line.length - end == 4 && line.endsWith("\$3p")) { count++; hostsThird.add(line.substring(2, end)); return }
            }
        }
        val allowed = line.startsWith("@@")
        var text = if (allowed) line.substring(2) else line
        var kinds = 0; var not = 0
        var third: Boolean? = null
        var only: Array<String>? = null; var except: Array<String>? = null; var allowTo: Array<String>? = null
        var important = false; var exact = false
        val cut = optionsAt(text)
        if (cut >= 0) {
            val options = splitOptions(text.substring(cut + 1))
            text = text.substring(0, cut)
            for (option in options) {
                val o = option.trim()
                val value = o.substringAfter('=', "")
                when (val name = o.substringBefore('=')) {
                    "third-party", "3p" -> third = true
                    "~third-party", "~3p", "first-party", "1p" -> third = false
                    "~first-party", "~1p" -> third = true
                    "important" -> important = true
                    "match-case" -> exact = true
                    "domain", "from" -> {
                        val all = value.split('|').filter { it.isNotEmpty() }
                        if (all.any { it.startsWith("/") }) return
                        only = all.filter { !it.startsWith("~") }.toTypedArray().ifEmpty { null }
                        except = all.filter { it.startsWith("~") }.map { it.drop(1) }.toTypedArray().ifEmpty { null }
                    }
                    "denyallow" -> allowTo = value.split('|').toTypedArray()
                    "redirect", "redirect-rule", "rewrite", "empty", "mp4" -> if (name == "redirect-rule") return
                    "generichide", "ghide", "elemhide", "ehide", "specifichide", "shide" -> {
                        if (allowed && text.startsWith("||")) (if (name[0] == 'g') plain else if (name[0] == 'e') bare else return).add(text.drop(2).trimEnd('^', '|', '/'))
                        return
                    }
                    "all" -> kinds = kinds or Kind.ANY or Kind.PAGE or Kind.POPUP
                    "_" -> {}
                    else -> {
                        val negative = name.startsWith("~")
                        val kind = KINDS[name.removePrefix("~")] ?: return // Something newer, or that only an extension can do.
                        if (negative) not = not or kind else kinds = kinds or kind
                    }
                }
            }
        }
        if (kinds == 0) kinds = Kind.ANY and not.inv()
        if (allowed && kinds == Kind.PAGE && text.startsWith("||")) { open.add(text.drop(2).trimEnd('^', '|', '/')); return }
        count++
        if (text.length > 2 && text[0] == '/' && text.endsWith("/")) {
            val source = text.substring(1, text.length - 1)
            file(Rule("", false, false, false, kinds, third, only, except, allowTo, lazy { runCatching { Regex(source, if (exact) emptySet() else setOf(RegexOption.IGNORE_CASE)) }.getOrNull() }, exact), allowed, important)
            return
        }
        val fromHost = text.startsWith("||")
        val fromStart = !fromHost && text.startsWith("|")
        text = text.removePrefix("||").removePrefix(if (fromStart) "|" else "")
        val toEnd = text.endsWith("|")
        text = text.removeSuffix("|").trim('*').let { if (exact || it.none { c -> c in 'A'..'Z' || c > '\u007f' }) it else it.lowercase() }
        if (text.isEmpty() && only == null && !allowed) return
        if (fromHost && !allowed && !important && !toEnd && only == null && except == null && allowTo == null && kinds and Kind.ANY == Kind.ANY && third != false && text.endsWith("^") && isHost(text, 0, text.length - 1)) {
            (if (third == true) hostsThird else hosts).add(text.dropLast(1))
            if (kinds == Kind.ANY) return
        }
        file(Rule(text, fromHost, fromStart, toEnd, kinds, third, only, except, allowTo, null, exact), allowed, important)
    }

    private fun file(rule: Rule, allowed: Boolean, important: Boolean) {
        val shelf = if (allowed) allow else if (important) always else block
        var best = 0; var few = Int.MAX_VALUE
        val t = rule.text
        var i = 0
        while (i < t.length) {
            if (!wordy(t[i])) { i++; continue }
            var j = i; var h = 7
            while (j < t.length && wordy(t[j])) { h = h * 31 + t[j].lowercaseChar().code; j++ }
            // Only a whole word is sure to be a whole word in the address too.
            val whole = (if (i == 0) rule.fromHost || rule.fromStart else t[i - 1] != '*') && (if (j == t.length) rule.toEnd else t[j] != '*')
            if (whole && j - i > 1) {
                val n = if (h in COMMON) 1_000_000 else shelf.holds(h)
                if (n < few) { few = n; best = h }
            }
            i = j
        }
        shelf.add(rule, if (best == 0) 0 else best)
    }

    /** @param page the address of the page that asked */
    fun blocks(url: String, page: String, kind: Int): Boolean {
        val host = Sites.hostOf(url)
        if (host.isEmpty()) return false
        val from = Sites.hostOf(page)
        if (from.isNotEmpty() && under(from, open)) return false
        val third = sites.siteOf(host) != sites.siteOf(from.ifEmpty { host })
        val low = url.lowercase()
        val words = IntArray(256); val n = wordsOf(low, words)
        val hit = { r: Rule -> r.kinds and kind != 0 && (r.third == null || r.third == third) && fits(r, low, url, host, from) }
        if (always.any(words, n, hit)) return true
        val named = kind and Kind.ANY != 0 && (under(host, hosts) || (third && under(host, hostsThird)))
        return (named || block.any(words, n, hit)) && !allow.any(words, n, hit)
    }

    private fun fits(r: Rule, low: String, url: String, host: String, from: String): Boolean {
        if (r.only != null && r.only.none { on(from, it) }) return false
        if (r.except != null && r.except.any { on(from, it) }) return false
        if (r.allowTo != null && r.allowTo.any { on(host, it) }) return false
        if (r.regex != null) return r.regex.value?.containsMatchIn(url) ?: false
        val s = if (r.exact) url else low
        if (r.fromStart) return match(r.text, 0, s, 0, r.toEnd)
        if (!r.fromHost) return if (r.text.isEmpty()) true else seek(r.text, 0, s, 0, r.toEnd)
        val start = s.indexOf("://") + 3
        val end = start + host.length
        var i = start
        while (i in start..end) {
            if (match(r.text, 0, s, i, r.toEnd)) return true
            val dot = s.indexOf('.', i)
            if (dot < 0 || dot >= end) return false
            i = dot + 1
        }
        return false
    }

    private fun seek(p: String, pi: Int, s: String, si: Int, toEnd: Boolean): Boolean {
        val first = p[pi]
        for (i in si..s.length) {
            if (first != '^' && first != '*' && (i == s.length || s[i] != first)) continue
            if (match(p, pi, s, i, toEnd)) return true
        }
        return false
    }
    private fun match(p: String, pi: Int, s: String, si: Int, toEnd: Boolean): Boolean {
        var a = pi; var b = si
        while (a < p.length) {
            when (val c = p[a]) {
                '*' -> return if (a + 1 == p.length) true else seek(p, a + 1, s, b, toEnd)
                '^' -> { if (b == s.length) return a + 1 == p.length; if (!edge(s[b])) return false }
                else -> if (b >= s.length || s[b] != c) return false
            }
            a++; b++
        }
        return !toEnd || b >= s.length
    }

    /** Selectors that always apply to a page, before knowing what's in it. */
    fun hiding(page: String): List<String> {
        val host = Sites.hostOf(page)
        if (!hides || host.isEmpty() || under(host, bare) || under(host, open)) return emptyList()
        val not = undone(host)
        val out = ArrayList<String>()
        names(host) { forSite[it]?.let(out::addAll) }
        if (!under(host, plain)) out.addAll(everywhere)
        return out.filter { it !in not && it !in never }
    }
    /** Selectors for the classes and ids, written .name and #name, that a page turned out to have. */
    fun hiding(page: String, found: Collection<String>): List<String> {
        val host = Sites.hostOf(page)
        if (!hides || under(host, bare) || under(host, plain) || under(host, open)) return emptyList()
        val not = undone(host)
        val out = ArrayList<String>()
        for (n in found) when (val x = byName[n]) { null -> {}; is String -> out.add(x); else -> for (s in x as ArrayList<*>) out.add(s as String) }
        return out.filter { it !in not && it !in never }
    }
    private fun undone(host: String): Set<String> { val s = HashSet<String>(); names(host) { notFor[it]?.let(s::addAll) }; return s }

    /** A host, everything above it, and each of those with any ending: www.google.com, google.com, google.* */
    private inline fun names(host: String, use: (String) -> Unit) {
        val site = sites.siteOf(host)
        val stem = site.substringBefore('.')
        var h = host
        while (true) {
            use(h)
            if (h.endsWith(site)) use(h.dropLast(site.length) + stem + ".*")
            val dot = h.indexOf('.')
            if (dot < 0) return
            h = h.substring(dot + 1)
        }
    }
    private fun on(host: String, domain: String): Boolean {
        if (domain.endsWith(".*")) {
            val stem = domain.dropLast(1)
            val site = sites.siteOf(host)
            val stemmed = host.dropLast(site.length) + site.substringBefore('.') + "."
            return stemmed == stem || stemmed.endsWith(".$stem")
        }
        return host == domain || (host.length > domain.length && host.endsWith(domain) && host[host.length - domain.length - 1] == '.')
    }

    companion object {
        private val TRUE = setOf("true", "env_chromium", "env_mobile", "cap_user_stylesheet", "ext_ublock")
        // Written out by hand, because Android's regular expressions are slow to start and these run on every rule.
        private val BEYOND = arrayOf("has-text", "matches-", "upward", "remove", "style", "xpath", "min-text", "others", "watch-attr", "contains", "-abp", "if", "nth-ancestor", "spath", "shadow")
        private fun beyondCss(s: String): Boolean {
            var at = s.indexOf(':')
            while (at >= 0) { for (b in BEYOND) if (s.startsWith(b, at + 1)) return true; at = s.indexOf(':', at + 1) }
            return false
        }
        /** The .class or #id a selector starts with. */
        private fun nameOf(s: String): String? {
            if (s.length < 2 || s[0] != '.' && s[0] != '#' || !(s[1] in 'a'..'z' || s[1] in 'A'..'Z' || s[1] == '_' || s[1] == '-')) return null
            var i = 2
            while (i < s.length && (s[i] in 'a'..'z' || s[i] in 'A'..'Z' || s[i] in '0'..'9' || s[i] == '_' || s[i] == '-')) i++
            return s.substring(0, i)
        }
        /** Lower-case names with dots between them, and at least one dot. */
        private fun isHost(s: String, from: Int, to: Int): Boolean {
            var dots = 0
            for (i in from until to) { val c = s[i]; if (c == '.') { if (i == from || s[i - 1] == '.') return false; dots++ } else if (!(c in 'a'..'z' || c in '0'..'9' || c == '-' || c == '_')) return false }
            return dots > 0 && s[to - 1] != '.'
        }
        private val COMMON = listOf("http", "https", "com", "www", "net", "org", "js", "php", "html", "gif", "png", "jpg").mapTo(HashSet()) { w -> w.fold(7) { h, c -> h * 31 + c.code } }
        private val KINDS = mapOf(
            "script" to Kind.SCRIPT, "image" to Kind.IMAGE, "stylesheet" to Kind.STYLE, "css" to Kind.STYLE, "subdocument" to Kind.FRAME, "frame" to Kind.FRAME,
            "xmlhttprequest" to Kind.FETCH, "xhr" to Kind.FETCH, "media" to Kind.MEDIA, "font" to Kind.FONT, "other" to Kind.OTHER, "object" to Kind.OTHER, "object-subrequest" to Kind.OTHER,
            "websocket" to Kind.SOCKET, "ping" to Kind.PING, "beacon" to Kind.PING, "document" to Kind.PAGE, "doc" to Kind.PAGE, "popup" to Kind.POPUP, "popunder" to Kind.POPUP,
        )
        private fun wordy(c: Char) = c in 'a'..'z' || c in '0'..'9' || c in 'A'..'Z' || c == '%'
        private fun edge(c: Char) = !(c in 'a'..'z' || c in '0'..'9' || c in 'A'..'Z' || c == '_' || c == '-' || c == '.' || c == '%')
        private fun wordsOf(s: String, out: IntArray): Int {
            var n = 0; var i = 0
            while (i < s.length && n < out.size) {
                if (!wordy(s[i])) { i++; continue }
                val from = i; var h = 7
                while (i < s.length && wordy(s[i])) { h = h * 31 + s[i].code; i++ }
                if (i - from > 1) out[n++] = h
            }
            return n
        }
        private fun under(host: String, set: Set<String>): Boolean {
            if (set.isEmpty()) return false
            var h = host
            while (true) { if (h in set) return true; val dot = h.indexOf('.'); if (dot < 0) return false; h = h.substring(dot + 1) }
        }
        /** Where the options start: the last $ that isn't part of a regular expression. */
        private fun optionsAt(s: String): Int {
            val at = s.lastIndexOf('$')
            if (at < 0 || at == s.length - 1) return -1
            if (s[0] == '/' && s.endsWith("/") && s.length > 1) return -1
            val next = s[at + 1]
            return if (next.isLetter() || next == '~' || next == '_' || next.isDigit()) at else -1
        }
        private val OPTION = Regex(",(?=~?[a-z0-9_-]+(=|,|$))")
        private fun splitOptions(s: String) = if ('/' !in s) s.split(',') else s.split(OPTION)
    }
}
