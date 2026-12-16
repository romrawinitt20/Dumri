package com.dumri.appicon

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DumriAppIconModule : Module() {
  private fun resolveComponents(context: Context): Pair<ComponentName, ComponentName> {
    val pkg = context.packageName
    return Pair(
      ComponentName(pkg, "$pkg.MainActivityDefault"),
      ComponentName(pkg, "$pkg.MainActivityMourning")
    )
  }

  private fun hasActivityAlias(pm: PackageManager, component: ComponentName): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getActivityInfo(
          component,
          PackageManager.ComponentInfoFlags.of(PackageManager.MATCH_DISABLED_COMPONENTS.toLong())
        )
      } else {
        @Suppress("DEPRECATION")
        pm.getActivityInfo(component, PackageManager.MATCH_DISABLED_COMPONENTS)
      }
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun aliasesAvailable(
    pm: PackageManager,
    defaultComp: ComponentName,
    mourningComp: ComponentName
  ): Boolean {
    return hasActivityAlias(pm, defaultComp) && hasActivityAlias(pm, mourningComp)
  }

  private fun readCurrentIcon(pm: PackageManager, mourningComp: ComponentName): String {
    val state = pm.getComponentEnabledSetting(mourningComp)
    return if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) "mourning" else "default"
  }

  override fun definition() = ModuleDefinition {
    Name("DumriAppIcon")

    Function("isSupported") {
      val context = appContext.reactContext ?: return@Function false
      val pm = context.packageManager
      val (defaultComp, mourningComp) = resolveComponents(context)
      aliasesAvailable(pm, defaultComp, mourningComp)
    }

    AsyncFunction("getIcon") {
      val context = appContext.reactContext ?: return@AsyncFunction "default"
      val pm = context.packageManager
      val (defaultComp, mourningComp) = resolveComponents(context)
      if (!aliasesAvailable(pm, defaultComp, mourningComp)) {
        return@AsyncFunction "default"
      }
      readCurrentIcon(pm, mourningComp)
    }

    AsyncFunction("setIcon") { iconName: String ->
      if (iconName != "default" && iconName != "mourning") {
        return@AsyncFunction false
      }
      val context = appContext.reactContext ?: return@AsyncFunction false
      val pm = context.packageManager
      val (defaultComp, mourningComp) = resolveComponents(context)
      if (!aliasesAvailable(pm, defaultComp, mourningComp)) {
        return@AsyncFunction false
      }

      val current = readCurrentIcon(pm, mourningComp)
      if (current == iconName) {
        return@AsyncFunction true
      }

      val targetComp = if (iconName == "mourning") mourningComp else defaultComp
      val otherComp = if (iconName == "mourning") defaultComp else mourningComp

      // Enable the new launcher alias BEFORE disabling the current one so 0-alias state never occurs
      pm.setComponentEnabledSetting(
        targetComp,
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
        PackageManager.DONT_KILL_APP
      )
      pm.setComponentEnabledSetting(
        otherComp,
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
        PackageManager.DONT_KILL_APP
      )
      true
    }
  }
}
