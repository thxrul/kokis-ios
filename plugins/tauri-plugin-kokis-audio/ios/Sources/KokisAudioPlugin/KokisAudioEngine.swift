import AVFoundation
import CoreMedia
import Foundation

public enum KokisAudioError: LocalizedError {
  case invalidLoopbackUrl
  case invalidFilePath
  case fileNotFound(String)
  case invalidSeekPosition
  case audioSessionFailed(String)

  public var errorDescription: String? {
    switch self {
    case .invalidLoopbackUrl:
      return "Rejected stream URL: only authenticated http://127.0.0.1:<port>/stream/... URLs are allowed"
    case .invalidFilePath:
      return "Rejected local file path: must be an absolute path without traversal or control characters"
    case .fileNotFound(let path):
      return "Local audio file not found: \(path)"
    case .invalidSeekPosition:
      return "Seek position must be a finite number"
    case .audioSessionFailed(let reason):
      return "AVAudioSession configuration failed: \(reason)"
    }
  }
}

/// Native iOS audio playback engine backed by `AVQueuePlayer`, `AVAudioSession` (`.playback`),
/// real-time `MTAudioProcessingTap` DSP (`KokisAudioFxTap`), and `KokisNowPlayingManager`.
///
/// All `AVQueuePlayer`, `AVPlayerItem`, and `AVAudioSession` state mutations are serialized on
/// the main queue so command invocations, KVO callbacks, and notifications remain race-free.
public final class KokisAudioEngine {
  private let player = AVQueuePlayer()
  private let fxState = KokisFxState()
  private let nowPlaying = KokisNowPlayingManager()

  private var currentItem: AVPlayerItem?
  private var currentAsset: AVURLAsset?
  private var currentMetadata: NowPlayingMetadata?
  private var currentFx = ApplyFxArgs()
  private var loadGeneration: UInt64 = 0

  private var volumePercent: Double = 100.0
  private var isMuted: Bool = false
  private var isPaused: Bool = true
  private var eofReached: Bool = false
  private var streamError: String?
  private var wasPlayingBeforeInterruption: Bool = false

  private var itemStatusObservation: NSKeyValueObservation?
  private var itemEndObserver: NSObjectProtocol?
  private var itemFailedObserver: NSObjectProtocol?
  private var interruptionObserver: NSObjectProtocol?
  private var routeChangeObserver: NSObjectProtocol?

  public init() {
    player.automaticallyWaitsToMinimizeStalling = true
    player.actionAtItemEnd = .pause
    player.volume = 1.0
    player.isMuted = false

    fxState.setSilenceHandler { [weak self] in
      self?.handleDetectedSilenceOnMain()
    }

    registerSessionObservers()
  }

  deinit {
    fxState.setSilenceHandler(nil)
    if let obs = interruptionObserver {
      NotificationCenter.default.removeObserver(obs)
    }
    if let obs = routeChangeObserver {
      NotificationCenter.default.removeObserver(obs)
    }
    clearItemObserversOnMain()
    nowPlaying.unregisterRemoteCommands()
  }

  /// Wires lockscreen / Control Center / Dynamic Island / AirPods remote commands to the plugin.
  public func setRemoteActionHandler(_ handler: @escaping RemoteActionHandler) {
    nowPlaying.registerRemoteCommands(handler: handler)
  }

  /// Returns whether any real-time `MTAudioProcessingTap` DSP stage is currently enabled.
  static func needsAudioTap(for fx: ApplyFxArgs) -> Bool {
    return fx.eqEnabled || fx.normalize || fx.skipSilence
  }

  // MARK: - Playback Commands

  public func loadUrl(
    _ rawUrl: String,
    metadata: NowPlayingMetadata?,
    startPaused: Bool
  ) throws {
    guard let url = isAllowedLoopbackURL(rawUrl) else {
      throw KokisAudioError.invalidLoopbackUrl
    }
    try onMainSync {
      let asset = AVURLAsset(url: url)
      try self.loadAssetOnMain(asset: asset, metadata: metadata, startPaused: startPaused)
    }
  }

  public func loadFile(
    _ rawPath: String,
    metadata: NowPlayingMetadata?,
    startPaused: Bool
  ) throws {
    guard let fileUrl = validateLocalFilePath(rawPath) else {
      throw KokisAudioError.invalidFilePath
    }
    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: fileUrl.path, isDirectory: &isDirectory),
      !isDirectory.boolValue
    else {
      throw KokisAudioError.fileNotFound(fileUrl.path)
    }
    try onMainSync {
      let asset = AVURLAsset(url: fileUrl)
      try self.loadAssetOnMain(asset: asset, metadata: metadata, startPaused: startPaused)
    }
  }

  public func updateMetadata(_ metadata: NowPlayingMetadata) {
    onMainSync {
      self.currentMetadata = metadata
      let rate: Float = (self.isPaused || self.currentItem == nil || self.eofReached)
        ? 0.0
        : self.effectivePlaybackRateOnMain()
      self.nowPlaying.updateMetadata(
        metadata,
        position: self.currentPositionSecondsOnMain(),
        duration: self.currentDurationSecondsOnMain(),
        rate: rate
      )
    }
  }

  public func stop() {
    onMainSync {
      self.loadGeneration &+= 1
      self.clearItemObserversOnMain()
      self.player.pause()
      self.player.removeAllItems()
      self.currentItem = nil
      self.currentAsset = nil
      self.currentMetadata = nil
      self.isPaused = true
      self.eofReached = false
      self.streamError = nil
      self.wasPlayingBeforeInterruption = false
      self.nowPlaying.clear()
      try? AVAudioSession.sharedInstance().setActive(
        false,
        options: .notifyOthersOnDeactivation
      )
    }
  }

  public func pause(_ paused: Bool) throws {
    try onMainSync {
      self.isPaused = paused
      if paused {
        self.wasPlayingBeforeInterruption = false
        self.player.pause()
        self.nowPlaying.updatePlaybackProgress(
          position: self.currentPositionSecondsOnMain(),
          duration: self.currentDurationSecondsOnMain(),
          rate: 0.0
        )
      } else {
        guard self.currentItem != nil else { return }
        try self.activateAudioSessionOnMain()
        if self.eofReached {
          self.eofReached = false
          self.player.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero)
        }
        let rate = self.effectivePlaybackRateOnMain()
        self.playAtRateOnMain(rate)
        self.nowPlaying.updatePlaybackProgress(
          position: self.currentPositionSecondsOnMain(),
          duration: self.currentDurationSecondsOnMain(),
          rate: rate
        )
      }
    }
  }

  public func seek(seconds: Double) throws {
    guard seconds.isFinite else {
      throw KokisAudioError.invalidSeekPosition
    }
    let targetSeconds = max(0.0, seconds)
    onMainSync {
      guard self.currentItem != nil else { return }
      self.eofReached = false
      let cmTime = CMTime(seconds: targetSeconds, preferredTimescale: 600)
      self.player.seek(to: cmTime, toleranceBefore: .zero, toleranceAfter: .zero)
      let rate: Float = self.isPaused ? 0.0 : self.effectivePlaybackRateOnMain()
      self.nowPlaying.updatePlaybackProgress(
        position: targetSeconds,
        duration: self.currentDurationSecondsOnMain(),
        rate: rate
      )
    }
  }

  public func setVolume(_ volume: Double) {
    let clamped = clampVolume(volume)
    onMainSync {
      self.volumePercent = clamped
      // AVPlayer.isMuted is independent of AVPlayer.volume, so setting volume preserves mute state.
      self.player.volume = Float(clamped / 100.0)
    }
  }

  public func setMute(_ muted: Bool) {
    onMainSync {
      self.isMuted = muted
      self.player.isMuted = muted
      if !muted {
        // Explicitly restore pre-mute volume when unmuting.
        self.player.volume = Float(self.volumePercent / 100.0)
      }
    }
  }

  /// Live-updates EQ, loudness normalization, silence skip, tempo, pitch, and gapless settings
  /// without stopping or reloading active playback.
  public func applyFx(_ args: ApplyFxArgs) {
    let sanitized = ApplyFxArgs(
      eqEnabled: args.eqEnabled,
      eqPreset: args.eqPreset,
      eqBands: args.eqBands,
      tempo: args.tempo,
      pitch: args.pitch,
      normalize: args.normalize,
      skipSilence: args.skipSilence,
      gapless: args.gapless
    )

    onMainSync {
      self.currentFx = sanitized
      self.fxState.update(
        eqEnabled: sanitized.eqEnabled,
        eqBands: sanitized.eqBands,
        normalize: sanitized.normalize,
        skipSilence: sanitized.skipSilence
      )

      if let item = self.currentItem {
        item.audioTimePitchAlgorithm = self.timePitchAlgorithmOnMain(for: sanitized)
        if let asset = self.currentAsset {
          self.syncAudioTapOnMain(for: item, asset: asset, generation: self.loadGeneration)
        }
        let rate = self.effectivePlaybackRateOnMain()
        if !self.isPaused && !self.eofReached {
          self.playAtRateOnMain(rate)
          self.nowPlaying.updatePlaybackProgress(
            position: self.currentPositionSecondsOnMain(),
            duration: self.currentDurationSecondsOnMain(),
            rate: rate
          )
        }
      }
    }
  }

  public func snapshot() -> NativeSnapshot {
    onMainSync {
      NativeSnapshot(
        positionSeconds: self.currentPositionSecondsOnMain(),
        durationSeconds: self.currentDurationSecondsOnMain(),
        paused: self.isPaused || self.currentItem == nil,
        audioOutput: "ios-avplayer",
        eofReached: self.eofReached,
        muted: self.isMuted,
        volume: self.volumePercent,
        streamError: self.streamError
      )
    }
  }

  internal func debugStateDescription() -> String {
    onMainSync {
      let pStatus = self.player.status.rawValue
      let pErr = self.player.error.map { String(describing: $0) } ?? "nil"
      let tcs = self.player.timeControlStatus.rawValue
      let waitReason = self.player.reasonForWaitingToPlay?.rawValue ?? "nil"
      let rate = self.player.rate
      let defRate: String
      if #available(iOS 16.0, *) {
        defRate = "\(self.player.defaultRate)"
      } else {
        defRate = "n/a"
      }
      guard let item = self.currentItem else {
        return "player(status=\(pStatus) err=\(pErr) tcs=\(tcs) wait=\(waitReason) rate=\(rate) defRate=\(defRate) hasItem=false)"
      }
      let iStatus = item.status.rawValue
      let iErr = item.error.map { String(describing: $0) } ?? "nil"
      let durSec = CMTimeGetSeconds(item.duration)
      let durDesc = "sec=\(durSec) numeric=\(item.duration.isNumeric) indef=\(item.duration.isIndefinite)"
      let likely = item.isPlaybackLikelyToKeepUp
      let empty = item.isPlaybackBufferEmpty
      let ranges = item.loadedTimeRanges.map { v -> String in
        let r = v.timeRangeValue
        return "\(CMTimeGetSeconds(r.start))+\(CMTimeGetSeconds(r.duration))"
      }
      let errLog = item.errorLog()?.events.map {
        "\($0.errorDomain)/\($0.errorStatusCode)/\($0.errorComment ?? "")"
      } ?? []
      let accessCount = item.accessLog()?.events.count ?? 0
      return "player(status=\(pStatus) err=\(pErr) tcs=\(tcs) wait=\(waitReason) rate=\(rate) defRate=\(defRate) hasItem=true) item(status=\(iStatus) err=\(iErr) dur=[\(durDesc)] likely=\(likely) empty=\(empty) ranges=\(ranges) errLog=\(errLog) accessCount=\(accessCount))"
    }
  }

  // MARK: - Internal Playback Setup (Main Queue)

  private func loadAssetOnMain(
    asset: AVURLAsset,
    metadata: NowPlayingMetadata?,
    startPaused: Bool
  ) throws {
    loadGeneration &+= 1
    let generation = loadGeneration

    clearItemObserversOnMain()
    player.pause()
    player.removeAllItems()
    currentItem = nil
    currentAsset = nil
    eofReached = false
    streamError = nil
    wasPlayingBeforeInterruption = false

    if !startPaused {
      try activateAudioSessionOnMain()
    } else {
      configureAudioSessionCategoryOnMain()
    }

    let item = AVPlayerItem(asset: asset)
    item.audioTimePitchAlgorithm = timePitchAlgorithmOnMain(for: currentFx)

    currentItem = item
    currentAsset = asset
    if let metadata = metadata {
      currentMetadata = metadata
    }

    attachItemObserversOnMain(for: item)

    player.volume = Float(volumePercent / 100.0)
    player.isMuted = isMuted
    player.insert(item, after: nil)

    syncAudioTapOnMain(for: item, asset: asset, generation: generation)

    let rate: Float
    if startPaused {
      isPaused = true
      player.pause()
      rate = 0.0
    } else {
      isPaused = false
      rate = effectivePlaybackRateOnMain()
      playAtRateOnMain(rate)
    }

    if let activeMeta = currentMetadata {
      nowPlaying.updateMetadata(
        activeMeta,
        position: 0.0,
        duration: currentDurationSecondsOnMain(),
        rate: rate
      )
    } else {
      nowPlaying.updatePlaybackProgress(
        position: 0.0,
        duration: currentDurationSecondsOnMain(),
        rate: rate
      )
    }
  }

  private func syncAudioTapOnMain(
    for item: AVPlayerItem,
    asset: AVURLAsset,
    generation: UInt64
  ) {
    guard Self.needsAudioTap(for: currentFx) else {
      if item.audioMix != nil {
        item.audioMix = nil
      }
      return
    }
    guard item.audioMix == nil else { return }
    // Attach real-time MTAudioProcessingTap audioMix asynchronously only when DSP is enabled.
    Task { [weak self] in
      guard let self = self else { return }
      if let mix = await KokisAudioFxTap.makeAudioMixAsync(for: asset, state: self.fxState) {
        await MainActor.run {
          guard self.loadGeneration == generation,
            self.currentItem === item,
            Self.needsAudioTap(for: self.currentFx)
          else {
            return
          }
          item.audioMix = mix
        }
      }
    }
  }

  private func configureAudioSessionCategoryOnMain() {
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: .default, options: [])
  }

  private func activateAudioSessionOnMain() throws {
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.playback, mode: .default, options: [])
      try session.setActive(true)
    } catch {
      throw KokisAudioError.audioSessionFailed(error.localizedDescription)
    }
  }

  private func timePitchAlgorithmOnMain(for fx: ApplyFxArgs) -> AVAudioTimePitchAlgorithm {
    // `.timeDomain` preserves pitch while adjusting tempo; `.varispeed` allows pitch shift via rate.
    if abs(fx.pitch - 1.0) > 0.005 {
      return .varispeed
    }
    return .timeDomain
  }

  private func effectivePlaybackRateOnMain() -> Float {
    let tempo = clampTempo(currentFx.tempo)
    let pitch = clampPitch(currentFx.pitch)
    let combined = abs(pitch - 1.0) > 0.005 ? clampTempo(tempo * pitch) : tempo
    return Float(combined)
  }

  private func playAtRateOnMain(_ rate: Float) {
    if #available(iOS 16.0, *) {
      player.defaultRate = rate
      player.play()
    } else {
      player.play()
      if abs(rate - 1.0) > 0.001 {
        player.rate = rate
      }
    }
  }

  private static func formatPlaybackError(
    _ error: Error?,
    item: AVPlayerItem,
    fallback: String
  ) -> String {
    var message: String
    if let nsError = error as NSError? {
      message = "\(nsError.localizedDescription) [\(nsError.domain) \(nsError.code)]"
      if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError {
        message +=
          " (underlying: \(underlying.domain) \(underlying.code) \(underlying.localizedDescription))"
      }
    } else {
      message = fallback
    }
    if let comment = item.errorLog()?.events.last?.errorComment, !comment.isEmpty {
      message += " — \(comment)"
    }
    return message
  }

  private func currentPositionSecondsOnMain() -> Double? {
    guard currentItem != nil else { return nil }
    let seconds = CMTimeGetSeconds(player.currentTime())
    guard seconds.isFinite, seconds >= 0 else { return nil }
    return seconds
  }

  private func currentDurationSecondsOnMain() -> Double? {
    if let item = currentItem, item.duration.isNumeric {
      let seconds = CMTimeGetSeconds(item.duration)
      if seconds.isFinite, seconds > 0 {
        return seconds
      }
    }
    if let metaDur = currentMetadata?.durationSeconds, metaDur.isFinite, metaDur > 0 {
      return metaDur
    }
    return nil
  }

  // MARK: - Observers (AVPlayerItem + AVAudioSession)

  private func attachItemObserversOnMain(for item: AVPlayerItem) {
    itemStatusObservation = item.observe(\.status, options: [.new]) { [weak self] observed, _ in
      DispatchQueue.main.async { [weak self] in
        guard let self = self, self.currentItem === observed else { return }
        switch observed.status {
        case .readyToPlay:
          let rate: Float = self.isPaused ? 0.0 : self.effectivePlaybackRateOnMain()
          if !self.isPaused && self.player.timeControlStatus == .paused {
            self.playAtRateOnMain(rate)
          }
          self.nowPlaying.updatePlaybackProgress(
            position: self.currentPositionSecondsOnMain(),
            duration: self.currentDurationSecondsOnMain(),
            rate: rate
          )
        case .failed:
          self.streamError = Self.formatPlaybackError(
            observed.error,
            item: observed,
            fallback: "AVPlayerItem failed to load"
          )
          self.isPaused = true
          self.nowPlaying.updatePlaybackProgress(
            position: self.currentPositionSecondsOnMain(),
            duration: self.currentDurationSecondsOnMain(),
            rate: 0.0
          )
        case .unknown:
          break
        @unknown default:
          break
        }
      }
    }

    itemEndObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] _ in
      guard let self = self, self.currentItem === item else { return }
      self.eofReached = true
      self.isPaused = true
      self.nowPlaying.updatePlaybackProgress(
        position: self.currentDurationSecondsOnMain() ?? self.currentPositionSecondsOnMain(),
        duration: self.currentDurationSecondsOnMain(),
        rate: 0.0
      )
    }

    itemFailedObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemFailedToPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] notification in
      guard let self = self, self.currentItem === item else { return }
      let err = notification.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
      self.streamError = Self.formatPlaybackError(
        err,
        item: item,
        fallback: "Playback failed before reaching end of stream"
      )
      self.isPaused = true
      self.nowPlaying.updatePlaybackProgress(
        position: self.currentPositionSecondsOnMain(),
        duration: self.currentDurationSecondsOnMain(),
        rate: 0.0
      )
    }
  }

  private func clearItemObserversOnMain() {
    itemStatusObservation?.invalidate()
    itemStatusObservation = nil
    if let obs = itemEndObserver {
      NotificationCenter.default.removeObserver(obs)
      itemEndObserver = nil
    }
    if let obs = itemFailedObserver {
      NotificationCenter.default.removeObserver(obs)
      itemFailedObserver = nil
    }
  }

  private func registerSessionObservers() {
    interruptionObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] notification in
      self?.handleAudioInterruptionOnMain(notification)
    }

    routeChangeObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] notification in
      self?.handleRouteChangeOnMain(notification)
    }
  }

  private func handleAudioInterruptionOnMain(_ notification: Notification) {
    guard let userInfo = notification.userInfo,
      let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
      let type = AVAudioSession.InterruptionType(rawValue: typeValue)
    else {
      return
    }

    switch type {
    case .began:
      wasPlayingBeforeInterruption = !isPaused && currentItem != nil && !eofReached
      player.pause()
      isPaused = true
      nowPlaying.updatePlaybackProgress(
        position: currentPositionSecondsOnMain(),
        duration: currentDurationSecondsOnMain(),
        rate: 0.0
      )
    case .ended:
      defer { wasPlayingBeforeInterruption = false }
      guard wasPlayingBeforeInterruption, currentItem != nil, !eofReached else { return }
      let optionsValue = (userInfo[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0
      let options = AVAudioSession.InterruptionOptions(rawValue: optionsValue)
      if options.contains(.shouldResume) {
        try? activateAudioSessionOnMain()
        isPaused = false
        let rate = effectivePlaybackRateOnMain()
        playAtRateOnMain(rate)
        nowPlaying.updatePlaybackProgress(
          position: currentPositionSecondsOnMain(),
          duration: currentDurationSecondsOnMain(),
          rate: rate
        )
      }
    @unknown default:
      break
    }
  }

  private func handleRouteChangeOnMain(_ notification: Notification) {
    guard let userInfo = notification.userInfo,
      let reasonValue = userInfo[AVAudioSessionRouteChangeReasonKey] as? UInt,
      let reason = AVAudioSession.RouteChangeReason(rawValue: reasonValue)
    else {
      return
    }

    // Pause immediately when AirPods or wired headphones disconnect.
    if reason == .oldDeviceUnavailable {
      wasPlayingBeforeInterruption = false
      player.pause()
      isPaused = true
      nowPlaying.updatePlaybackProgress(
        position: currentPositionSecondsOnMain(),
        duration: currentDurationSecondsOnMain(),
        rate: 0.0
      )
    }
  }

  private func handleDetectedSilenceOnMain() {
    guard currentFx.skipSilence, !isPaused, !eofReached, currentItem != nil else {
      return
    }
    guard let position = currentPositionSecondsOnMain() else { return }
    let skipDelta = 0.25
    let nextPosition = position + skipDelta
    if let duration = currentDurationSecondsOnMain(), nextPosition >= duration - 0.50 {
      return
    }
    let cmTime = CMTime(seconds: nextPosition, preferredTimescale: 600)
    player.seek(
      to: cmTime,
      toleranceBefore: .zero,
      toleranceAfter: CMTime(seconds: 0.05, preferredTimescale: 600)
    )
    nowPlaying.updatePlaybackProgress(
      position: nextPosition,
      duration: currentDurationSecondsOnMain(),
      rate: effectivePlaybackRateOnMain()
    )
  }

  // MARK: - Main Queue Helper

  private func onMainSync<T>(_ work: () throws -> T) rethrows -> T {
    if Thread.isMainThread {
      return try work()
    }
    return try DispatchQueue.main.sync(execute: work)
  }
}
