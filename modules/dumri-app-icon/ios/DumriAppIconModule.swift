import ExpoModulesCore
import UIKit

public final class DumriAppIconModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DumriAppIcon")

    Function("isSupported") { () -> Bool in
      if Thread.isMainThread {
        return UIApplication.shared.supportsAlternateIcons
      }
      var supported = false
      DispatchQueue.main.sync {
        supported = UIApplication.shared.supportsAlternateIcons
      }
      return supported
    }

    AsyncFunction("getIcon") { (promise: Promise) in
      DispatchQueue.main.async {
        let name = UIApplication.shared.alternateIconName == "mourning" ? "mourning" : "default"
        promise.resolve(name)
      }
    }

    AsyncFunction("setIcon") { (iconName: String, promise: Promise) in
      guard iconName == "default" || iconName == "mourning" else {
        promise.resolve(false)
        return
      }
      DispatchQueue.main.async {
        guard UIApplication.shared.supportsAlternateIcons else {
          promise.resolve(false)
          return
        }
        let current = UIApplication.shared.alternateIconName == "mourning" ? "mourning" : "default"
        if current == iconName {
          promise.resolve(true)
          return
        }
        let target: String? = iconName == "mourning" ? "mourning" : nil
        UIApplication.shared.setAlternateIconName(target) { error in
          if error != nil {
            promise.resolve(false)
          } else {
            promise.resolve(true)
          }
        }
      }
    }
  }
}
