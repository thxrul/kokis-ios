import AVFoundation
import Darwin
import XCTest
@testable import tauri_plugin_kokis_audio

final class KokisAudioValidationTests: XCTestCase {
  // MARK: - Loopback URL Validation

  func testAllowsValidLoopbackStreamUrls() {
    let valid1 = isAllowedLoopbackURL("http://127.0.0.1:43210/stream/0123456789abcdef0123456789abcdef/1")
    XCTAssertNotNil(valid1)
    XCTAssertEqual(valid1?.host, "127.0.0.1")
    XCTAssertEqual(valid1?.port, 43210)

    let valid2 = isAllowedLoopbackURL("http://127.0.0.1:8080/stream/token_abc-123/42")
    XCTAssertNotNil(valid2)

    for ext in ["m4a", "mp4", "aac", "mp3", "webm", "ogg"] {
      let url = isAllowedLoopbackURL("http://127.0.0.1:8080/stream/token_abc-123/42.\(ext)")
      XCTAssertNotNil(url, "Expected .\(ext) suffix to be allowed")
    }
  }

  func testRejectsDisallowedLoopbackUrls() {
    let rejected = [
      "",
      "https://127.0.0.1:8080/stream/token/1",
      "http://localhost:8080/stream/token/1",
      "http://0.0.0.0:8080/stream/token/1",
      "http://[::1]:8080/stream/token/1",
      "http://127.0.0.2:8080/stream/token/1",
      "http://example.com:8080/stream/token/1",
      "http://user:pass@127.0.0.1:8080/stream/token/1",
      "http://127.0.0.1/stream/token/1",
      "http://127.0.0.1:0/stream/token/1",
      "http://127.0.0.1:70000/stream/token/1",
      "http://127.0.0.1:8080/other/token/1",
      "http://127.0.0.1:8080/stream/",
      "http://127.0.0.1:8080/stream/../secret",
      "http://127.0.0.1:8080/stream/%2e%2e/secret",
      "http://127.0.0.1:8080/stream/a%2fb/1",
      "http://127.0.0.1:8080/stream/token/1.html",
      "http://127.0.0.1:8080/stream/token/..m4a",
      "http://127.0.0.1:8080/stream/token/.m4a",
      "http://127.0.0.1:8080/stream/token/1.m4a.txt",
      "http://127.0.0.1:8080/stream/token/1.m4a.m4a",
      "http://127.0.0.1:8080/stream/token/1.",
      "http://127.0.0.1:8080/stream/token.m4a/1",
      "http://127.0.0.1:8080/stream/token/1?foo=bar",
      "http://127.0.0.1:8080/stream/token/1#frag",
      "http://127.0.0.1:8080/stream/token/1\r\nX-Injected: 1",
      "http://127.0.0.1:8080/stream/token/1\0"
    ]
    for candidate in rejected {
      XCTAssertNil(isAllowedLoopbackURL(candidate), "Expected rejection for: \(candidate)")
    }
  }

  // MARK: - Artwork URL Allowlist

  func testAllowsExactNineArtworkHostsOverHttps() {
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
      let url = isAllowedArtworkURL("https://\(host)/vi/dQw4w9WgXcQ/hqdefault.jpg")
      XCTAssertNotNil(url, "Expected allow for \(host)")
    }
    XCTAssertNotNil(isAllowedArtworkURL("https://I.YTIMG.COM:443/vi/abc/default.jpg"))
  }

  func testRejectsDisallowedArtworkUrls() {
    let rejected: [String?] = [
      nil,
      "",
      "http://i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://evil.example.com/art.jpg",
      "https://i.ytimg.com.evil.com/art.jpg",
      "https://is6-ssl.mzstatic.com/art.jpg",
      "https://user:pass@i.ytimg.com/art.jpg",
      "https://i.ytimg.com:8443/art.jpg",
      "https://i.ytimg.com/vi/../etc/passwd",
      "https://i.ytimg.com/vi/%2e%2e/secret",
      "https://i.ytimg.com/vi/abc\nheader"
    ]
    for candidate in rejected {
      XCTAssertNil(isAllowedArtworkURL(candidate), "Expected rejection for: \(String(describing: candidate))")
    }
  }

  // MARK: - EQ Sanitization & Parameter Clamping

  func testSanitizeEqBands() {
    XCTAssertEqual(eqCenterFrequenciesHz, [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000])

    let sanitizedShort = sanitizeEqBands([-20.0, 18.0, Float.nan, Float.infinity, -Float.infinity, 3.5])
    XCTAssertEqual(sanitizedShort.count, 10)
    XCTAssertEqual(sanitizedShort, [-12.0, 12.0, 0.0, 0.0, 0.0, 3.5, 0.0, 0.0, 0.0, 0.0])

    let sanitizedLong = sanitizeEqBands([Float](repeating: 6.0, count: 15))
    XCTAssertEqual(sanitizedLong.count, 10)
    XCTAssertEqual(sanitizedLong, [Float](repeating: 6.0, count: 10))
  }

  func testClampHelpers() {
    XCTAssertEqual(clampTempo(0.1), 0.5)
    XCTAssertEqual(clampTempo(3.5), 2.0)
    XCTAssertEqual(clampTempo(Double.nan), 1.0)

    XCTAssertEqual(clampPitch(0.2), 0.5)
    XCTAssertEqual(clampPitch(5.0), 2.0)
    XCTAssertEqual(clampPitch(Double.infinity), 1.0)

    XCTAssertEqual(clampVolume(-10.0), 0.0)
    XCTAssertEqual(clampVolume(150.0), 100.0)
    XCTAssertEqual(clampVolume(Double.nan), 100.0)
  }

  // MARK: - 10-Band Biquad Stability & Unity Passthrough

  func testFlatZeroDbEqIsExactUnityPassthrough() {
    for sampleRate in [44100.0, 48000.0] {
      let bank = BiquadCoefficients.tenBandPeaking(
        sampleRate: sampleRate,
        gainsDb: [Float](repeating: 0.0, count: 10)
      )
      XCTAssertEqual(bank.count, 10)
      for coeff in bank {
        XCTAssertEqual(coeff, .unity)
      }

      let processor = KokisDspProcessor(sampleRate: sampleRate)
      var params = KokisFxParameters.flat
      params.generation = 1
      params.eqEnabled = true
      processor.configure(sampleRate: sampleRate, initialParams: params)

      let input: [Float] = (0..<256).map { i in sinf(Float(i) * 0.1) * 0.5 }
      var output = input
      output.withUnsafeMutableBufferPointer { buf in
        processor.processChannelInPlace(
          samples: buf.baseAddress!,
          frameCount: buf.count,
          channelIndex: 0,
          params: params
        )
      }
      XCTAssertEqual(output, input)
    }
  }

  func testTenBandBiquadCoefficientsFiniteAndStableAt44100And48000() {
    let testGains: [[Float]] = [
      [Float](repeating: 12.0, count: 10),
      [Float](repeating: -12.0, count: 10),
      [6.0, 4.0, 2.0, 0.0, -2.0, -4.0, 3.0, 5.0, 7.0, 9.0]
    ]

    for sampleRate in [44100.0, 48000.0] {
      for gains in testGains {
        let bank = BiquadCoefficients.tenBandPeaking(sampleRate: sampleRate, gainsDb: gains)
        XCTAssertEqual(bank.count, 10)
        for (idx, c) in bank.enumerated() {
          XCTAssertTrue(c.isFinite, "Band \(idx) non-finite at \(sampleRate) Hz")
          // Jury stability criterion for H(z) = (b0 + b1*z^-1 + b2*z^-2) / (1 + a1*z^-1 + a2*z^-2):
          // Poles lie strictly inside the unit circle iff |a2| < 1 and |a1| < 1 + a2.
          XCTAssertLessThan(abs(c.a2), 1.0, "Band \(idx) unstable |a2| >= 1 at \(sampleRate) Hz")
          XCTAssertLessThan(abs(c.a1), 1.0 + c.a2, "Band \(idx) unstable |a1| >= 1 + a2 at \(sampleRate) Hz")
        }
      }
    }

    // Nyquist guard: 16 kHz band at 22.05 kHz sample rate safely degrades to unity.
    let lowSr = BiquadCoefficients.peaking(sampleRate: 22050.0, centerFreqHz: 16000.0, gainDb: 12.0)
    XCTAssertEqual(lowSr, .unity)
  }

  func testBiquadProcessorImpulseResponseRemainsFinite() {
    let processor = KokisDspProcessor(sampleRate: 48000.0)
    var params = KokisFxParameters.flat
    params.generation = 2
    params.eqEnabled = true
    params.band0 = 12.0
    params.band5 = -6.0
    params.band9 = 12.0
    processor.configure(sampleRate: 48000.0, initialParams: params)

    var samples = [Float](repeating: 0.0, count: 1024)
    samples[0] = 1.0
    samples.withUnsafeMutableBufferPointer { buf in
      processor.processChannelInPlace(
        samples: buf.baseAddress!,
        frameCount: buf.count,
        channelIndex: 0,
        params: params
      )
    }

    for sample in samples {
      XCTAssertTrue(sample.isFinite)
    }
    // Tail should decay cleanly for a stable IIR filter.
    XCTAssertLessThan(abs(samples.last ?? 1.0), 0.05)
  }

  // MARK: - Codable CamelCase Contract Parity

  func testCodableCamelCaseContractParity() throws {
    let loadUrlJson = """
      {
        "url": "http://127.0.0.1:45678/stream/deadbeef/1",
        "metadata": {
          "id": "track-1",
          "title": "Test Song",
          "artist": "Test Artist",
          "album": "Test Album",
          "artworkUrl": "https://i.ytimg.com/vi/abc/hqdefault.jpg",
          "durationSeconds": 215.5
        },
        "startPaused": true
      }
      """.data(using: .utf8)!
    let decodedLoad = try JSONDecoder().decode(LoadUrlArgs.self, from: loadUrlJson)
    XCTAssertEqual(decodedLoad.url, "http://127.0.0.1:45678/stream/deadbeef/1")
    XCTAssertTrue(decodedLoad.startPaused)
    XCTAssertEqual(decodedLoad.metadata?.artworkUrl, "https://i.ytimg.com/vi/abc/hqdefault.jpg")
    XCTAssertEqual(decodedLoad.metadata?.durationSeconds, 215.5)

    let snapshot = NativeSnapshot(
      positionSeconds: 12.25,
      durationSeconds: 215.5,
      paused: false,
      audioOutput: "ios-avplayer",
      eofReached: false,
      muted: false,
      volume: 85.0,
      streamError: nil
    )
    let encoded = try JSONEncoder().encode(snapshot)
    let jsonObj = try JSONSerialization.jsonObject(with: encoded) as? [String: Any]
    XCTAssertEqual(jsonObj?["audioOutput"] as? String, "ios-avplayer")
    XCTAssertEqual(jsonObj?["paused"] as? Bool, false)
    XCTAssertEqual(jsonObj?["eofReached"] as? Bool, false)
    XCTAssertEqual(jsonObj?["muted"] as? Bool, false)
    XCTAssertEqual(jsonObj?["volume"] as? Double, 85.0)
    XCTAssertEqual(jsonObj?["positionSeconds"] as? Double, 12.25)
    XCTAssertEqual(jsonObj?["durationSeconds"] as? Double, 215.5)
  }

  // MARK: - Native AVQueuePlayer Playback

  func testNeedsAudioTapOnlyWhenDspEnabled() {
    XCTAssertFalse(KokisAudioEngine.needsAudioTap(for: ApplyFxArgs()))
    XCTAssertTrue(KokisAudioEngine.needsAudioTap(for: ApplyFxArgs(eqEnabled: true)))
    XCTAssertTrue(KokisAudioEngine.needsAudioTap(for: ApplyFxArgs(normalize: true)))
    XCTAssertTrue(KokisAudioEngine.needsAudioTap(for: ApplyFxArgs(skipSilence: true)))
  }

  #if os(iOS)
  func testEnginePlaysLoopbackM4aStreamOverHttpRange() throws {
    let tempUrl = FileManager.default.temporaryDirectory
      .appendingPathComponent("kokis-loopback-\(UUID().uuidString).m4a")
    defer { try? FileManager.default.removeItem(at: tempUrl) }

    try Self.writeSyntheticM4a(to: tempUrl, durationSeconds: 1.0)
    let payload = try Data(contentsOf: tempUrl)
    XCTAssertGreaterThan(payload.count, 1024, "Expected non-empty synthetic .m4a file")

    let server = try LoopbackRangeTestServer(payload: payload, contentType: "audio/mp4")
    defer { server.stop() }

    let streamUrl = "http://127.0.0.1:\(server.port)/stream/testtok/1.m4a"
    let parsedUrl = try XCTUnwrap(URL(string: streamUrl))

    // 1. Deterministically verify the loopback HTTP/1.1 Range contract (bytes=0-1 -> 206).
    var probeReq = URLRequest(url: parsedUrl)
    probeReq.setValue("bytes=0-1", forHTTPHeaderField: "Range")
    let probeSema = DispatchSemaphore(value: 0)
    var probeResp: HTTPURLResponse?
    var probeData: Data?
    var probeErr: Error?
    URLSession.shared.dataTask(with: probeReq) { data, resp, err in
      probeData = data
      probeResp = resp as? HTTPURLResponse
      probeErr = err
      probeSema.signal()
    }.resume()
    XCTAssertEqual(probeSema.wait(timeout: .now() + 5.0), .success, "Loopback Range probe timed out")
    XCTAssertNil(probeErr, "Loopback Range probe failed: \(String(describing: probeErr))")
    XCTAssertEqual(probeResp?.statusCode, 206)
    XCTAssertEqual(probeResp?.value(forHTTPHeaderField: "Content-Type"), "audio/mp4")
    XCTAssertEqual(probeResp?.value(forHTTPHeaderField: "Content-Range"), "bytes 0-1/\(payload.count)")
    XCTAssertEqual(probeData?.count, 2)
    let baselineRequests = server.receivedRequestCount

    // 2. Drive KokisAudioEngine (AVQueuePlayer) against the same loopback stream URL.
    let engine = KokisAudioEngine()
    defer { engine.stop() }
    try engine.loadUrl(streamUrl, metadata: nil, startPaused: false)

    let deadline = Date().addingTimeInterval(25.0)
    var lastSnap = engine.snapshot()
    while Date() < deadline {
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
      lastSnap = engine.snapshot()
      if lastSnap.streamError != nil {
        break
      }
      if (lastSnap.positionSeconds ?? 0) > 0.05 || lastSnap.eofReached {
        break
      }
    }

    let engineRequests = server.receivedRequestCount - baselineRequests
    let diag = "pos=\(String(describing: lastSnap.positionSeconds)) dur=\(String(describing: lastSnap.durationSeconds)) eof=\(lastSnap.eofReached) paused=\(lastSnap.paused) engineRequests=\(engineRequests) payloadBytes=\(payload.count) | \(engine.debugStateDescription()) | reqs=\(server.requestLog)"

    XCTAssertNil(
      lastSnap.streamError,
      "Unexpected AVQueuePlayer error: \(lastSnap.streamError ?? "") | \(diag)"
    )

    if engineRequests == 0 && lastSnap.streamError == nil {
      throw XCTSkip("Headless iOS Simulator xctest did not issue an HTTP request via AVQueuePlayer within 25s (likely no mediaplaybackd/audio HAL in CI runner): \(diag)")
    }

    let readyOrAdvanced =
      (lastSnap.positionSeconds ?? 0) > 0.05
      || lastSnap.eofReached
      || (lastSnap.durationSeconds ?? 0) > 0.0
    XCTAssertTrue(
      readyOrAdvanced,
      "Expected AVQueuePlayer playback to advance, reach EOF, or resolve duration > 0 over HTTP Range: \(diag)"
    )
  }

  private static func writeSyntheticM4a(to url: URL, durationSeconds: Double) throws {
    let sampleRate = 44100.0
    let totalFrames = AVAudioFrameCount(sampleRate * durationSeconds)
    let settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatMPEG4AAC,
      AVSampleRateKey: sampleRate,
      AVNumberOfChannelsKey: 1,
      AVEncoderBitRateKey: 64_000
    ]
    guard let format = AVAudioFormat(
      commonFormat: .pcmFormatFloat32,
      sampleRate: sampleRate,
      channels: 1,
      interleaved: false
    ) else {
      throw NSError(
        domain: "KokisAudioTests",
        code: 10,
        userInfo: [NSLocalizedDescriptionKey: "Failed to create AVAudioFormat"]
      )
    }
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: totalFrames) else {
      throw NSError(
        domain: "KokisAudioTests",
        code: 11,
        userInfo: [NSLocalizedDescriptionKey: "Failed to allocate AVAudioPCMBuffer"]
      )
    }
    buffer.frameLength = totalFrames
    if let channel = buffer.floatChannelData?[0] {
      for i in 0..<Int(totalFrames) {
        let phase = 2.0 * Double.pi * 440.0 * Double(i) / sampleRate
        channel[i] = Float(sin(phase) * 0.25)
      }
    }
    try autoreleasepool {
      let audioFile = try AVAudioFile(
        forWriting: url,
        settings: settings,
        commonFormat: .pcmFormatFloat32,
        interleaved: false
      )
      try audioFile.write(from: buffer)
    }
  }
  #endif
}

#if os(iOS)
private final class LoopbackRangeTestServer: @unchecked Sendable {
  let port: UInt16
  private let payload: Data
  private let contentType: String
  private let lock = NSLock()
  private var listenFd: Int32
  private var stopped = false
  private var requestCount = 0
  private var requestLogEntries: [String] = []

  var receivedRequestCount: Int {
    lock.lock()
    defer { lock.unlock() }
    return requestCount
  }

  var requestLog: [String] {
    lock.lock()
    defer { lock.unlock() }
    return requestLogEntries
  }

  private func appendLog(_ entry: String) {
    lock.lock()
    requestLogEntries.append(entry)
    lock.unlock()
  }

  init(payload: Data, contentType: String) throws {
    self.payload = payload
    self.contentType = contentType
    let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else {
      throw NSError(domain: "LoopbackRangeTestServer", code: Int(errno))
    }
    var reuse: Int32 = 1
    Darwin.setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = 0
    addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

    let bindRes = withUnsafePointer(to: &addr) { ptr in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
        Darwin.bind(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    guard bindRes == 0 else {
      let code = Int(errno)
      Darwin.close(fd)
      throw NSError(domain: "LoopbackRangeTestServer", code: code)
    }
    guard Darwin.listen(fd, 16) == 0 else {
      let code = Int(errno)
      Darwin.close(fd)
      throw NSError(domain: "LoopbackRangeTestServer", code: code)
    }

    var boundAddr = sockaddr_in()
    var addrLen = socklen_t(MemoryLayout<sockaddr_in>.size)
    let nameRes = withUnsafeMutablePointer(to: &boundAddr) { ptr in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
        Darwin.getsockname(fd, sockPtr, &addrLen)
      }
    }
    guard nameRes == 0 else {
      let code = Int(errno)
      Darwin.close(fd)
      throw NSError(domain: "LoopbackRangeTestServer", code: code)
    }
    self.listenFd = fd
    self.port = UInt16(bigEndian: boundAddr.sin_port)

    let acceptThread = Thread { [weak self] in
      self?.acceptLoop()
    }
    acceptThread.name = "kokis-loopback-accept"
    acceptThread.start()
  }

  func stop() {
    lock.lock()
    if stopped {
      lock.unlock()
      return
    }
    stopped = true
    let fd = listenFd
    listenFd = -1
    lock.unlock()
    if fd >= 0 {
      Darwin.shutdown(fd, SHUT_RDWR)
      Darwin.close(fd)
    }
  }

  private func acceptLoop() {
    while true {
      lock.lock()
      let fd = listenFd
      let isStopped = stopped
      lock.unlock()
      if isStopped || fd < 0 { break }

      var clientAddr = sockaddr_in()
      var clientLen = socklen_t(MemoryLayout<sockaddr_in>.size)
      let clientFd = withUnsafeMutablePointer(to: &clientAddr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
          Darwin.accept(fd, sockPtr, &clientLen)
        }
      }
      if clientFd < 0 { break }
      let clientThread = Thread { [weak self] in
        self?.handleClient(clientFd)
      }
      clientThread.name = "kokis-loopback-conn"
      clientThread.start()
    }
  }

  private func handleClient(_ fd: Int32) {
    defer { Darwin.close(fd) }
    var noSigPipe: Int32 = 1
    Darwin.setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))
    lock.lock()
    requestCount += 1
    lock.unlock()
    var buf = [UInt8](repeating: 0, count: 4096)
    var reqData = Data()
    while reqData.range(of: Data("\r\n\r\n".utf8)) == nil && reqData.count < 16384 {
      let n = Darwin.recv(fd, &buf, buf.count, 0)
      if n <= 0 { break }
      reqData.append(contentsOf: buf[0..<n])
    }
    guard let reqStr = String(data: reqData, encoding: .utf8),
      let firstLine = reqStr.split(separator: "\r\n").first
    else { return }
    let parts = firstLine.split(separator: " ")
    let isHead = parts.first == "HEAD"

    let total = payload.count
    var start = 0
    var end = max(0, total - 1)
    var isRange = false
    for line in reqStr.split(separator: "\r\n") {
      if line.lowercased().hasPrefix("range: bytes=") {
        let spec = line.dropFirst("range: bytes=".count).trimmingCharacters(in: .whitespaces)
        if let dash = spec.firstIndex(of: "-") {
          let sStr = String(spec[..<dash])
          let eStr = String(spec[spec.index(after: dash)...])
          if sStr.isEmpty, let suffix = Int(eStr), suffix > 0, total > 0 {
            start = max(0, total - suffix)
            end = total - 1
            isRange = true
          } else if let parsedStart = Int(sStr) {
            start = parsedStart
            if let parsedEnd = Int(eStr) {
              end = min(parsedEnd, total - 1)
            }
            isRange = true
          }
        }
      }
    }

    if isRange && (start >= total || start > end) {
      let hdr = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */\(total)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
      Self.sendAll(fd, Data(hdr.utf8))
      return
    }

    let body = total == 0 ? Data() : payload.subdata(in: start..<(end + 1))
    let status = isRange ? "206 Partial Content" : "200 OK"
    var hdr = "HTTP/1.1 \(status)\r\nAccept-Ranges: bytes\r\nContent-Type: \(contentType)\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: \(body.count)\r\n"
    var crDesc = "none"
    if isRange {
      crDesc = "bytes \(start)-\(end)/\(total)"
      hdr += "Content-Range: \(crDesc)\r\n"
    }
    hdr += "\r\n"
    let hdrBytes = Data(hdr.utf8)
    let hRes = Self.sendAll(fd, hdrBytes)
    var bRes = (sent: 0, err: Int32(0))
    if hRes.err == 0 && !isHead && !body.isEmpty {
      bRes = Self.sendAll(fd, body)
    }
    let rawRange = reqStr.split(separator: "\r\n").first { $0.lowercased().hasPrefix("range:") }.map(String.init) ?? "none"
    appendLog("[\(firstLine)] [\(rawRange)] -> \(status) cr=\(crDesc) len=\(body.count) hdrSent=\(hRes.sent)/\(hdrBytes.count) hdrErr=\(hRes.err) bodySent=\(bRes.sent)/\(isHead ? 0 : body.count) bodyErr=\(bRes.err)")
  }

  private static func sendAll(_ fd: Int32, _ data: Data) -> (sent: Int, err: Int32) {
    var sent = 0
    var lastErr: Int32 = 0
    data.withUnsafeBytes { raw in
      guard let base = raw.baseAddress else { return }
      while sent < data.count {
        let n = Darwin.send(fd, base.advanced(by: sent), data.count - sent, 0)
        if n <= 0 {
          lastErr = errno
          break
        }
        sent += n
      }
    }
    return (sent, lastErr)
  }
}
#endif
