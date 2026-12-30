import Foundation

/// 10-band graphic EQ center frequencies in Hz, matching Rust `EQ_FREQUENCIES_HZ` and Android.
public let eqCenterFrequenciesHz: [Float] = [
  31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000
]

public let eqBandCount: Int = 10
public let eqMinDb: Float = -12.0
public let eqMaxDb: Float = 12.0
public let tempoMin: Double = 0.5
public let tempoMax: Double = 2.0
public let pitchMin: Double = 0.5
public let pitchMax: Double = 2.0
public let volumeMin: Double = 0.0
public let volumeMax: Double = 100.0

/// Exact 9-host HTTPS allowlist for remote track artwork loading.
public let allowedArtworkHosts: Set<String> = [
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

private let maxUrlLength = 2048

/// Checks whether a string contains ASCII control characters, whitespace, or backslashes.
private func hasDisallowedUrlCharacters(_ raw: String) -> Bool {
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

/// Checks whether a URL path (raw percent-encoded or decoded) attempts directory traversal
/// or contains disallowed encoded separators/null bytes.
private func hasPathTraversal(_ percentEncodedPath: String, decodedPath: String) -> Bool {
  let lowerEncoded = percentEncodedPath.lowercased()
  if lowerEncoded.contains("..")
    || lowerEncoded.contains("//")
    || lowerEncoded.contains("\\")
    || lowerEncoded.contains("%2e")
    || lowerEncoded.contains("%2f")
    || lowerEncoded.contains("%5c")
    || lowerEncoded.contains("%00")
  {
    return true
  }
  if decodedPath.contains("..") || decodedPath.contains("\\") || decodedPath.contains("\0") {
    return true
  }
  return false
}

/// Strictly validates that `raw` is an authenticated localhost loopback stream URL served by
/// Rust's `LoopbackStreamProxy`: `http://127.0.0.1:<port>/stream/<token>/<seq>`.
///
/// Rejects non-loopback hosts, `https` or other schemes, userinfo (`user:pass@`),
/// control characters, query/fragment components, and path traversal.
public func isAllowedLoopbackURL(_ raw: String) -> URL? {
  guard !raw.isEmpty, raw.count <= maxUrlLength else {
    return nil
  }
  guard !hasDisallowedUrlCharacters(raw) else {
    return nil
  }
  // Require exact canonical loopback prefix before parsing to defeat IPv4 normalization quirks.
  guard raw.lowercased().hasPrefix("http://127.0.0.1:") else {
    return nil
  }
  guard let components = URLComponents(string: raw) else {
    return nil
  }
  guard components.scheme?.lowercased() == "http" else {
    return nil
  }
  guard components.user == nil && components.password == nil else {
    return nil
  }
  guard components.host == "127.0.0.1" else {
    return nil
  }
  guard let port = components.port, port >= 1 && port <= 65535 else {
    return nil
  }
  guard components.query == nil && components.fragment == nil else {
    return nil
  }

  let encodedPath = components.percentEncodedPath
  let decodedPath = components.path
  guard encodedPath.hasPrefix("/stream/"), decodedPath.hasPrefix("/stream/") else {
    return nil
  }
  guard !hasPathTraversal(encodedPath, decodedPath: decodedPath) else {
    return nil
  }

  let suffix = String(decodedPath.dropFirst("/stream/".count))
  guard !suffix.isEmpty else {
    return nil
  }
  let segments = suffix.split(separator: "/", omittingEmptySubsequences: false)
  guard !segments.isEmpty else {
    return nil
  }
  let allowedExtensions: Set<String> = ["m4a", "mp4", "aac", "mp3", "webm", "ogg"]
  let lastIndex = segments.count - 1
  for (index, segment) in segments.enumerated() {
    if segment.isEmpty || segment == "." || segment == ".." {
      return nil
    }
    let stem: Substring
    if index == lastIndex, let dotIndex = segment.firstIndex(of: ".") {
      let extStart = segment.index(after: dotIndex)
      let ext = String(segment[extStart...])
      if ext.contains(".") || !allowedExtensions.contains(ext) {
        return nil
      }
      stem = segment[..<dotIndex]
    } else {
      stem = segment
    }
    if stem.isEmpty {
      return nil
    }
    for scalar in stem.unicodeScalars {
      let ok =
        (scalar.value >= 0x30 && scalar.value <= 0x39) // 0-9
        || (scalar.value >= 0x41 && scalar.value <= 0x5A) // A-Z
        || (scalar.value >= 0x61 && scalar.value <= 0x7A) // a-z
        || scalar == "-" || scalar == "_"
      if !ok {
        return nil
      }
    }
  }

  guard let url = components.url,
    url.scheme?.lowercased() == "http",
    url.host == "127.0.0.1",
    url.port == port
  else {
    return nil
  }
  return url
}

/// Strictly validates an artwork URL against the exact 9-host HTTPS allowlist.
public func isAllowedArtworkURL(_ raw: String?) -> URL? {
  guard let raw = raw, !raw.isEmpty, raw.count <= maxUrlLength else {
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
  guard components.user == nil && components.password == nil else {
    return nil
  }
  if let port = components.port, port != 443 {
    return nil
  }
  guard let host = components.host?.lowercased(), allowedArtworkHosts.contains(host) else {
    return nil
  }
  guard !hasPathTraversal(components.percentEncodedPath, decodedPath: components.path) else {
    return nil
  }
  guard let url = components.url,
    url.scheme?.lowercased() == "https",
    url.host?.lowercased() == host
  else {
    return nil
  }
  return url
}

/// Validates a local filesystem path syntax before opening it with `AVURLAsset`.
public func validateLocalFilePath(_ raw: String) -> URL? {
  guard !raw.isEmpty, raw.count <= 4096 else {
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
  let segments = raw.split(separator: "/")
  for segment in segments {
    if segment == ".." {
      return nil
    }
  }
  return URL(fileURLWithPath: raw)
}

/// Sanitizes EQ band gains into exactly 10 finite values clamped to `-12.0...12.0` dB.
public func sanitizeEqBands(_ bands: [Float]) -> [Float] {
  var result = [Float](repeating: 0.0, count: eqBandCount)
  let count = min(bands.count, eqBandCount)
  for index in 0..<count {
    let value = bands[index]
    if value.isFinite {
      result[index] = min(eqMaxDb, max(eqMinDb, value))
    } else {
      result[index] = 0.0
    }
  }
  return result
}

/// Clamps tempo to `0.5...2.0`, defaulting non-finite inputs to `1.0`.
public func clampTempo(_ value: Double) -> Double {
  guard value.isFinite else { return 1.0 }
  return min(tempoMax, max(tempoMin, value))
}

/// Clamps pitch to `0.5...2.0`, defaulting non-finite inputs to `1.0`.
public func clampPitch(_ value: Double) -> Double {
  guard value.isFinite else { return 1.0 }
  return min(pitchMax, max(pitchMin, value))
}

/// Clamps volume percentage to `0.0...100.0`, defaulting non-finite inputs to `100.0`.
public func clampVolume(_ value: Double) -> Double {
  guard value.isFinite else { return 100.0 }
  return min(volumeMax, max(volumeMin, value))
}

// MARK: - Shared Plugin Codable Models (100% camelCase parity with Rust `src/models.rs`)

public struct NowPlayingMetadata: Codable, Equatable {
  public let id: String
  public let title: String
  public let artist: String
  public let album: String?
  public let artworkUrl: String?
  public let durationSeconds: Double?

  public init(
    id: String,
    title: String,
    artist: String,
    album: String? = nil,
    artworkUrl: String? = nil,
    durationSeconds: Double? = nil
  ) {
    self.id = id
    self.title = title
    self.artist = artist
    self.album = album
    self.artworkUrl = artworkUrl
    self.durationSeconds = durationSeconds
  }
}

public struct LoadUrlArgs: Decodable, Equatable {
  public let url: String
  public let metadata: NowPlayingMetadata?
  public let startPaused: Bool

  enum CodingKeys: String, CodingKey {
    case url
    case metadata
    case startPaused
  }

  public init(url: String, metadata: NowPlayingMetadata? = nil, startPaused: Bool = false) {
    self.url = url
    self.metadata = metadata
    self.startPaused = startPaused
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.url = try container.decode(String.self, forKey: .url)
    self.metadata = try container.decodeIfPresent(NowPlayingMetadata.self, forKey: .metadata)
    self.startPaused = try container.decodeIfPresent(Bool.self, forKey: .startPaused) ?? false
  }
}

public struct LoadFileArgs: Decodable, Equatable {
  public let path: String
  public let metadata: NowPlayingMetadata?
  public let startPaused: Bool

  enum CodingKeys: String, CodingKey {
    case path
    case metadata
    case startPaused
  }

  public init(path: String, metadata: NowPlayingMetadata? = nil, startPaused: Bool = false) {
    self.path = path
    self.metadata = metadata
    self.startPaused = startPaused
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.path = try container.decode(String.self, forKey: .path)
    self.metadata = try container.decodeIfPresent(NowPlayingMetadata.self, forKey: .metadata)
    self.startPaused = try container.decodeIfPresent(Bool.self, forKey: .startPaused) ?? false
  }
}

public struct UpdateMetadataArgs: Decodable, Equatable {
  public let metadata: NowPlayingMetadata

  public init(metadata: NowPlayingMetadata) {
    self.metadata = metadata
  }
}

public struct PauseArgs: Decodable, Equatable {
  public let paused: Bool

  public init(paused: Bool) {
    self.paused = paused
  }
}

public struct SeekArgs: Decodable, Equatable {
  public let seconds: Double

  public init(seconds: Double) {
    self.seconds = seconds
  }
}

public struct VolumeArgs: Decodable, Equatable {
  public let volume: Double

  public init(volume: Double) {
    self.volume = volume
  }
}

public struct MuteArgs: Decodable, Equatable {
  public let muted: Bool

  public init(muted: Bool) {
    self.muted = muted
  }
}

public struct ApplyFxArgs: Codable, Equatable {
  public let eqEnabled: Bool
  public let eqPreset: String
  public let eqBands: [Float]
  public let tempo: Double
  public let pitch: Double
  public let normalize: Bool
  public let skipSilence: Bool
  public let gapless: Bool

  enum CodingKeys: String, CodingKey {
    case eqEnabled
    case eqPreset
    case eqBands
    case tempo
    case pitch
    case normalize
    case skipSilence
    case gapless
  }

  public init(
    eqEnabled: Bool = false,
    eqPreset: String = "flat",
    eqBands: [Float] = [Float](repeating: 0.0, count: eqBandCount),
    tempo: Double = 1.0,
    pitch: Double = 1.0,
    normalize: Bool = false,
    skipSilence: Bool = false,
    gapless: Bool = true
  ) {
    self.eqEnabled = eqEnabled
    self.eqPreset = eqPreset
    self.eqBands = sanitizeEqBands(eqBands)
    self.tempo = clampTempo(tempo)
    self.pitch = clampPitch(pitch)
    self.normalize = normalize
    self.skipSilence = skipSilence
    self.gapless = gapless
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    self.eqEnabled = try container.decodeIfPresent(Bool.self, forKey: .eqEnabled) ?? false
    self.eqPreset = try container.decodeIfPresent(String.self, forKey: .eqPreset) ?? "flat"
    let rawBands = try container.decodeIfPresent([Float].self, forKey: .eqBands) ?? []
    self.eqBands = sanitizeEqBands(rawBands)
    self.tempo = clampTempo(try container.decodeIfPresent(Double.self, forKey: .tempo) ?? 1.0)
    self.pitch = clampPitch(try container.decodeIfPresent(Double.self, forKey: .pitch) ?? 1.0)
    self.normalize = try container.decodeIfPresent(Bool.self, forKey: .normalize) ?? false
    self.skipSilence = try container.decodeIfPresent(Bool.self, forKey: .skipSilence) ?? false
    self.gapless = try container.decodeIfPresent(Bool.self, forKey: .gapless) ?? true
  }
}

public struct NativeSnapshot: Codable, Equatable {
  public let positionSeconds: Double?
  public let durationSeconds: Double?
  public let paused: Bool
  public let audioOutput: String
  public let eofReached: Bool
  public let muted: Bool
  public let volume: Double
  public let streamError: String?

  public init(
    positionSeconds: Double?,
    durationSeconds: Double?,
    paused: Bool,
    audioOutput: String = "ios-avplayer",
    eofReached: Bool,
    muted: Bool,
    volume: Double,
    streamError: String?
  ) {
    if let pos = positionSeconds, pos.isFinite, pos >= 0 {
      self.positionSeconds = pos
    } else {
      self.positionSeconds = nil
    }
    if let dur = durationSeconds, dur.isFinite, dur > 0 {
      self.durationSeconds = dur
    } else {
      self.durationSeconds = nil
    }
    self.paused = paused
    self.audioOutput = audioOutput
    self.eofReached = eofReached
    self.muted = muted
    self.volume = clampVolume(volume)
    self.streamError = streamError
  }
}

public struct AckResponse: Codable, Equatable {
  public let ok: Bool

  public init(ok: Bool = true) {
    self.ok = ok
  }
}
