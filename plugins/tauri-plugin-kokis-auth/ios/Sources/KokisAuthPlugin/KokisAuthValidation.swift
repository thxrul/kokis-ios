import Foundation

/// Maximum UTF-8 byte length for a Keychain secret key (matches Rust `MAX_SECRET_KEY_LEN`).
public let maxSecretKeyBytes: Int = 128

/// Maximum UTF-8 byte length for a Keychain secret value (matches Rust `MAX_SECRET_VALUE_BYTES`).
public let maxSecretValueBytes: Int = 16_384

/// Maximum UTF-8 byte length for an exported filename.
public let maxExportFilenameBytes: Int = 255

/// Upper bound on accepted login navigation URL byte length.
public let maxLoginUrlBytes: Int = 8_192

/// Exact 13-host Google/YouTube HTTPS allowlist matching Rust `session_login.rs` and Android.
public let allowedLoginHosts: Set<String> = [
  "music.youtube.com",
  "www.youtube.com",
  "youtube.com",
  "m.youtube.com",
  "accounts.youtube.com",
  "consent.youtube.com",
  "accounts.google.com",
  "myaccount.google.com",
  "consent.google.com",
  "gds.google.com",
  "ogs.google.com",
  "www.google.com",
  "google.com"
]

/// Cookies capable of producing SAPISIDHASH authorization headers.
public let authSigningCookieNames: Set<String> = [
  "SAPISID",
  "__Secure-3PAPISID",
  "__Secure-1PAPISID"
]

/// Core Google session identity cookies.
public let sessionIdentityCookieNames: Set<String> = [
  "SID",
  "__Secure-3PSID",
  "__Secure-1PSID"
]

/// Cookies indicating the YouTube Music login redirect has finished settling.
public let settledSessionCookieNames: Set<String> = [
  "LOGIN_INFO",
  "SIDCC",
  "__Secure-1PSIDTS",
  "__Secure-3PSIDTS"
]

/// Security validation and cookie-filtering helpers for `KokisAuthPlugin`.
public enum KokisAuthValidation {
  /// Returns `true` when `raw` contains ASCII control characters, spaces, tabs, or backslashes.
  private static func hasDisallowedUrlCharacters(_ raw: String) -> Bool {
    for scalar in raw.unicodeScalars {
      if scalar.value < 0x20 || scalar.value == 0x7F {
        return true
      }
      if scalar == " " || scalar == "\t" || scalar == "\\" {
        return true
      }
    }
    return false
  }

  /// Returns `true` if `label` is an exact 2-letter ASCII lowercase ccTLD (`[a-z]{2}`).
  private static func isTwoLetterCcTld(_ label: Substring) -> Bool {
    guard label.utf8.count == 2 else {
      return false
    }
    return label.utf8.allSatisfy { byte in
      byte >= 0x61 && byte <= 0x7A
    }
  }

  /// Matches regional Google sign-in hosts:
  /// `accounts.google.<ccTLD>`, `accounts.google.co.<ccTLD>`, `accounts.google.com.<ccTLD>`.
  public static func isRegionalAccountsGoogleHost(_ host: String) -> Bool {
    let normalized = host.lowercased()
    let prefix = "accounts.google."
    guard normalized.hasPrefix(prefix) else {
      return false
    }
    let suffix = normalized.dropFirst(prefix.count)
    if isTwoLetterCcTld(suffix) {
      return true
    }
    guard let dotIndex = suffix.firstIndex(of: ".") else {
      return false
    }
    let secondLevel = suffix[..<dotIndex]
    let cctld = suffix[suffix.index(after: dotIndex)...]
    return (secondLevel == "co" || secondLevel == "com") && isTwoLetterCcTld(cctld)
  }

  /// Validates that `raw` is an HTTPS URL on port 443/default with no userinfo and a host in the
  /// exact 13-host Google/YouTube allowlist or regional `accounts.google.*` domains.
  public static func isAllowedLoginURL(_ raw: String) -> URL? {
    guard !raw.isEmpty, raw.utf8.count <= maxLoginUrlBytes else {
      return nil
    }
    guard !hasDisallowedUrlCharacters(raw) else {
      return nil
    }
    guard let components = URLComponents(string: raw) else {
      return nil
    }
    guard components.scheme?.lowercased() == "https" else {
      return nil
    }
    guard components.user == nil,
      components.password == nil,
      components.percentEncodedUser == nil,
      components.percentEncodedPassword == nil
    else {
      return nil
    }
    if let port = components.port, port != 443 {
      return nil
    }
    guard let rawHost = components.host, !rawHost.isEmpty else {
      return nil
    }
    let host = rawHost.lowercased()
    guard allowedLoginHosts.contains(host) || isRegionalAccountsGoogleHost(host) else {
      return nil
    }
    guard let url = components.url,
      url.scheme?.lowercased() == "https",
      url.host?.lowercased() == host,
      url.user == nil,
      url.password == nil
    else {
      return nil
    }
    if let urlPort = url.port, urlPort != 443 {
      return nil
    }
    return url
  }

  /// Static infrastructure hosts required strictly by Google Sign-In / 2FA / reCAPTCHA subframes.
  private static let allowedSubframeHosts: Set<String> = [
    "ssl.gstatic.com",
    "www.gstatic.com",
    "fonts.gstatic.com",
    "apis.google.com",
    "content.googleapis.com",
    "www.recaptcha.net",
    "recaptcha.google.com"
  ]

  /// Validates an HTTPS URL strictly for non-main-frame subframes during Google Sign-In.
  /// Main-frame navigation remains locked to `isAllowedLoginURL(...)`.
  public static func isAllowedLoginSubframeURL(_ raw: String) -> URL? {
    if let primary = isAllowedLoginURL(raw) {
      return primary
    }
    guard !raw.isEmpty, raw.utf8.count <= maxLoginUrlBytes, !hasDisallowedUrlCharacters(raw),
      let components = URLComponents(string: raw),
      components.scheme?.lowercased() == "https",
      components.user == nil, components.password == nil,
      components.percentEncodedUser == nil, components.percentEncodedPassword == nil,
      (components.port == nil || components.port == 443),
      let rawHost = components.host, !rawHost.isEmpty
    else {
      return nil
    }
    let host = rawHost.lowercased()
    let allowed = allowedSubframeHosts.contains(host) || host.hasSuffix(".gstatic.com")
    guard allowed, let url = components.url, url.scheme?.lowercased() == "https",
      url.host?.lowercased() == host, url.user == nil, url.password == nil,
      (url.port == nil || url.port == 443)
    else {
      return nil
    }
    return url
  }

  /// Validates that `raw` is an HTTPS URL on `music.youtube.com` or
  /// `accounts.google.com/ServiceLogin` (default/443 port, no userinfo).
  public static func isAllowedLoginStartURL(_ raw: String) -> URL? {
    guard let url = isAllowedLoginURL(raw) else {
      return nil
    }
    let host = url.host?.lowercased()
    if host == "music.youtube.com" {
      return url
    }
    if host == "accounts.google.com" && url.path == "/ServiceLogin" {
      return url
    }
    return nil
  }

  /// Validates that a Keychain secret key consists of 1..=128 ASCII `[A-Za-z0-9._-]` bytes.
  public static func isValidSecretKey(_ key: String) -> Bool {
    let utf8 = key.utf8
    guard !utf8.isEmpty, utf8.count <= maxSecretKeyBytes else {
      return false
    }
    return utf8.allSatisfy { byte in
      (byte >= 0x30 && byte <= 0x39) // 0-9
        || (byte >= 0x41 && byte <= 0x5A) // A-Z
        || (byte >= 0x61 && byte <= 0x7A) // a-z
        || byte == 0x2E // .
        || byte == 0x5F // _
        || byte == 0x2D // -
    }
  }

  /// Validates that a Keychain secret value is <= 16,384 UTF-8 bytes and contains no NUL bytes.
  public static func isValidSecretValue(_ value: String) -> Bool {
    let utf8 = value.utf8
    guard utf8.count <= maxSecretValueBytes else {
      return false
    }
    return !utf8.contains(0x00)
  }

  /// Validates a cookie name or value part (ASCII only, no control bytes).
  public static func isValidCookiePart(_ part: String) -> Bool {
    return part.utf8.allSatisfy { byte in
      byte >= 0x20 && byte < 0x7F
    }
  }

  /// Returns `true` when `cookies` contains at least one non-empty signing cookie
  /// and one non-empty identity cookie (fallback after settled-cookie polling expires).
  public static func hasCompleteSessionCookies(_ cookies: [CookiePair]) -> Bool {
    var hasSigning = false
    var hasIdentity = false
    for cookie in cookies {
      if cookie.value.isEmpty {
        continue
      }
      if authSigningCookieNames.contains(cookie.name) {
        hasSigning = true
      }
      if sessionIdentityCookieNames.contains(cookie.name) {
        hasIdentity = true
      }
      if hasSigning && hasIdentity {
        return true
      }
    }
    return false
  }

  /// Returns `true` when `cookies` contains at least one non-empty signing cookie,
  /// one non-empty identity cookie, and one non-empty settled-session cookie.
  public static func hasSettledSessionCookies(_ cookies: [CookiePair]) -> Bool {
    var hasSigning = false
    var hasIdentity = false
    var hasSettled = false
    for cookie in cookies {
      if cookie.value.isEmpty {
        continue
      }
      if authSigningCookieNames.contains(cookie.name) {
        hasSigning = true
      }
      if sessionIdentityCookieNames.contains(cookie.name) {
        hasIdentity = true
      }
      if settledSessionCookieNames.contains(cookie.name) {
        hasSettled = true
      }
      if hasSigning && hasIdentity && hasSettled {
        return true
      }
    }
    return false
  }

  /// Validates and sanitizes an export filename: rejects empty/whitespace-only names, `/`, `\`,
  /// `.` / `..`, ASCII control characters, and UTF-8 byte lengths exceeding 255 bytes.
  public static func sanitizeExportFilename(_ name: String) -> String? {
    guard !name.isEmpty else {
      return nil
    }
    for scalar in name.unicodeScalars {
      if scalar.value < 0x20 || scalar.value == 0x7F {
        return nil
      }
    }
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.utf8.count <= maxExportFilenameBytes else {
      return nil
    }
    if trimmed == "." || trimmed.contains("..") || trimmed.contains("/") || trimmed.contains("\\") {
      return nil
    }
    return trimmed
  }

  /// Validates an absolute local file path before inspecting or exporting it.
  public static func validateLocalSourceFilePath(_ raw: String) -> URL? {
    guard !raw.isEmpty, raw.utf8.count <= 4096 else {
      return nil
    }
    for scalar in raw.unicodeScalars {
      if scalar.value < 0x20 || scalar.value == 0x7F {
        return nil
      }
    }
    guard raw.hasPrefix("/") else {
      return nil
    }
    for segment in raw.split(separator: "/") where segment == ".." {
      return nil
    }
    return URL(fileURLWithPath: raw)
  }

  /// Checks whether an `HTTPCookie` domain applies to `targetHost` (e.g. `music.youtube.com`
  /// or `www.youtube.com`), honoring host-only cookies vs. `.youtube.com` domain cookies.
  public static func cookieDomainMatches(_ cookieDomain: String, targetHost: String) -> Bool {
    let normalizedDomain = cookieDomain.lowercased()
    let normalizedHost = targetHost.lowercased()
    guard !normalizedDomain.isEmpty, !normalizedHost.isEmpty else {
      return false
    }
    let hasLeadingDot = normalizedDomain.hasPrefix(".")
    let bareDomain = hasLeadingDot ? String(normalizedDomain.dropFirst()) : normalizedDomain
    guard !bareDomain.isEmpty else {
      return false
    }
    if normalizedHost == bareDomain {
      return true
    }
    if hasLeadingDot || bareDomain == "youtube.com" {
      return normalizedHost.hasSuffix("." + bareDomain)
    }
    return false
  }

  /// Filters an array of `HTTPCookie` records for a target host on root path `"/"`, respecting
  /// expiry and `isSecure` flags and preferring exact-host cookies over parent-domain cookies.
  public static func extractCookies(
    from cookies: [HTTPCookie],
    forHost targetHost: String,
    isHttps: Bool = true,
    now: Date = Date()
  ) -> [CookiePair] {
    let normalizedHost = targetHost.lowercased()
    var exactHostPairs: [CookiePair] = []
    var domainPairs: [CookiePair] = []

    for cookie in cookies {
      if let expires = cookie.expiresDate, expires <= now {
        continue
      }
      if cookie.isSecure && !isHttps {
        continue
      }
      let path = cookie.path
      if !path.isEmpty && path != "/" {
        continue
      }
      guard cookieDomainMatches(cookie.domain, targetHost: normalizedHost) else {
        continue
      }
      guard !cookie.name.isEmpty,
        isValidCookiePart(cookie.name),
        isValidCookiePart(cookie.value)
      else {
        continue
      }
      let pair = CookiePair(name: cookie.name, value: cookie.value)
      if cookie.domain.lowercased() == normalizedHost {
        exactHostPairs.append(pair)
      } else {
        domainPairs.append(pair)
      }
    }

    var seen = Set<String>()
    var result: [CookiePair] = []
    for pair in exactHostPairs + domainPairs {
      if seen.insert(pair.name).inserted {
        result.append(pair)
      }
    }
    return result
  }
}

// MARK: - Top-level Convenience Functions

public func isAllowedLoginURL(_ raw: String) -> URL? {
  KokisAuthValidation.isAllowedLoginURL(raw)
}

public func isAllowedLoginStartURL(_ raw: String) -> URL? {
  KokisAuthValidation.isAllowedLoginStartURL(raw)
}

public func isValidSecretKey(_ key: String) -> Bool {
  KokisAuthValidation.isValidSecretKey(key)
}

public func isValidSecretValue(_ value: String) -> Bool {
  KokisAuthValidation.isValidSecretValue(value)
}

public func hasSettledSessionCookies(_ cookies: [CookiePair]) -> Bool {
  KokisAuthValidation.hasSettledSessionCookies(cookies)
}

public func sanitizeExportFilename(_ name: String) -> String? {
  KokisAuthValidation.sanitizeExportFilename(name)
}

// MARK: - Shared Plugin Codable Models (100% camelCase parity with Rust `src/models.rs`)

public struct SecretKeyArgs: Codable, Equatable {
  public let key: String

  public init(key: String) {
    self.key = key
  }
}

public struct SecretWriteArgs: Codable, Equatable, CustomDebugStringConvertible, CustomStringConvertible {
  public let key: String
  public let value: String

  public init(key: String, value: String) {
    self.key = key
    self.value = value
  }

  public var debugDescription: String {
    "SecretWriteArgs(key: \"\(key)\", value: <redacted>)"
  }

  public var description: String {
    debugDescription
  }
}

public struct SecretReadResponse: Codable, Equatable, CustomDebugStringConvertible, CustomStringConvertible {
  public let value: String?

  public init(value: String?) {
    self.value = value
  }

  public var debugDescription: String {
    "SecretReadResponse(value: \(value == nil ? "nil" : "<redacted>"))"
  }

  public var description: String {
    debugDescription
  }
}

public struct BeginLoginArgs: Codable, Equatable {
  public let url: String

  public init(url: String) {
    self.url = url
  }
}

public struct CookiePair: Codable, Equatable, CustomDebugStringConvertible, CustomStringConvertible {
  public let name: String
  public let value: String

  public init(name: String, value: String) {
    self.name = name
    self.value = value
  }

  public var debugDescription: String {
    "CookiePair(name: \"\(name)\", value: <redacted>)"
  }

  public var description: String {
    debugDescription
  }
}

public struct ExtractedCookiesResponse: Codable, Equatable, CustomDebugStringConvertible, CustomStringConvertible {
  public let musicCookies: [CookiePair]
  public let youtubeCookies: [CookiePair]

  public init(musicCookies: [CookiePair], youtubeCookies: [CookiePair]) {
    self.musicCookies = musicCookies
    self.youtubeCookies = youtubeCookies
  }

  public var debugDescription: String {
    "ExtractedCookiesResponse(musicCookies: \(musicCookies.count), youtubeCookies: \(youtubeCookies.count))"
  }

  public var description: String {
    debugDescription
  }
}

public struct CloseLoginArgs: Codable, Equatable {
  public let clearCookies: Bool

  enum CodingKeys: String, CodingKey {
    case clearCookies
  }

  public init(clearCookies: Bool = false) {
    self.clearCookies = clearCookies
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.clearCookies = try container.decodeIfPresent(Bool.self, forKey: .clearCookies) ?? false
  }
}

public struct ExportFileArgs: Codable, Equatable {
  public let sourcePath: String
  public let suggestedName: String
  public let mimeType: String

  enum CodingKeys: String, CodingKey {
    case sourcePath
    case suggestedName
    case mimeType
  }

  public init(
    sourcePath: String,
    suggestedName: String,
    mimeType: String = "application/octet-stream"
  ) {
    self.sourcePath = sourcePath
    self.suggestedName = suggestedName
    self.mimeType = mimeType
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.sourcePath = try container.decode(String.self, forKey: .sourcePath)
    self.suggestedName = try container.decode(String.self, forKey: .suggestedName)
    self.mimeType =
      try container.decodeIfPresent(String.self, forKey: .mimeType) ?? "application/octet-stream"
  }
}

public struct ExportFileResponse: Codable, Equatable {
  public let exported: Bool
  public let displayPath: String?

  public init(exported: Bool, displayPath: String?) {
    self.exported = exported
    self.displayPath = displayPath
  }
}

public struct AckResponse: Codable, Equatable {
  public let ok: Bool

  public init(ok: Bool = true) {
    self.ok = ok
  }
}
