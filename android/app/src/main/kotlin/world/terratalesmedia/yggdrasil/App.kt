package world.terratalesmedia.yggdrasil

import android.app.Application

class App : Application() {
    val shields by lazy { Shields(this) }
    val dangers by lazy { Dangers(this) }
    override fun onCreate() { super.onCreate(); shields.start(); dangers.start() }
}
