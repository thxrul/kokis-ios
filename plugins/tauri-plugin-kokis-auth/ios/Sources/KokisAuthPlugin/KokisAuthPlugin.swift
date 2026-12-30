import Foundation
import Tauri
import UIKit
import WebKit

/// Tauri v2 iOS native authentication, Keychain, isolated login sheet, and Files export plugin
/// matching the shared 8-command `tauri-plugin-kokis-auth` Rust/Android/iOS contract.
public final class KokisAuthPlugin: Plugin {
  private let keychainStore = KokisKeychainStore()
  private let loginSheet = KokisLoginSheetManager()
  private let fileExporter = KokisFileExporter()
  private let ioQueue = DispatchQueue(label: "com.thxrul.kokis.auth.io", qos: .userInitiated)

  public override init() {
    super.init()
    wireLoginReady()
  }

  @objc public override func load(webview: WKWebView) {
    super.load(webview: webview)
    wireLoginReady()
  }

  private func wireLoginReady() {
    loginSheet.onLoginReady = { [weak self] in
      guard let self = self else { return }
      // Never include cookies or tokens in this event — only a readiness signal.
      self.trigger("login-ready", data: ["ready": true])
    }
  }

  // MARK: - Shared 8-Command Native Contract

  @objc public func secretRead(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SecretKeyArgs.self)
      guard KokisAuthValidation.isValidSecretKey(args.key) else {
        invoke.reject(KokisKeychainError.invalidKey.localizedDescription)
        return
      }
      ioQueue.async { [weak self] in
        guard let self = self else {
          invoke.reject("Auth plugin unavailable")
          return
        }
        do {
          let value = try self.keychainStore.read(key: args.key)
          invoke.resolve(SecretReadResponse(value: value))
        } catch {
          invoke.reject(error.localizedDescription)
        }
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func secretWrite(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SecretWriteArgs.self)
      guard KokisAuthValidation.isValidSecretKey(args.key) else {
        invoke.reject(KokisKeychainError.invalidKey.localizedDescription)
        return
      }
      guard KokisAuthValidation.isValidSecretValue(args.value) else {
        invoke.reject(KokisKeychainError.invalidValue.localizedDescription)
        return
      }
      ioQueue.async { [weak self] in
        guard let self = self else {
          invoke.reject("Auth plugin unavailable")
          return
        }
        do {
          try self.keychainStore.write(key: args.key, value: args.value)
          invoke.resolve(AckResponse(ok: true))
        } catch {
          invoke.reject(error.localizedDescription)
        }
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func secretDelete(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SecretKeyArgs.self)
      guard KokisAuthValidation.isValidSecretKey(args.key) else {
        invoke.reject(KokisKeychainError.invalidKey.localizedDescription)
        return
      }
      ioQueue.async { [weak self] in
        guard let self = self else {
          invoke.reject("Auth plugin unavailable")
          return
        }
        do {
          try self.keychainStore.delete(key: args.key)
          invoke.resolve(AckResponse(ok: true))
        } catch {
          invoke.reject(error.localizedDescription)
        }
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func beginLogin(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(BeginLoginArgs.self)
      guard let startURL = KokisAuthValidation.isAllowedLoginStartURL(args.url) else {
        invoke.reject(KokisLoginSheetError.invalidStartUrl.localizedDescription)
        return
      }
      loginSheet.present(
        url: startURL,
        presenterProvider: { [weak self] in self?.manager.viewController }
      ) { result in
        switch result {
        case .success:
          invoke.resolve(AckResponse(ok: true))
        case let .failure(error):
          invoke.reject(error.localizedDescription)
        }
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func extractLoginCookies(_ invoke: Invoke) {
    loginSheet.extractCookies { response in
      invoke.resolve(response)
    }
  }

  @objc public func closeLogin(_ invoke: Invoke) {
    let clearCookies: Bool
    if let args = try? invoke.parseArgs(CloseLoginArgs.self) {
      clearCookies = args.clearCookies
    } else {
      clearCookies = false
    }
    loginSheet.close(clearCookies: clearCookies) {
      invoke.resolve(AckResponse(ok: true))
    }
  }

  @objc public func clearLoginData(_ invoke: Invoke) {
    loginSheet.clearAllData {
      invoke.resolve(AckResponse(ok: true))
    }
  }

  @objc public func exportFile(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(ExportFileArgs.self)
      ioQueue.async { [weak self] in
        guard let self = self else {
          invoke.reject("Auth plugin unavailable")
          return
        }
        do {
          let response = try self.fileExporter.exportFile(
            sourcePath: args.sourcePath,
            suggestedName: args.suggestedName,
            mimeType: args.mimeType,
            presenterProvider: { [weak self] in self?.manager.viewController }
          )
          invoke.resolve(response)
        } catch {
          invoke.reject(error.localizedDescription)
        }
      }
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }
}

@_cdecl("init_plugin_kokis_auth")
public func initPlugin() -> Plugin {
  return KokisAuthPlugin()
}
