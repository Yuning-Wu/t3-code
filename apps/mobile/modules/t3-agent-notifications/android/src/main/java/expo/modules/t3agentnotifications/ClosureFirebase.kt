package expo.modules.t3agentnotifications

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

/** Only Firebase's public Android client settings, obtained after the user chooses a host.
 * The sender credential never leaves that host. Never replace another app's default project. */
internal object ClosureFirebase {
  private const val PACKAGE = "com.yuningwu.closure"
  private const val STORE = "closure-fcm-client"
  private val fields = listOf("appId", "apiKey", "projectId", "senderId")

  fun restore(context: Context) {
    if (context.packageName != PACKAGE) return
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val saved = fields.associateWith { prefs.getString(it, null) ?: return }
    initialize(context, saved)
  }

  @Synchronized
  fun initialize(context: Context, config: Map<String, String>): Boolean {
    if (context.packageName != PACKAGE || fields.any { config[it].isNullOrBlank() }) return false
    val sender = config.getValue("senderId")
    if (!config.getValue("appId").startsWith("1:$sender:android:")) return false
    return try {
      val options = FirebaseOptions.Builder()
        .setApplicationId(config.getValue("appId"))
        .setProjectId(config.getValue("projectId"))
        .setApiKey(config.getValue("apiKey"))
        .setGcmSenderId(sender)
        .build()
      val existing = FirebaseApp.getApps(context).find { it.name == FirebaseApp.DEFAULT_APP_NAME }
      if (existing != null) return existing.options == options
      FirebaseApp.initializeApp(context.applicationContext, options)
      val edit = context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit()
      fields.forEach { edit.putString(it, config.getValue(it)) }
      edit.apply()
      true
    } catch (_: RuntimeException) {
      false
    }
  }
}
