package com.deskpanel.mobile

import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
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
  }
}
