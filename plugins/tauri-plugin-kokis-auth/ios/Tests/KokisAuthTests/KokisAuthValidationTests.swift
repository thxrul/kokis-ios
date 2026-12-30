import Foundation
import XCTest
@testable import tauri_plugin_kokis_auth

final class KokisAuthValidationTests: XCTestCase {
  // MARK: - Login URL Allowlist

  func testAllowsExactThirteenLoginHostsOverHttps() {
    let hosts = [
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
    XCTAssertEqual(allowedLoginHosts.count, 13)
    for host in hosts {
      let url = isAllowedLoginURL("https://\(host)/ServiceLogin?continue=https%3A%2F%2Fmusic.youtube.com%2F")
      XCTAssertNotNil(url, "Expected allow for host: \(host)")
      XCTAssertEqual(url?.host?.lowercased(), host)
    }
    XCTAssertNotNil(isAllowedLoginURL("https://MUSIC.YOUTUBE.COM:443/library"))
    XCTAssertNotNil(KokisAuthValidation.isAllowedLoginURL("https://accounts.google.com:443/v3/signin"))
  }

  func testAllowsRegionalAccountsGoogleHosts() {
    let regionalUrls = [
      "https://accounts.google.de/ServiceLogin",
      "https://accounts.google.fr/v3/signin",
      "https://accounts.google.jp/InteractiveLogin",
      "https://accounts.google.co.uk/ServiceLogin",
      "https://accounts.google.co.jp/v3/signin",
      "https://accounts.google.co.in/ServiceLogin",
      "https://accounts.google.com.br/ServiceLogin",
      "https://accounts.google.com.au/v3/signin",
      "https://ACCOUNTS.GOOGLE.CO.UK:443/ServiceLogin"
    ]
    for candidate in regionalUrls {
      XCTAssertNotNil(isAllowedLoginURL(candidate), "Expected regional allow for: \(candidate)")
    }
  }

  func testRejectsDisallowedLoginUrls() {
    let rejected = [
      "",
      "http://music.youtube.com/",
      "http://accounts.google.com/ServiceLogin",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<h1>evil</h1>",
      "https://evil.example.com/",
      "https://music.youtube.com.evil.com/",
      "https://evil-youtube.com/",
      "https://accounts.google.evil.uk/",
      "https://accounts.google.co.uk.evil.com/",
      "https://accounts.google.12/",
      "https://accounts.google.c/",
      "https://accounts.google.com.usa/",
      "https://accounts.google./",
      "https://accounts.google.co./",
      "https://music.youtube.com./",
      "https://user:pass@music.youtube.com/",
      "https://user@accounts.google.com/",
      "https://@music.youtube.com/",
      "https://music.youtube.com:8443/",
      "https://accounts.google.com:80/",
      "https://music.youtube.com/\\evil.com",
      "https://music.youtube.com/\r\nX-Injected: 1",
      "https://music.youtube.com/\0",
      "https://music.youtube.com/ space"
    ]
    for candidate in rejected {
      XCTAssertNil(isAllowedLoginURL(candidate), "Expected rejection for: \(candidate)")
    }
  }

  // MARK: - Login Start URL

  func testLoginStartUrlAllowsMusicYoutubeAndGoogleServiceLogin() {
    XCTAssertNotNil(isAllowedLoginStartURL("https://music.youtube.com/"))
    XCTAssertNotNil(isAllowedLoginStartURL("https://music.youtube.com/library"))
    XCTAssertNotNil(isAllowedLoginStartURL("https://MUSIC.YOUTUBE.COM:443/"))
    XCTAssertNotNil(
      isAllowedLoginStartURL(
        "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26hl%3Den%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F"
      )
    )
    XCTAssertNotNil(isAllowedLoginStartURL("https://ACCOUNTS.GOOGLE.COM:443/ServiceLogin"))

    let rejected = [
      "",
      "http://music.youtube.com/",
      "http://accounts.google.com/ServiceLogin",
      "https://www.youtube.com/",
      "https://youtube.com/",
      "https://accounts.google.com/",
      "https://accounts.google.com/v3/signin",
      "https://accounts.google.co.uk/ServiceLogin",
      "https://user:pass@music.youtube.com/",
      "https://user:pass@accounts.google.com/ServiceLogin",
      "https://music.youtube.com:8443/"
    ]
    for candidate in rejected {
      XCTAssertNil(isAllowedLoginStartURL(candidate), "Expected start URL rejection for: \(candidate)")
    }
  }

  func testSubframeAllowlistAndCompleteCookies() {
    XCTAssertNotNil(KokisAuthValidation.isAllowedLoginSubframeURL("https://ssl.gstatic.com/accounts/ui/logo.png"))
    XCTAssertNotNil(KokisAuthValidation.isAllowedLoginSubframeURL("https://apis.google.com/js/api.js"))
    XCTAssertNotNil(KokisAuthValidation.isAllowedLoginSubframeURL("https://www.recaptcha.net/recaptcha/api.js"))
    XCTAssertNil(KokisAuthValidation.isAllowedLoginSubframeURL("https://evil.example.com/frame"))
    XCTAssertNil(KokisAuthValidation.isAllowedLoginSubframeURL("http://ssl.gstatic.com/x"))

    XCTAssertTrue(
      KokisAuthValidation.hasCompleteSessionCookies([
        CookiePair(name: "SAPISID", value: "sig"),
        CookiePair(name: "SID", value: "id")
      ])
    )
    XCTAssertFalse(
      KokisAuthValidation.hasCompleteSessionCookies([
        CookiePair(name: "SAPISID", value: "sig")
      ])
    )
  }

  // MARK: - Secret Key & Value Validation

  func testSecretKeyValidation() {
    XCTAssertTrue(isValidSecretKey("a"))
    XCTAssertTrue(isValidSecretKey("music_session"))
    XCTAssertTrue(isValidSecretKey("com.thxrul.kokis-token_01"))
    XCTAssertTrue(isValidSecretKey(String(repeating: "k", count: maxSecretKeyBytes)))

    let rejected = [
      "",
      String(repeating: "k", count: maxSecretKeyBytes + 1),
      "bad key",
      "bad/key",
      "bad\\key",
      "bad:key",
      "bad\0key",
      "bad\nkey",
      "key🔥"
    ]
    for key in rejected {
      XCTAssertFalse(isValidSecretKey(key), "Expected secret key rejection for: \(key)")
    }
  }

  func testSecretValueValidation() {
    XCTAssertTrue(isValidSecretValue(""))
    XCTAssertTrue(isValidSecretValue("SAPISID=fixture; SID=fixture; LOGIN_INFO=fixture"))
    XCTAssertTrue(isValidSecretValue(String(repeating: "v", count: maxSecretValueBytes)))

    XCTAssertFalse(isValidSecretValue(String(repeating: "v", count: maxSecretValueBytes + 1)))
    XCTAssertFalse(isValidSecretValue("prefix\0suffix"))
    // Multi-byte UTF-8 string whose byte length exceeds 16,384 bytes even though character count is smaller.
    let multiByteTooLong = String(repeating: "é", count: (maxSecretValueBytes / 2) + 1)
    XCTAssertFalse(isValidSecretValue(multiByteTooLong))
  }

  // MARK: - Settled Session Cookies

  func testSettledSessionCookieDetection() {
    XCTAssertTrue(
      hasSettledSessionCookies([
        CookiePair(name: "SAPISID", value: "sig"),
        CookiePair(name: "SID", value: "id"),
        CookiePair(name: "LOGIN_INFO", value: "settled")
      ])
    )
    XCTAssertTrue(
      hasSettledSessionCookies([
        CookiePair(name: "__Secure-3PAPISID", value: "sig3p"),
        CookiePair(name: "__Secure-3PSID", value: "id3p"),
        CookiePair(name: "__Secure-3PSIDTS", value: "ts3p")
      ])
    )
    XCTAssertTrue(
      hasSettledSessionCookies([
        CookiePair(name: "__Secure-1PAPISID", value: "sig1p"),
        CookiePair(name: "__Secure-1PSID", value: "id1p"),
        CookiePair(name: "SIDCC", value: "cc")
      ])
    )
    XCTAssertTrue(
      hasSettledSessionCookies([
        CookiePair(name: "SAPISID", value: "sig"),
        CookiePair(name: "SID", value: "id"),
        CookiePair(name: "__Secure-1PSIDTS", value: "ts1p")
      ])
    )

    // Missing any required category or empty value must return false.
    XCTAssertFalse(hasSettledSessionCookies([]))
    XCTAssertFalse(
      hasSettledSessionCookies([
        CookiePair(name: "SAPISID", value: "sig"),
        CookiePair(name: "SID", value: "id")
      ])
    )
    XCTAssertFalse(
      hasSettledSessionCookies([
        CookiePair(name: "SAPISID", value: "sig"),
        CookiePair(name: "LOGIN_INFO", value: "settled")
      ])
    )
    XCTAssertFalse(
      hasSettledSessionCookies([
        CookiePair(name: "SID", value: "id"),
        CookiePair(name: "LOGIN_INFO", value: "settled")
      ])
    )
    XCTAssertFalse(
      hasSettledSessionCookies([
        CookiePair(name: "SAPISID", value: ""),
        CookiePair(name: "SID", value: "id"),
        CookiePair(name: "LOGIN_INFO", value: "settled")
      ])
    )
  }

  // MARK: - HTTPCookie Filtering

  func testExtractCookiesRespectsDomainExpiryPathAndSecureFlags() throws {
    let now = Date()
    let future = now.addingTimeInterval(3600)
    let past = now.addingTimeInterval(-3600)

    func makeCookie(
      name: String,
      value: String,
      domain: String,
      path: String = "/",
      expires: Date? = future,
      secure: Bool = true
    ) throws -> HTTPCookie {
      var props: [HTTPCookiePropertyKey: Any] = [
        .name: name,
        .value: value,
        .domain: domain,
        .path: path
      ]
      if let expires = expires {
        props[.expires] = expires
      }
      if secure {
        props[.secure] = "TRUE"
      }
      return try XCTUnwrap(HTTPCookie(properties: props))
    }

    let cookies: [HTTPCookie] = try [
      makeCookie(name: "SAPISID", value: "shared_sig", domain: ".youtube.com"),
      makeCookie(name: "PREF", value: "music_pref", domain: "music.youtube.com"),
      makeCookie(name: "PREF", value: "root_pref", domain: ".youtube.com"),
      makeCookie(name: "WWW_ONLY", value: "www_val", domain: "www.youtube.com"),
      makeCookie(name: "EXPIRED", value: "stale", domain: ".youtube.com", expires: past),
      makeCookie(name: "SCOPED", value: "subpath", domain: ".youtube.com", path: "/accounts"),
      makeCookie(name: "GOOGLE_ONLY", value: "gval", domain: ".google.com"),
      makeCookie(name: "EVIL", value: "bad", domain: ".evil-youtube.com")
    ]

    let music = KokisAuthValidation.extractCookies(
      from: cookies,
      forHost: "music.youtube.com",
      isHttps: true,
      now: now
    )
    let musicMap = Dictionary(uniqueKeysWithValues: music.map { ($0.name, $0.value) })
    XCTAssertEqual(musicMap["SAPISID"], "shared_sig")
    XCTAssertEqual(musicMap["PREF"], "music_pref")
    XCTAssertNil(musicMap["WWW_ONLY"])
    XCTAssertNil(musicMap["EXPIRED"])
    XCTAssertNil(musicMap["SCOPED"])
    XCTAssertNil(musicMap["GOOGLE_ONLY"])
    XCTAssertNil(musicMap["EVIL"])

    let youtube = KokisAuthValidation.extractCookies(
      from: cookies,
      forHost: "www.youtube.com",
      isHttps: true,
      now: now
    )
    let youtubeMap = Dictionary(uniqueKeysWithValues: youtube.map { ($0.name, $0.value) })
    XCTAssertEqual(youtubeMap["SAPISID"], "shared_sig")
    XCTAssertEqual(youtubeMap["PREF"], "root_pref")
    XCTAssertEqual(youtubeMap["WWW_ONLY"], "www_val")
    XCTAssertNil(youtubeMap["EXPIRED"])
  }

  // MARK: - Export Filename Sanitization

  func testSanitizeExportFilename() {
    XCTAssertEqual(sanitizeExportFilename("Artist - Song.m4a"), "Artist - Song.m4a")
    XCTAssertEqual(sanitizeExportFilename("日本語タイトル.opus"), "日本語タイトル.opus")
    let maxName = String(repeating: "a", count: maxExportFilenameBytes)
    XCTAssertEqual(sanitizeExportFilename(maxName), maxName)

    let rejected = [
      "",
      "   ",
      ".",
      "..",
      "../escape.m4a",
      "dir/song.m4a",
      "dir\\song.m4a",
      "weird..name.m4a",
      "song\n.m4a",
      "song\r.m4a",
      "song\0.m4a",
      "song\u{7F}.m4a",
      String(repeating: "a", count: maxExportFilenameBytes + 1)
    ]
    for candidate in rejected {
      XCTAssertNil(sanitizeExportFilename(candidate), "Expected filename rejection for: \(candidate)")
    }
  }

  // MARK: - CamelCase Codable Parity & Debug Redaction

  func testCamelCaseCodableParityAndSecretRedaction() throws {
    let encoder = JSONEncoder()
    let decoder = JSONDecoder()

    // SecretWriteArgs
    let secretValue = "SUPER_SECRET_TOKEN_VALUE_12345"
    let writeArgs = SecretWriteArgs(key: "music_session", value: secretValue)
    let writeJson = String(decoding: try encoder.encode(writeArgs), as: UTF8.self)
    XCTAssertTrue(writeJson.contains("\"key\":\"music_session\""))
    XCTAssertTrue(writeJson.contains("\"value\":\"\(secretValue)\""))
    XCTAssertEqual(try decoder.decode(SecretWriteArgs.self, from: Data(writeJson.utf8)), writeArgs)
    XCTAssertFalse(String(reflecting: writeArgs).contains(secretValue))
    XCTAssertFalse(String(describing: writeArgs).contains(secretValue))

    // SecretReadResponse
    let readResp = SecretReadResponse(value: secretValue)
    let readJson = String(decoding: try encoder.encode(readResp), as: UTF8.self)
    XCTAssertEqual(try decoder.decode(SecretReadResponse.self, from: Data(readJson.utf8)), readResp)
    XCTAssertFalse(String(reflecting: readResp).contains(secretValue))
    XCTAssertFalse(String(describing: readResp).contains(secretValue))

    let nilRead = try decoder.decode(SecretReadResponse.self, from: Data("{}".utf8))
    XCTAssertNil(nilRead.value)
    XCTAssertTrue(String(reflecting: nilRead).contains("nil"))

    // CookiePair & ExtractedCookiesResponse
    let cookieSecret = "RAW_SAPISID_COOKIE_SECRET_999"
    let pair = CookiePair(name: "SAPISID", value: cookieSecret)
    XCTAssertFalse(String(reflecting: pair).contains(cookieSecret))
    XCTAssertFalse(String(describing: pair).contains(cookieSecret))

    let extracted = ExtractedCookiesResponse(
      musicCookies: [pair],
      youtubeCookies: [CookiePair(name: "SID", value: "RAW_SID_SECRET_888")]
    )
    let extractedJson = String(decoding: try encoder.encode(extracted), as: UTF8.self)
    XCTAssertTrue(extractedJson.contains("\"musicCookies\""))
    XCTAssertTrue(extractedJson.contains("\"youtubeCookies\""))
    XCTAssertEqual(
      try decoder.decode(ExtractedCookiesResponse.self, from: Data(extractedJson.utf8)),
      extracted
    )
    XCTAssertFalse(String(reflecting: extracted).contains(cookieSecret))
    XCTAssertFalse(String(reflecting: extracted).contains("RAW_SID_SECRET_888"))
    XCTAssertFalse(String(describing: extracted).contains(cookieSecret))

    // CloseLoginArgs (with explicit field and default-when-omitted)
    let closeExplicit = try decoder.decode(CloseLoginArgs.self, from: Data("{\"clearCookies\":true}".utf8))
    XCTAssertTrue(closeExplicit.clearCookies)
    let closeDefault = try decoder.decode(CloseLoginArgs.self, from: Data("{}".utf8))
    XCTAssertFalse(closeDefault.clearCookies)

    // ExportFileArgs & ExportFileResponse
    let exportJson = """
    {"sourcePath":"/tmp/track.m4a","suggestedName":"Track.m4a","mimeType":"audio/mp4"}
    """
    let exportArgs = try decoder.decode(ExportFileArgs.self, from: Data(exportJson.utf8))
    XCTAssertEqual(exportArgs.sourcePath, "/tmp/track.m4a")
    XCTAssertEqual(exportArgs.suggestedName, "Track.m4a")
    XCTAssertEqual(exportArgs.mimeType, "audio/mp4")

    let exportResp = ExportFileResponse(exported: true, displayPath: "Files/Kokis Mobile/Track.m4a")
    let exportRespJson = String(decoding: try encoder.encode(exportResp), as: UTF8.self)
    XCTAssertTrue(exportRespJson.contains("\"exported\":true"))
    XCTAssertTrue(exportRespJson.contains("\"displayPath\":\"Files\\/Kokis Mobile\\/Track.m4a\"") || exportRespJson.contains("\"displayPath\":\"Files/Kokis Mobile/Track.m4a\""))
    XCTAssertEqual(
      try decoder.decode(ExportFileResponse.self, from: Data(exportRespJson.utf8)),
      exportResp
    )

    // AckResponse
    let ackJson = String(decoding: try encoder.encode(AckResponse(ok: true)), as: UTF8.self)
    XCTAssertEqual(ackJson, "{\"ok\":true}")
  }
}
