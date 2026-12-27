package world.terratalesmedia.yggdrasil

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** What the interface keeps: a few named files in the app's own folder, and secrets under a key that stays in the phone's keystore. */
class Keep(context: Context) {
    private val dir = File(context.filesDir, "kept").apply { mkdirs() }
    private fun file(name: String): AtomicFile { require(NAME.matches(name)); return AtomicFile(File(dir, "$name.json")) }

    fun all(): Map<String, String> = dir.listFiles { f -> f.name.endsWith(".json") }.orEmpty().associate { it.name.removeSuffix(".json") to String(AtomicFile(it).readFully()) }
    fun one(name: String) = String(file(name).readFully())
    fun save(name: String, text: String) {
        val f = file(name); val out = f.startWrite()
        try { out.write(text.toByteArray()); f.finishWrite(out) } catch (err: Exception) { f.failWrite(out); throw err }
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        }.generateKey()
    }
    fun lock(text: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        return Base64.encodeToString(c.iv + c.doFinal(text.toByteArray()), Base64.NO_WRAP)
    }
    fun unlock(sealed: String): String {
        val all = Base64.decode(sealed, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, all, 0, 12)) }
        return String(c.doFinal(all, 12, all.size - 12))
    }
    private companion object { val NAME = Regex("[a-z]{1,20}"); const val KEY = "yggdrasil" }
}
