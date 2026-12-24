package com.deskpanel.mobile

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

private const val TAG = "DeskPanel"
private const val ONGOING = 1
private const val EVENT = 2
private const val RETRY_MS = 60_000L
private const val AWAKE_MS = 5_000L // to show what came in and ask again; between answers the phone may sleep

// Waits for the computer's word while the app is closed or the phone locked, and shows it as notifications: an AI that
// asks permission, and CI runs that finish. It runs in a process of its own (AndroidManifest.xml), so closing the app
// does not end it. It only tells: answers are given in the app, where the whole request can be read.
class NotifyService : Service() {
  private val wake = Object()
  private var worker: Thread? = null
  private val shown = mutableSetOf<String>() // requests already told, so one swiped away stays away
  private lateinit var manager: NotificationManager
  private lateinit var power: PowerManager.WakeLock

  // One answer from the computer as JSON (src-tauri/src/link.rs), or "away", "revoked" or "failed". Waits for minutes.
  private external fun listen(file: String, after: Long): String

  private val network = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) = synchronized(wake) { wake.notifyAll() }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    System.loadLibrary("desk_panel_mobile_lib")
    manager = getSystemService(NotificationManager::class.java)
    power = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "deskpanel:notify")
    power.setReferenceCounted(false)
    channel("ongoing", R.string.ch_ongoing, NotificationManager.IMPORTANCE_MIN)
    channel("ask", R.string.ch_ask, NotificationManager.IMPORTANCE_HIGH)
    channel("ci", R.string.ch_ci, NotificationManager.IMPORTANCE_DEFAULT)
    val wifi = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
    getSystemService(ConnectivityManager::class.java).registerNetworkCallback(wifi, network)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val ongoing = build("ongoing", getString(R.string.app_name), getString(R.string.listening)).setOngoing(true).build()
    try {
      ServiceCompat.startForeground(this, ONGOING, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    } catch (e: RuntimeException) { // Android may refuse it from the background; the app starts it again when opened
      Log.w(TAG, "notifications not started", e)
      stopSelf()
      return START_NOT_STICKY
    }
    synchronized(wake) { // the thread looks at worker first thing
      if (worker == null) {
        worker = Thread(::run, "desk-panel-notify")
        worker?.start()
      }
    }
    return START_STICKY
  }

  override fun onDestroy() {
    getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
    synchronized(wake) {
      worker = null
      wake.notifyAll()
    }
    shown.forEach { manager.cancel(it, EVENT) }
    if (power.isHeld) power.release()
    super.onDestroy()
  }

  private fun run() {
    var after = 0L
    while (mine()) {
      val answer = listen(linkFile(this).path, after)
      power.acquire(AWAKE_MS)
      if (!mine()) return
      if (answer == "revoked") return stopSelf()
      val news = try { JSONObject(answer) } catch (e: org.json.JSONException) { null }
      if (news == null) { // the computer sleeps, or the phone is elsewhere: again in a while, or as soon as WiFi is back
        synchronized(wake) { if (mine()) wake.wait(RETRY_MS) }
        continue
      }
      after = news.optLong("at")
      show(news.optJSONArray("asks") ?: JSONArray(), news.optJSONArray("events") ?: JSONArray())
    }
  }

  private fun mine() = synchronized(wake) { worker === Thread.currentThread() }

  private fun show(asks: JSONArray, events: JSONArray) = synchronized(wake) {
    if (worker == null) return@synchronized
    val waiting = asks.objects().associateBy { "ask-${it.optString("id")}" }
    (shown - waiting.keys).forEach { manager.cancel(it, EVENT) } // answered, here or on the computer
    (waiting - shown).forEach { (tag, ask) -> tell(tag, "ask", ask) }
    shown.clear()
    shown.addAll(waiting.keys)
    events.objects().forEach { tell("event-${it.optLong("id")}", if (it.optString("kind") == "ci") "ci" else "ask", it) }
  }

  private fun tell(tag: String, channel: String, item: JSONObject) =
    manager.notify(tag, EVENT, build(channel, item.optString("title"), item.optString("msg")).setAutoCancel(true).build())

  private fun build(channel: String, title: String, text: String): NotificationCompat.Builder {
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
    return NotificationCompat.Builder(this, channel).setSmallIcon(R.drawable.ic_notify).setContentTitle(title).setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text)).setContentIntent(open)
  }

  private fun channel(id: String, name: Int, importance: Int) =
    manager.createNotificationChannel(NotificationChannel(id, getString(name), importance))

  private fun JSONArray.objects() = (0 until length()).mapNotNull { optJSONObject(it) }

  companion object {
    // Where lib.rs saves the connection.
    private fun linkFile(context: Context) = File(context.dataDir, "computer.json")
    private fun prefs(context: Context) = context.getSharedPreferences("notify", Context.MODE_PRIVATE)

    fun wanted(context: Context) = prefs(context).getBoolean("on", true)
    fun want(context: Context, on: Boolean) = prefs(context).edit().putBoolean("on", on).apply()
    fun allowed(context: Context) = NotificationManagerCompat.from(context).areNotificationsEnabled()

    fun start(context: Context) {
      if (!wanted(context) || !allowed(context) || !linkFile(context).exists()) return
      try {
        ContextCompat.startForegroundService(context, Intent(context, NotifyService::class.java))
      } catch (e: IllegalStateException) { // the app went to the background just now
        Log.w(TAG, "notifications not started", e)
      }
    }

    fun stop(context: Context) = context.stopService(Intent(context, NotifyService::class.java))
  }
}

// After the phone restarts or the app is updated.
class NotifyStarter : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) NotifyService.start(context)
  }
}
