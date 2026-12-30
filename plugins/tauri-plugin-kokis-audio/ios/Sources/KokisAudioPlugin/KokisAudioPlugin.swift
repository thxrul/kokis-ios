import Foundation
import Tauri
import UIKit
import WebKit

/// Tauri v2 iOS native audio plugin bridging Rust `tauri-plugin-kokis-audio` commands
/// to `KokisAudioEngine` (`AVQueuePlayer` + `MTAudioProcessingTap` + `MPNowPlayingInfoCenter`).
public final class KokisAudioPlugin: Plugin {
  private let engine = KokisAudioEngine()

  public override init() {
    super.init()
    wireRemoteActions()
  }

  @objc public override func load(webview: WKWebView) {
    super.load(webview: webview)
    wireRemoteActions()
  }

  private func wireRemoteActions() {
    engine.setRemoteActionHandler { [weak self] action, positionSeconds in
      guard let self = self else { return }
      var payload: JSObject = ["action": action]
      if let pos = positionSeconds, pos.isFinite {
        payload["positionSeconds"] = pos
      }
      self.trigger("remote-action", data: payload)
    }
  }

  // MARK: - Shared 10-Command Native Contract

  @objc public func loadUrl(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(LoadUrlArgs.self)
      try engine.loadUrl(args.url, metadata: args.metadata, startPaused: args.startPaused)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func loadFile(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(LoadFileArgs.self)
      try engine.loadFile(args.path, metadata: args.metadata, startPaused: args.startPaused)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func updateMetadata(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(UpdateMetadataArgs.self)
      engine.updateMetadata(args.metadata)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func stop(_ invoke: Invoke) {
    engine.stop()
    invoke.resolve(AckResponse(ok: true))
  }

  @objc public func pause(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(PauseArgs.self)
      try engine.pause(args.paused)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func seek(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(SeekArgs.self)
      try engine.seek(seconds: args.seconds)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func setVolume(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(VolumeArgs.self)
      engine.setVolume(args.volume)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func setMute(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(MuteArgs.self)
      engine.setMute(args.muted)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func applyFx(_ invoke: Invoke) {
    do {
      let args = try invoke.parseArgs(ApplyFxArgs.self)
      engine.applyFx(args)
      invoke.resolve(AckResponse(ok: true))
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  @objc public func getSnapshot(_ invoke: Invoke) {
    invoke.resolve(engine.snapshot())
  }
}

@_cdecl("init_plugin_kokis_audio")
public func initPlugin() -> Plugin {
  return KokisAudioPlugin()
}
