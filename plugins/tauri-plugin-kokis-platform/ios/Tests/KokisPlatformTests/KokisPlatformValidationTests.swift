import Foundation
import XCTest
#if canImport(UIKit) && canImport(WebKit)
import UIKit
import WebKit
#endif
@testable import tauri_plugin_kokis_platform

final class KokisPlatformValidationTests: XCTestCase {
  // MARK: - Haptic & Liquid Glass Style Validation

  func testValidHapticStyles() {
    let valid = ["selection", "light", "medium", "heavy", "success", "warning", "error"]
    XCTAssertEqual(validHapticStyles.count, 7)
    for style in valid {
      XCTAssertTrue(isValidHapticStyle(style), "Expected valid haptic style: \(style)")
    }

    let invalid = ["", "Selection", "soft", "rigid", "vibrate", "light\n", "none"]
    for style in invalid {
      XCTAssertFalse(isValidHapticStyle(style), "Expected invalid haptic style: \(style)")
    }
  }

  func testValidGlassStylesAndRequestBounds() {
    for style in ["regular", "clear", "off"] {
      XCTAssertTrue(isValidGlassStyle(style), "Expected valid glass style: \(style)")
      let validArgs = LiquidGlassArgs(enabled: true, style: style, bottomInsetPx: 144.0)
      XCTAssertNil(KokisPlatformValidation.validateGlassArgs(validArgs))
    }

    for invalidStyle in ["", "REGULAR", "ultra", "blur", "glass"] {
      XCTAssertFalse(isValidGlassStyle(invalidStyle))
      let args = LiquidGlassArgs(enabled: true, style: invalidStyle, bottomInsetPx: 100.0)
      XCTAssertEqual(
        KokisPlatformValidation.validateGlassArgs(args),
        .invalidGlassStyle(invalidStyle)
      )
    }

    let boundaryZero = LiquidGlassArgs(enabled: true, style: "regular", bottomInsetPx: 0.0)
    XCTAssertNil(KokisPlatformValidation.validateGlassArgs(boundaryZero))
    let boundaryMax = LiquidGlassArgs(enabled: true, style: "clear", bottomInsetPx: 400.0)
    XCTAssertNil(KokisPlatformValidation.validateGlassArgs(boundaryMax))

    for badInset in [-0.1, 400.1, Double.nan, Double.infinity, -Double.infinity] {
      let args = LiquidGlassArgs(enabled: true, style: "regular", bottomInsetPx: badInset)
      XCTAssertEqual(
        KokisPlatformValidation.validateGlassArgs(args),
        .invalidGlassBottomInset
      )
    }
  }

  // MARK: - Share URL Allowlist (Strictly Rejects googlevideo.com)

  func testAllowsExactThreeShareHostsOverHttps() {
    let allowed = [
      "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDCLAK5uy_abc",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://MUSIC.YOUTUBE.COM:443/watch?v=dQw4w9WgXcQ",
      "https://WWW.YOUTUBE.COM:443/playlist?list=PL12345"
    ]
    XCTAssertEqual(allowedShareHosts.count, 3)
    for candidate in allowed {
      XCTAssertNotNil(isAllowedShareURL(candidate), "Expected share URL allow for: \(candidate)")
    }
  }

  func testRejectsGooglevideoAndDisallowedShareUrls() {
    let rejected = [
      "",
      "https://googlevideo.com/videoplayback?id=secret",
      "https://rr1---sn-4g5e6nsz.googlevideo.com/videoplayback?expire=999999&sig=leak",
      "https://r2---sn-ab5l6nzy.googlevideo.com:443/videoplayback",
      "http://music.youtube.com/watch?v=dQw4w9WgXcQ",
      "http://youtu.be/dQw4w9WgXcQ",
      "https://youtube.com/watch?v=dQw4w9WgXcQ",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://music.youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
      "https://evil.example.com/watch?v=dQw4w9WgXcQ",
      "https://user:pass@music.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://user@youtu.be/dQw4w9WgXcQ",
      "https://@music.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://music.youtube.com:8443/watch?v=dQw4w9WgXcQ",
      "https://music.youtube.com/../escape",
      "https://music.youtube.com/watch?v=abc\r\nX-Injected: 1",
      "https://music.youtube.com/watch?v=abc\\evil",
      "https://music.youtube.com/watch?v=abc def",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://music.youtube.com/watch?v=" + String(repeating: "a", count: maxShareUrlBytes)
    ]
    for candidate in rejected {
      XCTAssertNil(isAllowedShareURL(candidate), "Expected share URL rejection for: \(candidate)")
    }
  }

  func testValidateShareTrackArgs() {
    let okArgs = ShareTrackArgs(
      title: "  Midnight City  ",
      artist: "  M83  ",
      url: "https://music.youtube.com/watch?v=dX3k_QDnzHE"
    )
    switch KokisPlatformValidation.validateShareTrackArgs(okArgs) {
    case let .success(validated):
      XCTAssertEqual(validated.title, "Midnight City")
      XCTAssertEqual(validated.artist, "M83")
      XCTAssertEqual(validated.url.host?.lowercased(), "music.youtube.com")
    case let .failure(error):
      XCTFail("Unexpected validation failure: \(error)")
    }

    let emptyArtistOk = ShareTrackArgs(
      title: "Instrumental",
      artist: "",
      url: "https://youtu.be/dX3k_QDnzHE"
    )
    if case .failure(let error) = KokisPlatformValidation.validateShareTrackArgs(emptyArtistOk) {
      XCTFail("Expected empty artist to be permitted, got: \(error)")
    }

    XCTAssertEqual(
      KokisPlatformValidation.validateShareTrackArgs(
        ShareTrackArgs(title: "   ", artist: "Artist", url: "https://youtu.be/abc")
      ),
      .failure(.invalidShareTitle)
    )
    XCTAssertEqual(
      KokisPlatformValidation.validateShareTrackArgs(
        ShareTrackArgs(title: "Song\nTitle", artist: "Artist", url: "https://youtu.be/abc")
      ),
      .failure(.invalidShareTitle)
    )
    XCTAssertEqual(
      KokisPlatformValidation.validateShareTrackArgs(
        ShareTrackArgs(
          title: String(repeating: "t", count: maxShareTextBytes + 1),
          artist: "Artist",
          url: "https://youtu.be/abc"
        )
      ),
      .failure(.invalidShareTitle)
    )
    XCTAssertEqual(
      KokisPlatformValidation.validateShareTrackArgs(
        ShareTrackArgs(
          title: String(repeating: "é", count: (maxShareTextBytes / 2) + 1),
          artist: "Artist",
          url: "https://youtu.be/abc"
        )
      ),
      .failure(.invalidShareTitle)
    )
    XCTAssertEqual(
      KokisPlatformValidation.validateShareTrackArgs(
        ShareTrackArgs(title: "Song", artist: "Bad\0Artist", url: "https://youtu.be/abc")
      ),
      .failure(.invalidShareArtist)
    )
    XCTAssertEqual(
      KokisPlatformValidation.validateShareTrackArgs(
        ShareTrackArgs(
          title: "Song",
          artist: "Artist",
          url: "https://rr3---sn-abc.googlevideo.com/videoplayback"
        )
      ),
      .failure(.invalidShareUrl)
    )
  }

  // MARK: - 9-Host Artwork Allowlist

  func testArtworkUrlExactNineHostAllowlist() {
    let hosts = [
      "lh3.googleusercontent.com",
      "i.ytimg.com",
      "is1-ssl.mzstatic.com",
      "is2-ssl.mzstatic.com",
      "is3-ssl.mzstatic.com",
      "is4-ssl.mzstatic.com",
      "is5-ssl.mzstatic.com",
      "cdn-images.dzcdn.net",
      "e-cdns-images.dzcdn.net"
    ]
    XCTAssertEqual(allowedArtworkHosts.count, 9)
    for host in hosts {
      let url = isAllowedArtworkURL("https://\(host)/cover/art.jpg")
      XCTAssertNotNil(url, "Expected artwork allow for host: \(host)")
      XCTAssertEqual(url?.host?.lowercased(), host)
    }

    let rejected: [String?] = [
      nil,
      "",
      "http://i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://evil.example.com/art.jpg",
      "https://is6-ssl.mzstatic.com/art.jpg",
      "https://rr1---sn-abc.googlevideo.com/art.jpg",
      "https://i.ytimg.com:8443/vi/abc/hqdefault.jpg",
      "https://user:pass@i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://@i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://i.ytimg.com?q=1",
      "https://i.ytimg.com/vi/abc/hqdefault.jpg#frag",
      "https://i.ytimg.com/vi/../secret.jpg",
      "https://i.ytimg.com/vi/%2e%2e/secret.jpg",
      "https://i.ytimg.com/vi/abc\r\n.jpg"
    ]
    for candidate in rejected {
      XCTAssertNil(isAllowedArtworkURL(candidate), "Expected artwork rejection for: \(String(describing: candidate))")
    }
  }

  // MARK: - Dynamic Type Clamping & Hex Colors

  func testDynamicTypeScaleClamping() {
    XCTAssertEqual(clampDynamicTypeScale(0.2), 0.75, accuracy: 0.0001)
    XCTAssertEqual(clampDynamicTypeScale(0.75), 0.75, accuracy: 0.0001)
    XCTAssertEqual(clampDynamicTypeScale(1.0), 1.0, accuracy: 0.0001)
    XCTAssertEqual(clampDynamicTypeScale(1.35), 1.35, accuracy: 0.0001)
    XCTAssertEqual(clampDynamicTypeScale(2.0), 2.0, accuracy: 0.0001)
    XCTAssertEqual(clampDynamicTypeScale(4.5), 2.0, accuracy: 0.0001)
    XCTAssertEqual(clampDynamicTypeScale(Float.nan), 1.0, accuracy: 0.0001)
    XCTAssertEqual(clampDynamicTypeScale(Float.infinity), 1.0, accuracy: 0.0001)
    XCTAssertEqual(clampDynamicTypeScale(-Float.infinity), 1.0, accuracy: 0.0001)
  }

  func testHexColorValidation() {
    XCTAssertTrue(KokisPlatformValidation.isValidHexColor("#6750a4"))
    XCTAssertTrue(KokisPlatformValidation.isValidHexColor("#ABCDEF"))
    XCTAssertTrue(KokisPlatformValidation.isValidHexColor("#000000"))

    for bad in ["", "6750a4", "#fff", "#1234567", "#12345g", "#12 456"] {
      XCTAssertFalse(KokisPlatformValidation.isValidHexColor(bad))
    }
  }

  // MARK: - Automotive IDs & Section Sanitization

  func testAutomotiveIdValidation() {
    XCTAssertTrue(isValidAutomotiveId("up_next"))
    XCTAssertTrue(isValidAutomotiveId("dQw4w9WgXcQ"))
    XCTAssertTrue(isValidAutomotiveId("PL-123_abc"))
    XCTAssertTrue(isValidAutomotiveId(String(repeating: "a", count: maxAutomotiveIdLength)))

    let rejected = [
      "",
      String(repeating: "a", count: maxAutomotiveIdLength + 1),
      "bad id",
      "bad/id",
      "bad:id",
      "../escape",
      "id\nnewline",
      "id🎵"
    ]
    for candidate in rejected {
      XCTAssertFalse(isValidAutomotiveId(candidate), "Expected automotive ID rejection for: \(candidate)")
    }
  }

  func testSanitizeAutomotiveSectionsBoundsAndFiltering() {
    // Build 10 sections (exceeds max 8) with 60 items in the first section (exceeds max 50).
    var manyItems: [AutomotiveItem] = [
      // Invalid ID -> dropped
      AutomotiveItem(id: "bad/id", title: "Dropped ID", subtitle: "Sub", kind: "track"),
      // Invalid kind -> dropped
      AutomotiveItem(id: "valid_id_1", title: "Dropped Kind", subtitle: "Sub", kind: "podcast"),
      // Control-char-only title -> dropped
      AutomotiveItem(id: "valid_id_2", title: "\r\n\t", subtitle: "Sub", kind: "track"),
      // Control chars stripped + disallowed artwork stripped
      AutomotiveItem(
        id: "clean_item",
        title: "  Song\nTitle\u{0007}  ",
        subtitle: "Artist\r\nName",
        kind: "track",
        artworkUrl: "https://evil.example.com/art.jpg"
      ),
      // Valid allowlisted artwork preserved
      AutomotiveItem(
        id: "art_item",
        title: String(repeating: "X", count: maxAutomotiveTextChars + 25),
        subtitle: "Album",
        kind: "album",
        artworkUrl: "https://lh3.googleusercontent.com/cover=w544-h544"
      )
    ]

    for index in 0..<60 {
      manyItems.append(
        AutomotiveItem(
          id: "track_\(index)",
          title: "Track \(index)",
          subtitle: "Artist \(index)",
          kind: "track",
          artworkUrl: "https://i.ytimg.com/vi/track_\(index)/hqdefault.jpg"
        )
      )
    }

    var rawSections: [AutomotiveSection] = [
      AutomotiveSection(id: "bad section", title: "Dropped", items: []),
      AutomotiveSection(id: "up_next", title: "  Up\nNext  ", items: manyItems),
      // Duplicate section ID -> dropped
      AutomotiveSection(id: "up_next", title: "Duplicate", items: [])
    ]
    for sectionIndex in 0..<10 {
      rawSections.append(
        AutomotiveSection(
          id: "section_\(sectionIndex)",
          title: "Section \(sectionIndex)",
          items: [
            AutomotiveItem(id: "pl_\(sectionIndex)", title: "Playlist \(sectionIndex)", subtitle: "", kind: "playlist")
          ]
        )
      )
    }

    let sanitized = sanitizeAutomotiveSections(rawSections)
    XCTAssertEqual(sanitized.count, maxAutomotiveSections)
    XCTAssertEqual(sanitized[0].id, "up_next")
    XCTAssertEqual(sanitized[0].title, "UpNext")
    XCTAssertEqual(sanitized[0].items.count, maxAutomotiveItemsPerSection)

    // Verify first retained item had control chars and disallowed artwork stripped.
    XCTAssertEqual(sanitized[0].items[0].id, "clean_item")
    XCTAssertEqual(sanitized[0].items[0].title, "SongTitle")
    XCTAssertEqual(sanitized[0].items[0].subtitle, "ArtistName")
    XCTAssertNil(sanitized[0].items[0].artworkUrl)

    // Verify second retained item had title capped and allowlisted artwork preserved.
    XCTAssertEqual(sanitized[0].items[1].id, "art_item")
    XCTAssertEqual(sanitized[0].items[1].title.count, maxAutomotiveTextChars)
    XCTAssertEqual(
      sanitized[0].items[1].artworkUrl,
      "https://lh3.googleusercontent.com/cover=w544-h544"
    )
  }

  func testCarPlayManagerStoresSanitizedSectionsAndDispatchesValidPlay() {
    let manager = KokisCarPlayManager()
    var played: [(String, String)] = []
    manager.onPlayItem = { id, kind in
      played.append((id, kind))
    }

    let result = manager.updateSections([
      AutomotiveSection(
        id: "playlists",
        title: "Playlists",
        items: [
          AutomotiveItem(id: "PL_good", title: "Focus", subtitle: "12 tracks", kind: "playlist"),
          AutomotiveItem(id: "bad/id", title: "Bad", subtitle: "", kind: "track")
        ]
      )
    ])
    XCTAssertEqual(result.count, 1)
    XCTAssertEqual(manager.currentSections().first?.items.count, 1)

    XCTAssertTrue(manager.triggerPlay(id: "PL_good", kind: "playlist"))
    XCTAssertFalse(manager.triggerPlay(id: "bad/id", kind: "track"))
    XCTAssertFalse(manager.triggerPlay(id: "PL_good", kind: "invalid"))
    XCTAssertEqual(played.count, 1)
    XCTAssertEqual(played[0].0, "PL_good")
    XCTAssertEqual(played[0].1, "playlist")
  }

  // MARK: - CamelCase Codable Parity Roundtrips

  func testCamelCaseCodableRoundtrips() throws {
    let encoder = JSONEncoder()
    let decoder = JSONDecoder()

    // 1. HapticArgs
    let haptic = HapticArgs(style: "selection")
    let hapticJson = String(decoding: try encoder.encode(haptic), as: UTF8.self)
    XCTAssertEqual(hapticJson, "{\"style\":\"selection\"}")
    XCTAssertEqual(try decoder.decode(HapticArgs.self, from: Data(hapticJson.utf8)), haptic)

    // 2. SystemAppearanceResponse (all 9 camelCase fields, explicit nulls on nil)
    let appearance = SystemAppearanceResponse(
      materialYouSeedHex: nil,
      materialYouPrimaryHex: nil,
      materialYouSecondaryHex: nil,
      materialYouTertiaryHex: nil,
      dynamicTypeScale: 1.25,
      reducedTransparency: false,
      reducedMotion: true,
      nativeGlassAvailable: true,
      darkMode: true
    )
    let appearanceJson = String(decoding: try encoder.encode(appearance), as: UTF8.self)
    for expectedKey in [
      "\"materialYouSeedHex\":null",
      "\"materialYouPrimaryHex\":null",
      "\"materialYouSecondaryHex\":null",
      "\"materialYouTertiaryHex\":null",
      "\"dynamicTypeScale\":1.25",
      "\"reducedTransparency\":false",
      "\"reducedMotion\":true",
      "\"nativeGlassAvailable\":true",
      "\"darkMode\":true"
    ] {
      XCTAssertTrue(
        appearanceJson.contains(expectedKey),
        "Missing expected key/value \(expectedKey) in \(appearanceJson)"
      )
    }
    XCTAssertEqual(
      try decoder.decode(SystemAppearanceResponse.self, from: Data(appearanceJson.utf8)),
      appearance
    )

    // 3. SystemBarStyleArgs
    let barArgs = SystemBarStyleArgs(darkIcons: true)
    let barJson = String(decoding: try encoder.encode(barArgs), as: UTF8.self)
    XCTAssertEqual(barJson, "{\"darkIcons\":true}")
    XCTAssertEqual(try decoder.decode(SystemBarStyleArgs.self, from: Data(barJson.utf8)), barArgs)

    // 4. LiquidGlassArgs & LiquidGlassResponse
    let glassArgs = LiquidGlassArgs(enabled: true, style: "regular", bottomInsetPx: 144.0)
    let glassArgsJson = String(decoding: try encoder.encode(glassArgs), as: UTF8.self)
    XCTAssertTrue(glassArgsJson.contains("\"enabled\":true"))
    XCTAssertTrue(glassArgsJson.contains("\"style\":\"regular\""))
    XCTAssertTrue(glassArgsJson.contains("\"bottomInsetPx\":144"))
    XCTAssertEqual(
      try decoder.decode(LiquidGlassArgs.self, from: Data(glassArgsJson.utf8)),
      glassArgs
    )

    let glassResp = LiquidGlassResponse(applied: true, nativeGlassAvailable: false)
    let glassRespJson = String(decoding: try encoder.encode(glassResp), as: UTF8.self)
    XCTAssertTrue(glassRespJson.contains("\"applied\":true"))
    XCTAssertTrue(glassRespJson.contains("\"nativeGlassAvailable\":false"))
    XCTAssertEqual(
      try decoder.decode(LiquidGlassResponse.self, from: Data(glassRespJson.utf8)),
      glassResp
    )

    // 5. CanGoBackArgs
    let backArgs = CanGoBackArgs(canGoBack: true)
    let backJson = String(decoding: try encoder.encode(backArgs), as: UTF8.self)
    XCTAssertEqual(backJson, "{\"canGoBack\":true}")
    XCTAssertEqual(try decoder.decode(CanGoBackArgs.self, from: Data(backJson.utf8)), backArgs)

    // 6. ShareTrackArgs & ShareTrackResponse
    let shareArgs = ShareTrackArgs(
      title: "Track Title",
      artist: "Track Artist",
      url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ"
    )
    let shareArgsJson = String(decoding: try encoder.encode(shareArgs), as: UTF8.self)
    XCTAssertEqual(
      try decoder.decode(ShareTrackArgs.self, from: Data(shareArgsJson.utf8)),
      shareArgs
    )
    let shareResp = ShareTrackResponse(shared: true)
    let shareRespJson = String(decoding: try encoder.encode(shareResp), as: UTF8.self)
    XCTAssertEqual(shareRespJson, "{\"shared\":true}")
    XCTAssertEqual(
      try decoder.decode(ShareTrackResponse.self, from: Data(shareRespJson.utf8)),
      shareResp
    )

    // 7. AutomotiveItem, AutomotiveSection, SyncAutomotiveLibraryArgs
    let syncArgs = SyncAutomotiveLibraryArgs(sections: [
      AutomotiveSection(
        id: "up_next",
        title: "Up Next",
        items: [
          AutomotiveItem(
            id: "dQw4w9WgXcQ",
            title: "Never Gonna Give You Up",
            subtitle: "Rick Astley",
            kind: "track",
            artworkUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
          )
        ]
      )
    ])
    let syncJson = String(decoding: try encoder.encode(syncArgs), as: UTF8.self)
    XCTAssertTrue(syncJson.contains("\"sections\""))
    XCTAssertTrue(syncJson.contains("\"artworkUrl\""))
    XCTAssertEqual(
      try decoder.decode(SyncAutomotiveLibraryArgs.self, from: Data(syncJson.utf8)),
      syncArgs
    )

    // 8. AckResponse
    let ackJson = String(decoding: try encoder.encode(AckResponse(ok: true)), as: UTF8.self)
    XCTAssertEqual(ackJson, "{\"ok\":true}")
    XCTAssertEqual(try decoder.decode(AckResponse.self, from: Data(ackJson.utf8)), AckResponse(ok: true))
  }

  #if canImport(UIKit) && canImport(WebKit)
  func testLiquidGlassBackdropKeepsOpaqueGroundAndReturnsAppliedFalse() {
    let container = UIView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let webView = WKWebView(frame: container.bounds)
    webView.isOpaque = false
    webView.backgroundColor = .clear
    webView.scrollView.backgroundColor = .clear
    container.addSubview(webView)

    let backdrop = KokisLiquidGlassBackdrop()
    backdrop.setPreferredColorScheme(darkIcons: false, webView: webView)
    XCTAssertTrue(webView.isOpaque)
    XCTAssertEqual(webView.backgroundColor, KokisLiquidGlassBackdrop.darkGroundColor)
    XCTAssertEqual(webView.scrollView.backgroundColor, KokisLiquidGlassBackdrop.darkGroundColor)

    let darkResponse = backdrop.configure(
      webView: webView,
      enabled: true,
      style: "regular",
      bottomInsetPx: 88.0
    )
    XCTAssertFalse(darkResponse.applied)
    XCTAssertEqual(container.subviews.count, 1)
    XCTAssertTrue(webView.isOpaque)
    XCTAssertEqual(webView.backgroundColor, KokisLiquidGlassBackdrop.darkGroundColor)

    backdrop.setPreferredColorScheme(darkIcons: true, webView: webView)
    XCTAssertTrue(webView.isOpaque)
    XCTAssertEqual(webView.backgroundColor, KokisLiquidGlassBackdrop.lightGroundColor)
    XCTAssertEqual(webView.scrollView.backgroundColor, KokisLiquidGlassBackdrop.lightGroundColor)

    var dr: CGFloat = 0, dg: CGFloat = 0, db: CGFloat = 0, da: CGFloat = 0
    XCTAssertTrue(KokisLiquidGlassBackdrop.darkGroundColor.getRed(&dr, green: &dg, blue: &db, alpha: &da))
    XCTAssertEqual(dr * 255.0, 19.0, accuracy: 0.01)
    XCTAssertEqual(dg * 255.0, 19.0, accuracy: 0.01)
    XCTAssertEqual(db * 255.0, 22.0, accuracy: 0.01)
    XCTAssertEqual(da, 1.0, accuracy: 0.001)

    var lr: CGFloat = 0, lg: CGFloat = 0, lb: CGFloat = 0, la: CGFloat = 0
    XCTAssertTrue(KokisLiquidGlassBackdrop.lightGroundColor.getRed(&lr, green: &lg, blue: &lb, alpha: &la))
    XCTAssertEqual(lr * 255.0, 242.0, accuracy: 0.01)
    XCTAssertEqual(lg * 255.0, 242.0, accuracy: 0.01)
    XCTAssertEqual(lb * 255.0, 247.0, accuracy: 0.01)
    XCTAssertEqual(la, 1.0, accuracy: 0.001)

    backdrop.teardown(webView: webView)
    XCTAssertTrue(webView.isOpaque)
    XCTAssertEqual(webView.backgroundColor, KokisLiquidGlassBackdrop.lightGroundColor)
  }
  #endif
}
