package com.sriram.velora

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.util.Locale

class MainActivity : TauriActivity() {
    private var activeWebView: WebView? = null

    @Volatile
    private var topDp: Float = 0f

    @Volatile
    private var bottomDp: Float = 0f

    @Volatile
    private var leftDp: Float = 0f

    @Volatile
    private var rightDp: Float = 0f

    private inner class VeloraInsetsBridge {
        @JavascriptInterface
        fun getInsetsJson(): String {
            return String.format(
                Locale.US,
                "{\"top\":%.2f,\"bottom\":%.2f,\"left\":%.2f,\"right\":%.2f}",
                topDp,
                bottomDp,
                leftDp,
                rightDp
            )
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(R.style.Theme_Velora)
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
    }

    @SuppressLint("JavascriptInterface")
    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        activeWebView = webView

        webView.addJavascriptInterface(VeloraInsetsBridge(), "VeloraInsets")

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val baseClient = webView.webViewClient
            webView.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return baseClient.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    return baseClient.shouldOverrideUrlLoading(view, request)
                }

                override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                    baseClient.onPageStarted(view, url, favicon)
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    baseClient.onPageFinished(view, url)
                    injectSafeAreaCssVars(view, topDp, bottomDp, leftDp, rightDp)
                }

                override fun onReceivedError(
                    view: WebView,
                    request: WebResourceRequest,
                    error: WebResourceError
                ) {
                    baseClient.onReceivedError(view, request, error)
                }

                override fun onReceivedHttpError(
                    view: WebView,
                    request: WebResourceRequest,
                    errorResponse: WebResourceResponse
                ) {
                    baseClient.onReceivedHttpError(view, request, errorResponse)
                }

                override fun onReceivedSslError(
                    view: WebView,
                    handler: SslErrorHandler,
                    error: SslError
                ) {
                    baseClient.onReceivedSslError(view, handler, error)
                }

                override fun doUpdateVisitedHistory(
                    view: WebView,
                    url: String?,
                    isReload: Boolean
                ) {
                    baseClient.doUpdateVisitedHistory(view, url, isReload)
                }

                override fun onScaleChanged(view: WebView, oldScale: Float, newScale: Float) {
                    baseClient.onScaleChanged(view, oldScale, newScale)
                }

                override fun onRenderProcessGone(
                    view: WebView,
                    detail: RenderProcessGoneDetail
                ): Boolean {
                    return baseClient.onRenderProcessGone(view, detail)
                }
            }
        }

        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val density = view.resources.displayMetrics.density.coerceAtLeast(1f)
            topDp = insets.top / density
            bottomDp = insets.bottom / density
            leftDp = insets.left / density
            rightDp = insets.right / density

            injectSafeAreaCssVars(webView, topDp, bottomDp, leftDp, rightDp)
            windowInsets
        }

        ViewCompat.requestApplyInsets(webView)
    }

    override fun onResume() {
        super.onResume()
        val wv = activeWebView ?: return
        wv.post {
            injectSafeAreaCssVars(wv, topDp, bottomDp, leftDp, rightDp)
        }
    }

    private fun injectSafeAreaCssVars(
        webView: WebView,
        top: Float,
        bottom: Float,
        left: Float,
        right: Float
    ) {
        val js = String.format(
            Locale.US,
            "(function(){var s=document.documentElement&&document.documentElement.style;" +
                "if(!s)return;" +
                "s.setProperty('--sat','%.2fpx');" +
                "s.setProperty('--sab','%.2fpx');" +
                "s.setProperty('--sal','%.2fpx');" +
                "s.setProperty('--sar','%.2fpx');})();",
            top,
            bottom,
            left,
            right
        )
        webView.evaluateJavascript(js, null)
    }
}
