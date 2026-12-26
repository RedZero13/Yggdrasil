package world.terratalesmedia.yggdrasil

import java.net.URI

/** Which addresses belong to the same site, from the Public Suffix List. */
class Sites(list: Sequence<String>) {
    private val suffixes = HashSet<String>(16_384)

    init {
        for (line in list) if (line.isNotBlank() && !line.startsWith("//")) suffixes.add(line.trim())
    }

    /** example.co.uk for www.example.co.uk. An IP address or a name without dots is its own site. */
    fun siteOf(host: String): String {
        if (isAddress(host)) return host
        var name = host
        var below = host
        while (true) {
            // The longest suffix is met first. "!name" is an exception to a "*.parent" rule.
            if ("!$name" in suffixes) return name
            val dot = name.indexOf('.')
            if (name in suffixes || (dot > 0 && "*.${name.substring(dot + 1)}" in suffixes)) return below
            if (dot < 0) return below
            below = name
            name = name.substring(dot + 1)
        }
    }

    companion object {
        fun isAddress(host: String) = host.startsWith("[") || (host.isNotEmpty() && host.all { it.isDigit() || it == '.' })
        fun hostOf(url: String): String = try { URI(url).host?.lowercase() } catch (_: Exception) { null } ?: roughHost(url)
        /** Real addresses hold characters that java.net.URI refuses. */
        private fun roughHost(url: String): String {
            val start = url.indexOf("://").let { if (it < 0) return "" else it + 3 }
            val end = url.indexOfAny(charArrayOf('/', '?', '#', '\\'), start).let { if (it < 0) url.length else it }
            val host = url.substring(start, end).substringAfterLast('@').lowercase()
            return if (host.startsWith("[")) host.substringBefore(']') + "]" else host.substringBefore(':')
        }
        /** Addresses on this device or this network, where https usually can't exist. */
        fun isLocal(host: String) = !host.contains('.') || isAddress(host) || LOCAL.containsMatchIn(host)
        private val LOCAL = Regex("\\.(localhost|local|test|internal|lan|home\\.arpa|onion|example|invalid)$")
    }
}
