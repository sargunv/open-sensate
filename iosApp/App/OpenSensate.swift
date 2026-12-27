import AVFoundation
import MediaPlayer
import Shared
import SwiftUI
import UniformTypeIdentifiers

@main
struct OpenSensate: SwiftUI.App {
    @StateObject private var host = Host()

    var body: some Scene {
        WindowGroup {
            ComposeView { host.app.screen() }
                .fileImporter(isPresented: $host.choosing, allowedContentTypes: host.types) { result in
                    host.receive(result)
                }
        }
    }
}

@MainActor
final class Host: NSObject, ObservableObject, @preconcurrency AppleHost {
    @Published var choosing = false
    private var kind = ""
    private var track: String?
    private var player: AVQueuePlayer?
    private var readiness: NSKeyValueObservation?
    private var looper: AVPlayerLooper?
    private var title: String?
    private let audio = AVAudioSession.sharedInstance()
    private let files = FileManager.default
    private let defaults = UserDefaults.standard
    private var directory: URL { URL.applicationSupportDirectory.appending(path: "Audio") }

    lazy var app: AppleApp = {
        let catalog = Bundle.main.url(forResource: "catalog", withExtension: "json")
            .flatMap { try? String(contentsOf: $0, encoding: .utf8) }
        return AppleApp(host: self, catalog: catalog)
    }()

    override init() {
        super.init()
        let commands = MPRemoteCommandCenter.shared()
        for (key, command) in [("play", commands.playCommand), ("pause", commands.pauseCommand),
                               ("stop", commands.stopCommand)] {
            command.addTarget { [weak self] _ in
                Task { @MainActor in self?.app.remote(command: key) }
                return .success
            }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(interrupted),
            name: AVAudioSession.interruptionNotification, object: audio)
    }

    @objc private func interrupted(_ note: Notification) {
        if note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
            app.remote(command: "pause")
        }
    }

    var types: [UTType] { kind == "Audio" || kind == "Pair" ? [.audio] : [.data] }

    func exportFile(name: String, data: Data) {
        do {
            let url = files.temporaryDirectory.appending(path: name)
            try data.write(to: url, options: .atomic)
            let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
            let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
                .first { $0.activationState == .foregroundActive }
            scene?.keyWindow?.rootViewController?.present(picker, animated: true)
        } catch { app.failure(message: error.localizedDescription) }
    }

    func choose(kind: String, track: String?) {
        self.kind = kind
        self.track = track
        choosing = true
    }

    func receive(_ result: Result<URL, Error>) {
        guard case .success(let url) = result else { return }
        let request = kind
        let target = track
        Task {
            do {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                let name = url.lastPathComponent
                switch request {
                case "Audio":
                    let local = files.temporaryDirectory.appending(path: UUID().uuidString)
                        .appendingPathExtension(url.pathExtension)
                    let samples = try await Task.detached(priority: .userInitiated) {
                        try FileManager.default.copyItem(at: url, to: local)
                        return try Self.decode(local)
                    }.value
                    app.audioFile(name: name, path: local.path, pcm: samples)
                case "Pair":
                    if let target {
                        let local = files.temporaryDirectory.appending(path: UUID().uuidString)
                            .appendingPathExtension(url.pathExtension)
                        try files.copyItem(at: url, to: local)
                        app.pairFile(name: target, path: local.path)
                    }
                default:
                    let data = try await Task.detached { try Data(contentsOf: url) }.value
                    app.importFile(name: name, data: data, firmware: request == "Firmware", expected: target)
                }
            } catch {
                app.failure(message: error.localizedDescription)
            }
        }
    }

    // AVAudioFile decodes in bounded windows. Keep only the mono samples needed by the analyzer.
    private nonisolated static func decode(_ url: URL) throws -> Data {
        let file = try AVAudioFile(forReading: url, commonFormat: .pcmFormatFloat32, interleaved: false)
        let format = file.processingFormat
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192),
              let channels = buffer.floatChannelData else { throw CocoaError(.fileReadCorruptFile) }
        var samples = [Float]()
        var sum: Float = 0
        var count = 0
        var phase = 0.0
        while file.framePosition < file.length {
            try file.read(into: buffer)
            if buffer.frameLength == 0 { break }
            for i in 0..<Int(buffer.frameLength) {
                for c in 0..<Int(format.channelCount) {
                    sum += channels[c][i]
                    count += 1
                }
                phase += 4000
                if phase >= format.sampleRate {
                    samples.append(sum / Float(count))
                    sum = 0
                    count = 0
                    phase -= format.sampleRate
                }
            }
        }
        return samples.withUnsafeBytes { Data($0) }
    }

    func pair(name: String, source: String?) -> Bool {
        let key = "pair." + name
        let old = defaults.string(forKey: key)
        do {
            if let source {
                try files.createDirectory(at: directory, withIntermediateDirectories: true)
                let input = URL(fileURLWithPath: source)
                let destination = directory.appending(path: UUID().uuidString).appendingPathExtension(input.pathExtension)
                try files.copyItem(at: input, to: destination)
                defaults.set(destination.lastPathComponent, forKey: key)
            } else {
                defaults.removeObject(forKey: key)
            }
            if let old { try? files.removeItem(at: directory.appending(path: old)) }
            return true
        } catch { return false }
    }

    func prepare(name: String, title: String, url: String?, repeating: Bool, ready: @escaping (String?) -> Void) {
        self.title = title
        let local = defaults.string(forKey: "pair." + name).map { directory.appending(path: $0) }
        guard let source = local ?? url.flatMap({ URL(string: $0) }) else {
            ready(url == nil ? nil : "Invalid soundscape URL.")
            return
        }
        let item = AVPlayerItem(url: source)
        let queue = AVQueuePlayer()
        if repeating { looper = AVPlayerLooper(player: queue, templateItem: item) }
        else { queue.insert(item, after: nil) }
        player = queue
        // AVPlayerLooper enqueues copies of the template item.
        readiness = queue.observe(\.currentItem?.status, options: [.initial, .new]) { [weak self] queue, _ in
            Task { @MainActor in
                guard let self, self.player === queue, self.readiness != nil,
                      let item = queue.currentItem, item.status != .unknown else { return }
                self.readiness = nil
                ready(item.status == .readyToPlay ? nil : item.error?.localizedDescription ?? "Couldn't load the soundscape.")
            }
        }
    }

    private func metadata(_ rate: Double) {
        guard let title else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: title,
            MPNowPlayingInfoPropertyPlaybackRate: rate
        ]
    }

    func play() {
        do {
            try audio.setCategory(.playback)
            try audio.setActive(true)
            player?.play()
            metadata(1)
        } catch { app.failure(message: error.localizedDescription) }
    }

    func pause() {
        player?.pause()
        metadata(0)
    }

    func volume(percent: Int32) { player?.volume = Float(percent) / 100 }

    func clear() {
        readiness = nil
        player?.pause()
        player = nil
        looper = nil
        title = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? audio.setActive(false, options: .notifyOthersOnDeactivation)
    }
}
