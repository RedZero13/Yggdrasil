package world.terratalesmedia.yggdrasil

/**
 * Small scripts that some sites need before their own run, such as those that take the advertisements out of what a video
 * player is told to play. The rules name a script and what to give it: "set, playerResponse.adSlots, undefined".
 */
class Scriptlets(private val all: Map<String, Script>) {
    class Script(val body: String, val needs: List<String>)

    /** One script for everything a page needs, or null. Runs once in a page, however often it's asked to. */
    fun compile(rules: Collection<String>): String? {
        val parts = LinkedHashMap<String, String>()
        val calls = StringBuilder()
        for (rule in rules) {
            val said = split(rule)
            val name = said[0].let { if (it.endsWith(".js")) it else "$it.js" }
            val script = all[name] ?: continue
            val queue = ArrayDeque(script.needs)
            while (queue.isNotEmpty()) { val n = queue.removeLast(); if (n in parts) continue; val need = all[n] ?: continue; parts[n] = need.body; queue.addAll(need.needs) }
            calls.append("try{(").append(script.body).append(")(").append(said.drop(1).joinToString(",") { quote(decode(it)) }).append(")}catch{}\n")
        }
        if (calls.isEmpty()) return null
        return "(()=>{const k=Symbol.for('ygg.scripts');if(document[k])return;Object.defineProperty(document,k,{value:1});var scriptletGlobals={};\n" +
            parts.values.joinToString("\n") { "$it;" } +
            "\nif(typeof safeSelf==='function')scriptletGlobals.safeSelf=safeSelf.safe=safeSelf();\n$calls})()"
    }

    companion object {
        /** On commas, except those with a backslash before them. Others inside a value are written %2C. */
        fun split(rule: String): List<String> {
            val out = ArrayList<String>(); val now = StringBuilder(); var i = 0
            while (i < rule.length) {
                val c = rule[i++]
                if (c == '\\' && i < rule.length && rule[i] == ',') { now.append(','); i++ } else if (c == ',') { out.add(now.toString().trim()); now.clear() } else now.append(c)
            }
            out.add(now.toString().trim())
            return out.mapIndexed { n, s -> if (n > 0 && s.length > 1 && s[0] in "'\"`" && s.last() == s[0]) s.substring(1, s.length - 1) else s }
        }
        fun decode(s: String): String {
            if ('%' !in s) return s
            val out = java.io.ByteArrayOutputStream(); var i = 0
            while (i < s.length) {
                val hex = if (s[i] == '%' && i + 2 < s.length) s.substring(i + 1, minOf(i + 3, s.length)).toIntOrNull(16) else null
                if (hex != null) { out.write(hex); i += 3 } else { val n = if (Character.isHighSurrogate(s[i]) && i + 1 < s.length) 2 else 1; out.write(s.substring(i, i + n).toByteArray()); i += n }
            }
            return out.toString("UTF-8")
        }
        fun quote(s: String): String {
            val out = StringBuilder("\"")
            for (c in s) when { c == '"' || c == '\\' -> out.append('\\').append(c); c < ' ' || c == '<' || c == '\u2028' || c == '\u2029' -> out.append("\\u%04x".format(c.code)); else -> out.append(c) }
            return out.append('"').toString()
        }
    }
}
