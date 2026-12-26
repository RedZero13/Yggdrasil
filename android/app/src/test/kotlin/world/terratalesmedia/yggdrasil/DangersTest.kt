package world.terratalesmedia.yggdrasil

import java.io.File
import java.util.zip.GZIPInputStream
import org.junit.Assert.*
import org.junit.Test

class DangersTest {
    /** What pack() in src/shared/dangers.js makes of the same three hosts. */
    private val fromDesktop = "f2717166080dff968bfb8e792895386c7c6d80bb67efb0a1".chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    @Test fun keepsTheListTheWayTheDesktopDoes() {
        val made = Dangers.pack(listOf("evil.example", "bad.test", "xn--80ak6aa92e.com"))
        assertArrayEquals(fromDesktop, Dangers.bytes(made)); assertArrayEquals(made, Dangers.unpack(fromDesktop))
        assertEquals("bad.test", Dangers.listed(made, "www.Login.bad.test.")); assertNull(Dangers.listed(made, "notbad.test")); assertNull(Dangers.listed(made, "test")); assertNull(Dangers.listed(made, ""))
    }
    @Test fun readsTheListsLines() {
        assertEquals("a-b.example", Dangers.hostIn("||a-b.example^")); assertNull(Dangers.hostIn("||a.example^\$third-party")); assertNull(Dangers.hostIn("! ||a.example^x")); assertNull(Dangers.hostIn("||a*.example^"))
    }
    @Test fun theBundledListIsQuick() {
        val packed = Dangers.unpack(GZIPInputStream(File(System.getProperty("root"), "resources/filters/dangers.bin.gz").inputStream()).readBytes())
        assertTrue("${packed.size}", packed.size > 100_000); for (i in 1 until packed.size) assertTrue(packed[i - 1] <= packed[i])
        for (h in listOf("www.google.com", "github.com", "terratalesmedia.world", "wikipedia.org")) assertNull(Dangers.listed(packed, h))
        val from = System.nanoTime(); repeat(10_000) { Dangers.listed(packed, "a$it.static.example.com") }; assertTrue((System.nanoTime() - from) / 10_000 < 50_000)
    }
}
