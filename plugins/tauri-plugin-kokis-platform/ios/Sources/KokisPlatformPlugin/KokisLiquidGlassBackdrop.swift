import Foundation
import UIKit
import WebKit

/// Keeps the Tauri `WKWebView` opaque with Apple's grouped theme ground (`#131316` dark /
/// `#F2F2F7` light) instead of inserting a native `UIVisualEffectView` underlay behind the
/// webview or flipping `isOpaque = false`.
public final class KokisLiquidGlassBackdrop {
  /// Opaque Apple dark grouped ground (`#131316`).
  internal static let darkGroundColor = UIColor(
    red: 19.0 / 255.0,
    green: 19.0 / 255.0,
    blue: 22.0 / 255.0,
    alpha: 1.0
  )

  /// Opaque Apple light grouped ground (`#F2F2F7`).
  internal static let lightGroundColor = UIColor(
    red: 242.0 / 255.0,
    green: 242.0 / 255.0,
    blue: 247.0 / 255.0,
    alpha: 1.0
  )

  private var preferredUserInterfaceStyle: UIUserInterfaceStyle = .unspecified

  public init() {}

  /// Runtime availability check for iOS 26+ `UIGlassEffect`.
  public static var isNativeGlassAvailable: Bool {
    return NSClassFromString("UIGlassEffect") != nil
  }

  /// Returns the opaque Apple ground color for explicit light (`darkIcons == true`) or dark mode.
  internal static func groundColor(darkIcons: Bool) -> UIColor {
    return darkIcons ? lightGroundColor : darkGroundColor
  }

  /// Resolves the opaque Apple ground color from the explicit app preference or falls back to
  /// the webview/system trait collection before JS finishes booting.
  internal static func resolvedGroundColor(
    preferredStyle: UIUserInterfaceStyle,
    traitCollection: UITraitCollection
  ) -> UIColor {
    switch preferredStyle {
    case .light:
      return lightGroundColor
    case .dark:
      return darkGroundColor
    default:
      return traitCollection.userInterfaceStyle == .light ? lightGroundColor : darkGroundColor
    }
  }

  /// Keeps `webView` opaque and aligns both `webView.backgroundColor` and
  /// `webView.scrollView.backgroundColor` to the opaque theme ground so cold start and theme
  /// changes never flash transparent or pure black. Must be called on the main thread.
  public func applyOpaqueGround(webView: WKWebView?) {
    guard let webView = webView else {
      return
    }
    let traits = webView.traitCollection.userInterfaceStyle == .unspecified
      ? UITraitCollection.current
      : webView.traitCollection
    let ground = Self.resolvedGroundColor(
      preferredStyle: preferredUserInterfaceStyle,
      traitCollection: traits
    )
    webView.isOpaque = true
    webView.backgroundColor = ground
    webView.scrollView.backgroundColor = ground
  }

  /// Aligns the preferred light/dark theme ground without mutating the host view controller's
  /// system `traitCollection`. Must be called on the main thread.
  public func setPreferredColorScheme(darkIcons: Bool, webView: WKWebView? = nil) {
    preferredUserInterfaceStyle = darkIcons ? .light : .dark
    applyOpaqueGround(webView: webView)
  }

  /// Preserves the 7-command IPC contract while avoiding `UIVisualEffectView` underlays behind
  /// `WKWebView` (keeping CSS Liquid Glass rendering active over an opaque theme ground).
  /// Must be called on the main thread.
  public func configure(
    webView: WKWebView?,
    enabled: Bool,
    style: String,
    bottomInsetPx: Double
  ) -> LiquidGlassResponse {
    _ = enabled
    _ = style
    _ = bottomInsetPx
    applyOpaqueGround(webView: webView)
    return LiquidGlassResponse(applied: false, nativeGlassAvailable: Self.isNativeGlassAvailable)
  }

  /// Re-applies the opaque theme ground when iOS Reduce Transparency changes at runtime.
  /// Must be called on the main thread.
  public func handleReduceTransparencyChanged(webView: WKWebView?) {
    applyOpaqueGround(webView: webView)
  }

  /// Ensures `webView` remains opaque with the resolved Apple theme ground.
  /// Must be called on the main thread.
  public func teardown(webView: WKWebView?) {
    applyOpaqueGround(webView: webView)
  }
}
