import Foundation
import Tauri
import UIKit
import WebKit

/// Finds the top-most presented `UIViewController` on the main thread, falling back to the active
/// foreground `UIWindowScene` key window when `root` is `nil`.
internal func kokisPlatformResolveTopViewController(root: UIViewController?) -> UIViewController? {
  var base = root
  if base == nil {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let activeScene =
      scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
    let keyWindow =
      activeScene?.windows.first(where: { $0.isKeyWindow }) ?? activeScene?.windows.first
    base = keyWindow?.rootViewController
  }
  var current = base
  while let presented = current?.presentedViewController, !presented.isBeingDismissed {
    current = presented
  }
  return current
}

extension SystemAppearanceResponse {
  /// Converts this appearance snapshot to a Tauri `JSObject` dictionary matching the exact
  /// camelCase keys returned by `getSystemAppearance`.
  public func toJSObject() -> JSObject {
    var payload: JSObject = [
      "dynamicTypeScale": dynamicTypeScale,
      "reducedTransparency": reducedTransparency,
      "reducedMotion": reducedMotion,
      "nativeGlassAvailable": nativeGlassAvailable,
      "darkMode": darkMode
    ]
    payload["materialYouSeedHex"] = materialYouSeedHex ?? NSNull()
    payload["materialYouPrimaryHex"] = materialYouPrimaryHex ?? NSNull()
    payload["materialYouSecondaryHex"] = materialYouSecondaryHex ?? NSNull()
    payload["materialYouTertiaryHex"] = materialYouTertiaryHex ?? NSNull()
    return payload
  }
}

/// Tauri v2 iOS native platform UX plugin providing UIKit haptics, Dynamic Type & accessibility
/// appearance snapshots, opaque Apple theme ground management for `WKWebView`, native Share Sheet
/// presentation, and CarPlay browse integration.
public final class KokisPlatformPlugin: Plugin {
  private weak var webView: WKWebView?
  private let hapticsAndAppearance = KokisHapticsAndAppearance()
  private let liquidGlassBackdrop = KokisLiquidGlassBackdrop()
  private let carPlayManager = KokisCarPlayManager.shared
  private var canGoBack: Bool = false

  public override init() {
    super.init()
    wireCallbacks()
  }

  deinit {
    hapticsAndAppearance.stopObserving()
    carPlayManager.setPlayItemHandler(nil)
  }

  @objc public override func load(webview: WKWebView) {
    super.load(webview: webview)
    self.webView = webview
    liquidGlassBackdrop.applyOpaqueGround(webView: webview)
    wireCallbacks()
    hapticsAndAppearance.startObserving { [weak self] in
      self?.manager.viewController
    }
  }

  private func wireCallbacks() {
    hapticsAndAppearance.onAppearanceChanged = { [weak self] snapshot in
      guard let self = self else { return }
      self.liquidGlassBackdrop.handleReduceTransparencyChanged(webView: self.webView)
      do {
        try self.trigger("system-appearance-changed", data: snapshot)
      } catch {
        self.trigger("system-appearance-changed", data: snapshot.toJSObject())
      }
    }

    carPlayManager.setPlayItemHandler { [weak self] id, kind in
      guard let self = self else { return }
      guard KokisPlatformValidation.isValidAutomotiveId(id),
        KokisPlatformValidation.isValidAutomotiveKind(kind)
      else {
        return
      }
      let payload: JSObject = [
        "id": id,
        "kind": kind
      ]
      self.trigger("automotive-play", data: payload)
    }
  }

  // MARK: - Shared 7-Command Native Contract

  @objc public func triggerHaptic(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(HapticArgs.self)
      guard KokisPlatformValidation.isValidHapticStyle(args.style) else {
        invoke.reject(KokisPlatformValidationError.invalidHapticStyle(args.style).localizedDescription)
        return
      }
      hapticsAndAppearance.triggerHaptic(style: args.style)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func getSystemAppearance(_ invoke: Invoke) {
    hapticsAndAppearance.readAppearance(
      viewControllerProvider: { [weak self] in self?.manager.viewController }
    ) { snapshot in
      invoke.resolve(snapshot)
    }
  }

  @objc public func setSystemBarStyle(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SystemBarStyleArgs.self)
      DispatchQueue.main.async { [weak self] in
        guard let self = self else {
          invoke.reject("Platform plugin unavailable")
          return
        }
        self.liquidGlassBackdrop.setPreferredColorScheme(
          darkIcons: args.darkIcons,
          webView: self.webView
        )
        self.manager.viewController?.setNeedsStatusBarAppearanceUpdate()
        invoke.resolve(AckResponse(ok: true))
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func configureLiquidGlass(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(LiquidGlassArgs.self)
      if let validationError = KokisPlatformValidation.validateGlassArgs(args) {
        invoke.reject(validationError.localizedDescription)
        return
      }
      DispatchQueue.main.async { [weak self] in
        guard let self = self else {
          invoke.reject("Platform plugin unavailable")
          return
        }
        let response = self.liquidGlassBackdrop.configure(
          webView: self.webView,
          enabled: args.enabled,
          style: args.style,
          bottomInsetPx: args.bottomInsetPx
        )
        invoke.resolve(response)
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func setCanGoBack(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(CanGoBackArgs.self)
      self.canGoBack = args.canGoBack
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func shareTrack(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(ShareTrackArgs.self)
      let validated: ValidatedShareTrack
      switch KokisPlatformValidation.validateShareTrackArgs(args) {
      case let .success(result):
        validated = result
      case let .failure(validationError):
        invoke.reject(validationError.localizedDescription)
        return
      }

      let shareText =
        validated.artist.isEmpty
        ? validated.title
        : "\(validated.title) — \(validated.artist)"
      let activityItems: [Any] = [shareText, validated.url]

      DispatchQueue.main.async { [weak self] in
        guard let self = self else {
          invoke.reject("Platform plugin unavailable")
          return
        }
        guard
          let presenter = kokisPlatformResolveTopViewController(root: self.manager.viewController),
          presenter.presentedViewController == nil,
          !presenter.isBeingDismissed
        else {
          invoke.resolve(ShareTrackResponse(shared: false))
          return
        }

        let activityVC = UIActivityViewController(
          activityItems: activityItems,
          applicationActivities: nil
        )
        if let popover = activityVC.popoverPresentationController {
          popover.sourceView = presenter.view
          popover.sourceRect = CGRect(
            x: presenter.view.bounds.midX,
            y: presenter.view.bounds.midY,
            width: 0,
            height: 0
          )
          popover.permittedArrowDirections = []
        }

        presenter.present(activityVC, animated: true) {
          invoke.resolve(ShareTrackResponse(shared: true))
        }
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func syncAutomotiveLibrary(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SyncAutomotiveLibraryArgs.self)
      carPlayManager.updateSections(args.sections)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }
}

@_cdecl("init_plugin_kokis_platform")
public func initPlugin() -> Plugin {
  return KokisPlatformPlugin()
}
