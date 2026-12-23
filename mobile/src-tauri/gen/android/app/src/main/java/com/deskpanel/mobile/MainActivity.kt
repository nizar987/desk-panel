package com.deskpanel.mobile

import android.Manifest
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var asked = false // by the switch in the app, not on its own when the app opens
  private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    if (granted) return@registerForActivityResult NotifyService.start(this)
    NotifyService.want(this, false) // a no is a no: not asked again until the user touches the switch
    if (asked) openNotificationSettings() // Android no longer shows its question after two times no
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    val dark = SystemBarStyle.dark(Color.TRANSPARENT)
    enableEdgeToEdge(dark, dark)
    super.onCreate(savedInstanceState)
    // Older WebViews do not tell the page about the status bar, the notch or the keyboard, so the page is kept clear of them here.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { v, insets ->
      val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      v.setPadding(i.left, i.top, i.right, i.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  // The page's wall changes colour through the day (mobile/src/room.jsx); the strips behind the system bars follow it.
  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(object {
      @JavascriptInterface
      fun color(hex: String) {
        if (!Regex("#[0-9a-f]{6}").matches(hex)) return
        runOnUiThread { findViewById<View>(android.R.id.content).setBackgroundColor(Color.parseColor(hex)) }
      }
    }, "DeskPanelBars")
    // The switch for notifications in the background (mobile/src/main.jsx).
    webView.addJavascriptInterface(object {
      @JavascriptInterface
      fun on() = NotifyService.wanted(this@MainActivity) && NotifyService.allowed(this@MainActivity)

      @JavascriptInterface
      fun start() = runOnUiThread { notifications(false) }

      @JavascriptInterface
      fun set(on: Boolean) = runOnUiThread {
        NotifyService.want(this@MainActivity, on)
        if (on) notifications(true) else NotifyService.stop(this@MainActivity)
      }

      @JavascriptInterface
      fun stop() = runOnUiThread { NotifyService.stop(this@MainActivity) }
    }, "DeskPanelNotify")
  }

  private fun notifications(byHand: Boolean) {
    if (!NotifyService.wanted(this)) return
    asked = byHand
    when {
      NotifyService.allowed(this) -> NotifyService.start(this)
      Build.VERSION.SDK_INT >= 33 -> permission.launch(Manifest.permission.POST_NOTIFICATIONS)
      byHand -> openNotificationSettings()
    }
  }

  private fun openNotificationSettings() =
    startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
}
