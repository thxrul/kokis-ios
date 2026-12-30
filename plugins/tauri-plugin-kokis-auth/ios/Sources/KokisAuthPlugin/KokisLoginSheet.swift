import Foundation
import UIKit
import WebKit

/// Errors raised while presenting or managing the isolated YouTube Music login sheet.
public enum KokisLoginSheetError: LocalizedError, Equatable {
  case invalidStartUrl
  case missingPresenter

  public var errorDescription: String? {
    switch self {
    case .invalidStartUrl:
      return "Login start URL must be an HTTPS music.youtube.com address"
    case .missingPresenter:
      return "No active iOS view controller is available to present the login sheet"
    }
  }
}

/// Finds the top-most presented `UIViewController` on the main thread, falling back to the active
/// foreground `UIWindowScene` key window if the supplied root controller is `nil`.
internal func kokisResolveTopViewController(root: UIViewController?) -> UIViewController? {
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

/// Isolated `UIViewController` hosting a non-persistent `WKWebView` for YouTube Music sign-in.
///
/// Security invariants:
/// - Uses an ephemeral `WKWebsiteDataStore.nonPersistent()` isolated from the main Tauri WebView.
/// - Registers zero native script message handlers; injects only the passkey-disabling script so
///   Google Sign-In falls back to password/2FA instead of dead-ending without browser entitlements.
/// - Enforces `KokisAuthValidation.isAllowedLoginURL(...)` on all main-frame navigations,
///   `isAllowedLoginSubframeURL(...)` on subframes, and intercepts `target="_blank"` / `window.open`.
/// - Never forwards cookies or tokens in `onLoginReady`.
public final class KokisLoginViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
  /// Standard iOS Safari identity (WKWebView omits `Version/... Safari/...`, which Google rejects).
  private static let safariUserAgent =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"

  /// Disables WebAuthn passkeys before Google's scripts check so apps without Apple's browser
  /// entitlement cleanly fall back to password / 2FA instead of dead-ending with a passkey error.
  private static let hidePasskeysScriptSource = """
    (function () {
      try {
        delete window.PublicKeyCredential;
        Object.defineProperty(window, "PublicKeyCredential", { value: undefined, writable: false, configurable: false });
      } catch (e) {}
      try {
        var credentials = window.navigator && window.navigator.credentials;
        if (!credentials) { return; }
        var prototype = Object.getPrototypeOf(credentials);
        var wrap = function (original) {
          if (typeof original !== "function") { return original; }
          return function (options) {
            if (options && options.publicKey) {
              return Promise.reject(new DOMException("Passkeys are not available in this app.", "NotAllowedError"));
            }
            return original.apply(this, arguments);
          };
        };
        prototype.get = wrap(prototype.get);
        prototype.create = wrap(prototype.create);
      } catch (e) {}
    })();
    """

  private let startURL: URL
  private let dataStore: WKWebsiteDataStore
  private var webView: WKWebView?
  private var progressView: UIProgressView?
  private var progressObservation: NSKeyValueObservation?
  private var loginReadyNotified: Bool = false
  private var probeGeneration: Int = 0

  /// Invoked at most once per session when settled YouTube Music session cookies are detected
  /// (or when the user taps Done to finish verification).
  public var onLoginReady: (() -> Void)?

  /// Invoked when the user cancels or dismisses the modal login sheet.
  public var onDismissedByUser: (() -> Void)?

  public init(startURL: URL, dataStore: WKWebsiteDataStore) {
    self.startURL = startURL
    self.dataStore = dataStore
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  public override func viewDidLoad() {
    super.viewDidLoad()

    title = "Sign in to YouTube Music"
    view.backgroundColor = .systemBackground
    navigationItem.leftBarButtonItem = UIBarButtonItem(
      barButtonSystemItem: .cancel,
      target: self,
      action: #selector(handleCancelTapped)
    )
    navigationItem.rightBarButtonItem = UIBarButtonItem(
      title: "Done",
      style: .done,
      target: self,
      action: #selector(handleDoneTapped)
    )

    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = dataStore
    let contentController = WKUserContentController()
    contentController.addUserScript(
      WKUserScript(
        source: Self.hidePasskeysScriptSource,
        injectionTime: .atDocumentStart,
        forMainFrameOnly: false
      )
    )
    configuration.userContentController = contentController
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    configuration.defaultWebpagePreferences.allowsContentJavaScript = true

    let isolatedWebView = WKWebView(frame: .zero, configuration: configuration)
    isolatedWebView.translatesAutoresizingMaskIntoConstraints = false
    isolatedWebView.customUserAgent = Self.safariUserAgent
    isolatedWebView.navigationDelegate = self
    isolatedWebView.uiDelegate = self
    isolatedWebView.allowsLinkPreview = false
    isolatedWebView.allowsBackForwardNavigationGestures = true

    let bar = UIProgressView(progressViewStyle: .bar)
    bar.translatesAutoresizingMaskIntoConstraints = false
    bar.progress = 0.0
    bar.isHidden = true

    view.addSubview(isolatedWebView)
    view.addSubview(bar)
    NSLayoutConstraint.activate([
      bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),

      isolatedWebView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      isolatedWebView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      isolatedWebView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      isolatedWebView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
    ])

    progressObservation = isolatedWebView.observe(\.estimatedProgress, options: [.new]) {
      [weak bar] webView, _ in
      DispatchQueue.main.async {
        let p = Float(webView.estimatedProgress)
        bar?.isHidden = p >= 1.0 || p <= 0.0
        bar?.setProgress(p, animated: p < 1.0)
      }
    }

    self.progressView = bar
    self.webView = isolatedWebView
    isolatedWebView.load(URLRequest(url: startURL))
  }

  /// Stops navigation and detaches delegates before dismissal.
  public func tearDownWebView() {
    probeGeneration += 1
    progressObservation = nil
    webView?.stopLoading()
    webView?.navigationDelegate = nil
    webView?.uiDelegate = nil
  }

  /// Loads a validated start URL inside the existing login WebView and resets ready tracking.
  public func reloadStartURL(_ url: URL) {
    loginReadyNotified = false
    probeGeneration += 1
    webView?.load(URLRequest(url: url))
  }

  @objc private func handleCancelTapped() {
    tearDownWebView()
    dismiss(animated: true) { [weak self] in
      self?.onDismissedByUser?()
    }
  }

  @objc private func handleDoneTapped() {
    guard !loginReadyNotified else {
      return
    }
    onLoginReady?()
  }

  private func showLoadError(_ error: Error) {
    let nsError = error as NSError
    if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
      return
    }
    // WebKit fires FrameLoadInterruptedByPolicyChange (102) when redirecting into in-place loads.
    if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 {
      return
    }
    guard presentedViewController == nil else { return }
    let alert = UIAlertController(
      title: "Couldn’t load Google sign-in",
      message: error.localizedDescription,
      preferredStyle: .alert
    )
    alert.addAction(UIAlertAction(title: "Retry", style: .default) { [weak self] _ in
      guard let self = self else { return }
      self.reloadStartURL(self.startURL)
    })
    alert.addAction(UIAlertAction(title: "Close", style: .cancel) { [weak self] _ in
      self?.handleCancelTapped()
    })
    present(alert, animated: true)
  }

  // MARK: - WKNavigationDelegate

  public func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let targetURL = navigationAction.request.url else {
      decisionHandler(.cancel)
      return
    }

    // Allow internal about:blank / about:srcdoc and Google auth/reCAPTCHA/gstatic subframes,
    // while keeping main-frame loads strictly locked to the 13-host + regional allowlist.
    if let targetFrame = navigationAction.targetFrame, !targetFrame.isMainFrame {
      let scheme = targetURL.scheme?.lowercased()
      if scheme == "about" {
        decisionHandler(.allow)
        return
      }
      if KokisAuthValidation.isAllowedLoginSubframeURL(targetURL.absoluteString) != nil {
        decisionHandler(.allow)
      } else {
        decisionHandler(.cancel)
      }
      return
    }

    guard let allowedURL = KokisAuthValidation.isAllowedLoginURL(targetURL.absoluteString) else {
      decisionHandler(.cancel)
      return
    }

    // Intercept target="_blank" links (`targetFrame == nil`) and load allowlisted URLs in-place.
    if navigationAction.targetFrame == nil {
      webView.load(URLRequest(url: allowedURL))
      decisionHandler(.cancel)
      return
    }

    decisionHandler(.allow)
  }

  public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard !loginReadyNotified else {
      return
    }
    guard let host = webView.url?.host?.lowercased(),
      host == "music.youtube.com" || host == "www.youtube.com" || host == "m.youtube.com"
    else {
      return
    }
    probeGeneration += 1
    probeSettledCookies(attempt: 0, generation: probeGeneration)
  }

  public func webView(
    _ webView: WKWebView,
    didFail navigation: WKNavigation!,
    withError error: Error
  ) {
    showLoadError(error)
  }

  public func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    showLoadError(error)
  }

  // MARK: - WKUIDelegate

  public func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let targetURL = navigationAction.request.url,
      let allowedURL = KokisAuthValidation.isAllowedLoginURL(targetURL.absoluteString)
    {
      webView.load(URLRequest(url: allowedURL))
    }
    return nil
  }

  // MARK: - Settled Cookie Detection

  private func probeSettledCookies(attempt: Int, generation: Int) {
    guard !loginReadyNotified, generation == probeGeneration else {
      return
    }
    dataStore.httpCookieStore.getAllCookies { [weak self] cookies in
      guard let self = self, !self.loginReadyNotified, generation == self.probeGeneration else {
        return
      }
      guard let host = self.webView?.url?.host?.lowercased(),
        host == "music.youtube.com" || host == "www.youtube.com" || host == "m.youtube.com"
      else {
        return
      }

      let now = Date()
      let musicCookies = KokisAuthValidation.extractCookies(
        from: cookies,
        forHost: "music.youtube.com",
        isHttps: true,
        now: now
      )
      let youtubeCookies = KokisAuthValidation.extractCookies(
        from: cookies,
        forHost: "www.youtube.com",
        isHttps: true,
        now: now
      )

      var combined = musicCookies
      var seenNames = Set(musicCookies.map { $0.name })
      for pair in youtubeCookies where !seenNames.contains(pair.name) {
        seenNames.insert(pair.name)
        combined.append(pair)
      }

      let isReady =
        (attempt < 8)
        ? KokisAuthValidation.hasSettledSessionCookies(combined)
        : KokisAuthValidation.hasCompleteSessionCookies(combined)
      if isReady && host == "music.youtube.com" {
        self.loginReadyNotified = true
        self.onLoginReady?()
        return
      }
      if isReady && attempt >= 4 {
        self.loginReadyNotified = true
        self.onLoginReady?()
        return
      }

      if attempt < 14 {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
          self?.probeSettledCookies(attempt: attempt + 1, generation: generation)
        }
      }
    }
  }
}

/// Coordinates presentation, cookie extraction, and non-persistent data store cleanup for the
/// isolated iOS YouTube Music login sheet. All UIKit and WebKit interactions run on the main queue.
public final class KokisLoginSheetManager: NSObject, UIAdaptivePresentationControllerDelegate {
  private var activeDataStore: WKWebsiteDataStore?
  private weak var presentedNavController: UINavigationController?
  private weak var loginViewController: KokisLoginViewController?

  /// Invoked when settled YouTube Music session cookies are observed on `music.youtube.com`.
  public var onLoginReady: (() -> Void)?

  /// Presents (or reloads) the modal isolated `WKWebView` login sheet on the main thread.
  public func present(
    url: URL,
    presenterProvider: @escaping () -> UIViewController?,
    completion: @escaping (Result<Void, Error>) -> Void
  ) {
    guard KokisAuthValidation.isAllowedLoginStartURL(url.absoluteString) != nil else {
      completion(.failure(KokisLoginSheetError.invalidStartUrl))
      return
    }

    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        completion(.failure(KokisLoginSheetError.missingPresenter))
        return
      }

      if let existingVC = self.loginViewController,
        let existingNav = self.presentedNavController,
        existingNav.presentingViewController != nil,
        !existingNav.isBeingDismissed
      {
        existingVC.reloadStartURL(url)
        completion(.success(()))
        return
      }

      guard let presenter = kokisResolveTopViewController(root: presenterProvider()) else {
        completion(.failure(KokisLoginSheetError.missingPresenter))
        return
      }

      let dataStore = WKWebsiteDataStore.nonPersistent()
      self.activeDataStore = dataStore

      let loginVC = KokisLoginViewController(startURL: url, dataStore: dataStore)
      loginVC.onLoginReady = { [weak self] in
        self?.onLoginReady?()
      }
      loginVC.onDismissedByUser = { [weak self] in
        self?.presentedNavController = nil
        self?.loginViewController = nil
      }

      let navController = UINavigationController(rootViewController: loginVC)
      navController.modalPresentationStyle = .pageSheet
      navController.presentationController?.delegate = self

      self.loginViewController = loginVC
      self.presentedNavController = navController

      presenter.present(navController, animated: true) {
        completion(.success(()))
      }
    }
  }

  /// Extracts `music.youtube.com` and `www.youtube.com` cookies from the isolated login data store.
  /// Never logs cookie names or values.
  public func extractCookies(completion: @escaping (ExtractedCookiesResponse) -> Void) {
    DispatchQueue.main.async { [weak self] in
      guard let dataStore = self?.activeDataStore else {
        completion(ExtractedCookiesResponse(musicCookies: [], youtubeCookies: []))
        return
      }
      dataStore.httpCookieStore.getAllCookies { cookies in
        let now = Date()
        let musicCookies = KokisAuthValidation.extractCookies(
          from: cookies,
          forHost: "music.youtube.com",
          isHttps: true,
          now: now
        )
        let youtubeCookies = KokisAuthValidation.extractCookies(
          from: cookies,
          forHost: "www.youtube.com",
          isHttps: true,
          now: now
        )
        completion(
          ExtractedCookiesResponse(
            musicCookies: musicCookies,
            youtubeCookies: youtubeCookies
          )
        )
      }
    }
  }

  /// Dismisses the login modal sheet and optionally wipes all records from the isolated data store.
  public func close(clearCookies: Bool, completion: @escaping () -> Void) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        completion()
        return
      }

      let finishCleanup: () -> Void = { [weak self] in
        guard let self = self else {
          completion()
          return
        }
        self.loginViewController = nil
        self.presentedNavController = nil
        if clearCookies {
          self.wipeActiveDataStore(completion: completion)
        } else {
          completion()
        }
      }

      self.loginViewController?.tearDownWebView()

      if let nav = self.presentedNavController, nav.presentingViewController != nil {
        nav.dismiss(animated: true, completion: finishCleanup)
      } else {
        finishCleanup()
      }
    }
  }

  /// Dismisses any open login sheet and wipes all data from the isolated login data store.
  public func clearAllData(completion: @escaping () -> Void) {
    close(clearCookies: true, completion: completion)
  }

  private func wipeActiveDataStore(completion: @escaping () -> Void) {
    guard let dataStore = activeDataStore else {
      completion()
      return
    }
    activeDataStore = nil
    let allTypes = WKWebsiteDataStore.allWebsiteDataTypes()
    dataStore.removeData(ofTypes: allTypes, modifiedSince: .distantPast) {
      completion()
    }
  }

  // MARK: - UIAdaptivePresentationControllerDelegate

  public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    loginViewController?.tearDownWebView()
    loginViewController = nil
    presentedNavController = nil
  }
}
