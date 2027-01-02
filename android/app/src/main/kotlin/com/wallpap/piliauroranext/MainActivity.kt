package com.wallpap.piliauroranext

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.WindowManager.LayoutParams
import com.ryanheise.audioservice.AudioServiceActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : AudioServiceActivity() {
    private val appIconAliases = mapOf(
        "chibi" to "ChibiLauncher",
        "upright" to "UprightLauncher",
        "tilted" to "TiltedLauncher",
        "portrait" to "PortraitLauncher"
    )

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "piliauroranext/browser")
            .setMethodCallHandler { call, result ->
                if (call.method != "open") {
                    result.notImplemented()
                } else {
                    val url = call.arguments as? String
                    result.success(url != null && runCatching { openBrowser(Uri.parse(url)) }.getOrDefault(false))
                }
            }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "piliauroranext/app_icon")
            .setMethodCallHandler { call, result ->
                val selectedAlias = (call.arguments as? String)?.let { appIconAliases[it] }
                if (call.method != "setIcon") {
                    result.notImplemented()
                } else if (selectedAlias == null) {
                    result.error("invalid_icon", "Unknown icon style", null)
                } else {
                    try {
                        setAppIcon(selectedAlias)
                        result.success(null)
                    } catch (error: Exception) {
                        result.error("icon_failed", error.message, null)
                    }
                }
            }
    }

    private fun openBrowser(uri: Uri): Boolean {
        if (uri.scheme != "https" || uri.host.isNullOrEmpty()) return false
        // 用无关联的域名查询浏览器，不访问该地址。直接解析作品链接会命中本应用的 App Links。
        val probe = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.invalid/"))
            .addCategory(Intent.CATEGORY_BROWSABLE)
        val browsers = packageManager.queryIntentActivities(probe, PackageManager.MATCH_DEFAULT_ONLY)
            .map { it.activityInfo.packageName }.distinct().filterNot { it == packageName }
        if (browsers.isEmpty()) return false
        val preferred = probe.resolveActivity(packageManager)?.packageName
        fun target(browser: String) = Intent(Intent.ACTION_VIEW, uri)
            .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(browser)
        val intent = when {
            preferred != null && preferred in browsers -> target(preferred)
            browsers.size == 1 -> target(browsers.first())
            else -> Intent.createChooser(target(browsers.first()), null).apply {
                putExtra(Intent.EXTRA_INITIAL_INTENTS, browsers.drop(1).map(::target).toTypedArray())
            }
        }
        startActivity(intent)
        return true
    }

    private fun setAppIcon(selectedAlias: String) {
        val aliases = listOf(selectedAlias) + appIconAliases.values.filter { it != selectedAlias }
        val states = aliases.map { alias ->
            ComponentName(this, "com.wallpap.piliauroranext.$alias") to
                if (alias == selectedAlias) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        }
        if (states.all { (component, state) -> packageManager.getComponentEnabledSetting(component) == state }) return
        // 先启用目标入口；旧系统逐项更新时也始终保留可启动入口。
        if (Build.VERSION.SDK_INT >= 33) {
            packageManager.setComponentEnabledSettings(states.map { (component, state) ->
                PackageManager.ComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP)
            })
        } else {
            states.forEach { (component, state) ->
                packageManager.setComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP)
            }
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (AndroidHelper.isFoldable) {
            AndroidHelper.ToDart.onConfigurationChanged?.run()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        AndroidHelper.ToDart.onUserLeaveHint?.run()
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration?) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        AndroidHelper.isPipMode = isInPictureInPictureMode
    }
}
