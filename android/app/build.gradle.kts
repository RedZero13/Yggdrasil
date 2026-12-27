import java.util.zip.GZIPInputStream

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val root = rootDir.parentFile
val suite = file(System.getenv("YGG_SUITE")?.takeIf { it != "off" } ?: "$root/suite/phone") // The apps that come with the finished product, if they're here.

android {
    namespace = "world.terratalesmedia.yggdrasil"
    compileSdk = 36
    defaultConfig {
        applicationId = "world.terratalesmedia.yggdrasil"
        // A second build can sit beside the first: -PidSuffix=.trial -PappName="Yggdrasil Trial"
        applicationIdSuffix = findProperty("idSuffix") as String?
        resValue("string", "name", findProperty("appName") as String? ?: "Yggdrasil")
        minSdk = 30
        targetSdk = 36
        versionName = Regex("\"version\": \"([^\"]+)\"").find(File(root, "package.json").readText())!!.groupValues[1]
        versionCode = versionName!!.split(".").map { it.toInt() }.let { (a, b, c) -> a * 10_000 + b * 100 + c } // Android takes an update only if this went up.
    }
    // A real release is signed with a key only its maker has. Without one, builds can still be tried out.
    val key = System.getenv("YGG_KEYSTORE")
    signingConfigs { if (key != null) create("own") { storeFile = file(key); storePassword = System.getenv("YGG_KEYSTORE_PASS"); keyAlias = System.getenv("YGG_KEY_ALIAS"); keyPassword = System.getenv("YGG_KEY_PASS") } }
    buildTypes {
        release {
            signingConfig = signingConfigs.getByName(if (key != null) "own" else "debug")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    buildFeatures { buildConfig = true; resValues = true }
    androidResources { noCompress += listOf("woff2", "webp") }
    lint { warningsAsErrors = false; abortOnError = true }
    testOptions { unitTests.all { it.systemProperty("root", root.path) } }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
android.compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}

/** The interface is the same web code the desktop uses, so it's copied in rather than kept twice. */
val web = tasks.register<Sync>("web") {
    into(layout.buildDirectory.dir("web"))
    into("web") {
        from("$root/src") { include("phone/**", "shared/**", "ui/dom.js", "ui/icons.js", "ui/language.js", "ui/tree.js", "ui/calendar.js", "ui/tokens.css", "ui/mark.svg", "ui/fonts/*"); filesMatching("shared/url.js") { filter { line -> line.replace("'tldts'", "'/lib/tldts.js'") } } }
        from("$root/node_modules/tldts/dist/index.esm.min.js") { rename { "tldts.js" }; into("lib") }
        from("$root/node_modules/jsqr/dist/jsQR.js") { into("lib") }
        from("$root/node_modules/@mozilla/readability/Readability.js") { into("lib") }
        if (suite.exists()) from(suite) { into("suite") }
    }
    into("filters") { from("$root/resources/filters") { rename { it.removeSuffix(".gz") + if (it.endsWith(".gz")) ".bin" else "" } } }
}
android.sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("web"))
tasks.configureEach { if (name.endsWith("Assets") || "Lint" in name || name.startsWith("lint")) dependsOn(web) }
/** An app without its interface still builds, and opens blank. So look. */
val whole = tasks.register("whole") {
    dependsOn(web)
    val at = layout.buildDirectory.dir("web")
    doLast { for (f in listOf("web/phone/index.html", "web/shared/syncer.js", "web/lib/tldts.js", "web/lib/jsQR.js", "web/lib/Readability.js", "filters/ads.txt.bin", "filters/resources.json.bin", "filters/dangers.bin.bin", "filters/suffixes.txt.bin")) check(at.get().file(f).asFile.length() > 0) { "$f is missing. Has npm ci been run?" } }
}
tasks.named("preBuild") { dependsOn(whole) }
