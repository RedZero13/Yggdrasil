package world.terratalesmedia.yggdrasil

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetsTest {
    @Test fun showsTheLastMomentThatHasBegun() {
        val all = JSONArray("""[{"from":10,"big":"a"},{"from":20,"big":"b"},{"from":30,"big":"c"}]""")
        assertEquals("b", Widgets.moment(all, 25).getString("big"))
        assertEquals("a", Widgets.moment(all, 5).getString("big"))
        assertEquals("c", Widgets.moment(all, 99).getString("big"))
        assertEquals(0, Widgets.moment(JSONArray(), 5).length())
    }
    @Test fun planetsNeverCoverEachOther() {
        for (all in listOf(listOf(0f, 1f, 2f, 359f, 358f, 180f), List(9) { 42f + it / 100f }, listOf(355f, 4f), listOf(10f), emptyList())) {
            val out = Widgets.apart(all).map { ((it % 360) + 360) % 360 }.sorted()
            for (i in out.indices) if (out.size > 1) assertTrue("$out", (((out[(i + 1) % out.size] - out[i]) + 360) % 360) > 19.5f)
        }
    }
}
