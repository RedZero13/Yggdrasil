package world.terratalesmedia.yggdrasil

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.ArrayAdapter
import android.widget.ListView
import android.widget.RemoteViews
import android.widget.TextView
import kotlin.math.cos
import kotlin.math.sin
import org.json.JSONArray
import org.json.JSONObject

/** The widgets for the phone's home screen. They only show what the interface last wrote down in "glances": see src/phone/glance.js. */
object Widgets {
    private fun glances(c: Context) = runCatching { JSONObject(Keep(c).one("glances")) }.getOrNull() ?: JSONObject()
    private fun chosen(c: Context) = c.getSharedPreferences("widgets", Context.MODE_PRIVATE)
    fun choose(c: Context, id: Int, item: String) { chosen(c).edit().putString("$id", item).apply(); refresh(c) }
    fun forget(c: Context, ids: IntArray) = chosen(c).edit().apply { ids.forEach { remove("$it") } }.apply()
    /** Everything there is to choose from: its id, name and what it's for. */
    fun items(c: Context): List<Triple<String, String, String>> {
        val all = glances(c).optJSONObject("items") ?: return emptyList()
        return all.keys().asSequence().map { all.getJSONObject(it).run { Triple(it, optString("name"), optString("about")) } }.toList()
    }
    fun refresh(c: Context) {
        val m = AppWidgetManager.getInstance(c) ?: return
        for (kind in listOf(SearchWidget::class.java, BoardWidget::class.java)) for (id in m.getAppWidgetIds(ComponentName(c, kind))) draw(c, m, id, kind == SearchWidget::class.java)
    }
    fun canPin(c: Context) = AppWidgetManager.getInstance(c)?.isRequestPinAppWidgetSupported == true
    /** Asks the home screen to take one. It shows a question of its own. */
    fun pin(c: Context, item: String): Boolean {
        val m = AppWidgetManager.getInstance(c)
        if (item == "search") return m.requestPinAppWidget(ComponentName(c, SearchWidget::class.java), null, null)
        val then = Intent(c, BoardWidget::class.java).setAction(CHOSE).setData(Uri.parse("item:$item")) // The home screen adds the new widget's number, so this one may change.
        return m.requestPinAppWidget(ComponentName(c, BoardWidget::class.java), null, PendingIntent.getBroadcast(c, 0, then, (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0) or PendingIntent.FLAG_UPDATE_CURRENT))
    }

    private fun tap(c: Context, i: Intent, n: Int) = PendingIntent.getActivity(c, n, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    private fun start(c: Context, what: String) = Intent(c, MainActivity::class.java).setAction(MainActivity.START).setData(Uri.parse("start:$what")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    private fun view(c: Context, to: String) = if (to.startsWith("https://") || to.startsWith("http://")) Intent(c, MainActivity::class.java).setAction(Intent.ACTION_VIEW).setData(Uri.parse(to)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) else start(c, "home")

    fun draw(c: Context, m: AppWidgetManager, id: Int, search: Boolean) = m.updateAppWidget(id, if (search) search(c) else board(c, m, id))

    private fun search(c: Context) = RemoteViews(c.packageName, R.layout.widget_search).apply {
        glances(c).optString("search").ifEmpty { null }?.let { setTextViewText(R.id.words, it) }
        setOnClickPendingIntent(android.R.id.background, tap(c, start(c, "search"), 0))
    }

    private fun board(c: Context, m: AppWidgetManager, id: Int): RemoteViews {
        val v = RemoteViews(c.packageName, R.layout.widget_board)
        val all = glances(c)
        val item = chosen(c).getString("$id", null)?.let { all.optJSONObject("items")?.optJSONObject(it) }
        v.removeAllViews(R.id.lines)
        for (x in listOf(R.id.side, R.id.above, R.id.big, R.id.sub, R.id.none)) v.setViewVisibility(x, View.GONE)
        if (item == null) { // Nothing chosen, the app was never opened, or an app that has been put away.
            v.setTextViewText(R.id.name, c.getString(R.string.name))
            v.setViewVisibility(R.id.none, View.VISIBLE)
            val some = items(c).isNotEmpty()
            v.setTextViewText(R.id.none, if (some) all.optString("choose") else c.getString(R.string.widget_first))
            v.setOnClickPendingIntent(android.R.id.background, tap(c, if (some) Intent(c, BoardSetup::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).setData(Uri.parse("widget:$id")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) else start(c, "home"), 0))
            return v
        }
        val size = m.getAppWidgetOptions(id)
        val wide = size.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250); val tall = size.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)
        v.setTextViewText(R.id.name, item.optString("name"))
        val home = item.optString("to")
        v.setOnClickPendingIntent(android.R.id.background, tap(c, view(c, home), 0))
        val now = moment(item.optJSONArray("now") ?: JSONArray(), System.currentTimeMillis())
        for ((x, k) in listOf(R.id.big to "big", R.id.sub to "sub")) now.optString(k).takeIf { it.isNotEmpty() }?.let { v.setTextViewText(x, it); v.setViewVisibility(x, View.VISIBLE) }
        now.optJSONArray("ring")?.let { ring ->
            val at = if (wide >= 230) R.id.side else if (tall >= 200) R.id.above else return@let
            v.setImageViewBitmap(at, wheel(ring)); v.setViewVisibility(at, View.VISIBLE)
        }
        val lines = now.optJSONArray("lines") ?: JSONArray()
        val scale = c.resources.configuration.fontScale
        val room = ((tall - 32 - 22 * scale) / (12 + 20 * scale)).toInt().coerceIn(1, 6)
        for (i in 0 until minOf(room, lines.length())) lines.getJSONObject(i).let { l ->
            v.addView(R.id.lines, RemoteViews(c.packageName, R.layout.widget_line).apply {
                setTextViewText(R.id.a, l.optString("a")); setTextViewText(R.id.b, l.optString("b")); setViewVisibility(R.id.b, if (l.optString("b").isEmpty()) View.GONE else View.VISIBLE)
                setOnClickPendingIntent(R.id.line, tap(c, view(c, l.optString("to").ifEmpty { home }), i + 1))
            })
        }
        if (lines.length() == 0 && now.optString("none").isNotEmpty()) { v.setTextViewText(R.id.none, now.optString("none")); v.setViewVisibility(R.id.none, View.VISIBLE) }
        return v
    }
    /** The last of them that has begun. */
    fun moment(all: JSONArray, now: Long): JSONObject = (0 until all.length()).map { all.getJSONObject(it) }.lastOrNull { it.optLong("from") <= now } ?: all.optJSONObject(0) ?: JSONObject()

    /** The zodiac with the planets, in white: the layout gives it its colour, so that it follows light and dark. */
    private fun wheel(planets: JSONArray): Bitmap {
        val s = 360f; val mid = s / 2
        val out = Bitmap.createBitmap(s.toInt(), s.toInt(), Bitmap.Config.ARGB_8888); val on = Canvas(out)
        val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; alpha = 130; style = Paint.Style.STROKE; strokeWidth = 2f }
        val sign = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; alpha = 210; textSize = 24f; textAlign = Paint.Align.CENTER }
        val body = Paint(sign).apply { alpha = 255; textSize = 32f }
        fun at(deg: Float, r: Float) = ((180 - deg) * Math.PI / 180).let { (mid + r * cos(it)).toFloat() to (mid + r * sin(it)).toFloat() }
        fun put(text: String, p: Pair<Float, Float>, how: Paint) = on.drawText(text + "\uFE0E", p.first, p.second - (how.ascent() + how.descent()) / 2, how)
        on.drawCircle(mid, mid, mid - 2, rim); on.drawCircle(mid, mid, mid * .76f, rim)
        for (i in 0 until 12) {
            val (a, b) = at(i * 30f, mid * .76f); val (x, y) = at(i * 30f, mid - 2); on.drawLine(a, b, x, y, rim)
            put(String(Character.toChars(0x2648 + i)), at(i * 30f + 15, mid * .875f), sign)
        }
        val where = apart((0 until planets.length()).map { planets.getJSONArray(it).getDouble(1).toFloat() })
        for (i in 0 until planets.length()) put(planets.getJSONArray(i).getString(0), at(where[i], mid * .58f), body)
        return out
    }
    /** Moves those that are close together along the circle, so that none covers another. */
    fun apart(all: List<Float>, gap: Float = 20f): FloatArray {
        val out = all.toFloatArray(); val order = out.indices.toMutableList()
        repeat(200) {
            for (k in out.indices) out[k] = ((out[k] % 360) + 360) % 360
            order.sortBy { out[it] }
            var moved = false
            for (k in order.indices) {
                val a = order[k]; val b = order[(k + 1) % order.size]
                val d = (((out[b] - out[a]) % 360) + 360) % 360
                if (a != b && d < gap) { val by = (gap + .1f - d) / 2; out[a] -= by; out[b] += by; moved = true }
            }
            if (!moved) return out
        }
        return out
    }
    const val CHOSE = "world.terratalesmedia.yggdrasil.CHOSE"
}

class SearchWidget : AppWidgetProvider() {
    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) = ids.forEach { Widgets.draw(c, m, it, true) }
}

class BoardWidget : AppWidgetProvider() {
    override fun onReceive(c: Context, i: Intent) {
        super.onReceive(c, i)
        if (i.action == Widgets.CHOSE) i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0).let { if (it != 0) Widgets.choose(c, it, i.data?.schemeSpecificPart ?: return) }
    }
    override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) = ids.forEach { Widgets.draw(c, m, it, false) }
    override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, size: Bundle) = Widgets.draw(c, m, id, false)
    override fun onDeleted(c: Context, ids: IntArray) = Widgets.forget(c, ids)
}

/** Where a widget is told what to show, when it's added and later. */
class BoardSetup : Activity() {
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)
        val done = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        setResult(RESULT_CANCELED, done)
        if (id == 0) { finish(); return }
        setTitle(R.string.widget_choose)
        val items = Widgets.items(this)
        if (items.isEmpty()) { setResult(RESULT_OK, done); finish(); return } // The widget itself says to open the app first.
        setContentView(ListView(this).apply {
            divider = null
            adapter = object : ArrayAdapter<Triple<String, String, String>>(context, android.R.layout.simple_list_item_2, android.R.id.text1, items) {
                override fun getView(at: Int, old: View?, all: android.view.ViewGroup) = super.getView(at, old, all).apply {
                    findViewById<TextView>(android.R.id.text1).text = items[at].second; findViewById<TextView>(android.R.id.text2).text = items[at].third
                }
            }
            setOnItemClickListener { _, _, at, _ -> Widgets.choose(context, id, items[at].first); setResult(RESULT_OK, done); finish() }
        })
    }
}
