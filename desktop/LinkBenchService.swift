import CryptoKit
import Foundation

struct LinkBenchService {
    struct Installation {
        let directory: URL
        let version: String
        let id: UUID?
    }

    enum Plan {
        case current(version: String)
        case install(Installation, replacing: Installation?)
    }

    private struct Manifest: Decodable {
        let version: String
        let architecture: String
    }

    private struct Release: Decodable {
        struct Asset: Decodable {
            let name: String
            let digest: String?
        }

        let tagName: String
        let draft: Bool
        let prerelease: Bool
        let assets: [Asset]
    }

    private struct Download {
        let version: String
        let url: URL
        let digest: String
    }

    enum InstallError: LocalizedError {
        case unavailable, releaseCheck, invalidArchive

        var errorDescription: String? {
            switch self {
            case .unavailable: return "找不到可安装的服务"
            case .releaseCheck: return "无法检查服务更新，请稍后再试"
            case .invalidArchive: return "服务安装包校验失败"
            }
        }
    }

    private let files = FileManager.default
    private let activePreference = "ManagedServiceInstallation"
    private let repository = "hbysgx/LinkBench"
    private let architecture: String = {
        #if arch(arm64)
        return "arm64"
        #else
        return "x86_64"
        #endif
    }()

    private var root: URL {
        files.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("LinkBench/Service", isDirectory: true)
    }

    var bundled: Installation? {
        Bundle.main.resourceURL.flatMap {
            installation(in: $0.appendingPathComponent("Service", isDirectory: true), id: nil)
        }
    }

    var installed: Installation? {
        guard let value = UserDefaults.standard.string(forKey: activePreference),
              let id = UUID(uuidString: value) else { return nil }
        return installation(in: root.appendingPathComponent(id.uuidString, isDirectory: true), id: id)
    }

    func complete(_ candidate: Installation, replacing previous: Installation?) {
        guard let id = candidate.id else { return }
        UserDefaults.standard.set(id.uuidString, forKey: activePreference)
        if let previous, previous.id != candidate.id {
            discard(previous)
        }
    }

    func discard(_ candidate: Installation) {
        guard candidate.id != nil else { return }
        try? files.removeItem(at: candidate.directory)
    }

    func prepare(runningVersion: String?) async throws -> Plan {
        let installed = installed
        let local = [installed, bundled].compactMap { $0 }.max { isNewer($1.version, than: $0.version) }
        let needsLocalInstall = local.map { service in
            runningVersion.map { isNewer(service.version, than: $0) } ?? true
        } ?? false

        let remote: Download?
        do {
            remote = try await latestDownload()
        } catch {
            if needsLocalInstall, let local {
                return .install(try stageCopy(of: local), replacing: installed)
            }
            throw InstallError.releaseCheck
        }

        if let remote, local.map({ isNewer(remote.version, than: $0.version) }) ?? true {
            return .install(try await stageDownload(remote), replacing: installed)
        }
        if needsLocalInstall, let local {
            return .install(try stageCopy(of: local), replacing: installed)
        }
        guard let local else { throw InstallError.unavailable }
        return .current(version: local.version)
    }

    private func installation(in directory: URL, id: UUID?) -> Installation? {
        guard let data = try? Data(contentsOf: directory.appendingPathComponent("service.json")),
              let manifest = try? JSONDecoder().decode(Manifest.self, from: data),
              validVersion(manifest.version),
              manifest.architecture == architecture,
              files.isExecutableFile(atPath: directory.appendingPathComponent("node").path),
              files.isReadableFile(atPath: directory.appendingPathComponent("dist/index.js").path),
              files.isReadableFile(atPath: directory.appendingPathComponent("dist/public/index.html").path),
              files.isReadableFile(atPath: directory.appendingPathComponent("node_modules/ws/package.json").path) else { return nil }
        return Installation(directory: directory, version: manifest.version, id: id)
    }

    private func stageCopy(of service: Installation) throws -> Installation {
        try stage(version: service.version) { destination in
            try files.copyItem(at: service.directory, to: destination)
        }
    }

    private func stage(version: String, write: (URL) throws -> Void) throws -> Installation {
        let id = UUID()
        let destination = root.appendingPathComponent(id.uuidString, isDirectory: true)
        try files.createDirectory(at: root, withIntermediateDirectories: true)
        do {
            try write(destination)
            guard let service = installation(in: destination, id: id),
                  service.version == version else { throw InstallError.invalidArchive }
            return service
        } catch {
            try? files.removeItem(at: destination)
            throw error
        }
    }

    private func latestDownload() async throws -> Download? {
        let endpoint = URL(string: "https://api.github.com/repos/\(repository)/releases?per_page=30")!
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("LinkBench", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw InstallError.releaseCheck
        }
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let releases = try decoder.decode([Release].self, from: data)
        let assetName = "LinkBench-service-macOS-\(architecture).zip"
        let downloads: [Download] = releases.compactMap { release in
            guard !release.draft, !release.prerelease, release.tagName.hasPrefix("service-v"),
                  let asset = release.assets.first(where: { $0.name == assetName }),
                  let digest = asset.digest, digest.range(of: "^sha256:[a-f0-9]{64}$", options: .regularExpression) != nil else {
                return nil
            }
            let version = String(release.tagName.dropFirst("service-v".count))
            guard validVersion(version) else { return nil }
            let url = URL(string: "https://github.com/\(repository)/releases/download/\(release.tagName)/\(assetName)")!
            return Download(version: version, url: url, digest: digest)
        }
        return downloads.max { isNewer($1.version, than: $0.version) }
    }

    private func stageDownload(_ download: Download) async throws -> Installation {
        let request = URLRequest(url: download.url, timeoutInterval: 60)
        let (archive, response) = try await URLSession.shared.download(for: request)
        defer { try? files.removeItem(at: archive) }
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              try sha256(of: archive) == download.digest else { throw InstallError.invalidArchive }

        let scratch = files.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try files.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: scratch) }
        let unzip = Process()
        unzip.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        unzip.arguments = ["-x", "-k", archive.path, scratch.path]
        unzip.standardError = FileHandle.nullDevice
        try unzip.run()
        unzip.waitUntilExit()
        guard unzip.terminationStatus == 0 else { throw InstallError.invalidArchive }
        return try stage(version: download.version) { destination in
            try files.moveItem(at: scratch.appendingPathComponent("Service", isDirectory: true), to: destination)
        }
    }

    private func sha256(of file: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var digest = SHA256()
        while let bytes = try handle.read(upToCount: 1024 * 1024), !bytes.isEmpty {
            digest.update(data: bytes)
        }
        return "sha256:" + digest.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private func validVersion(_ value: String) -> Bool {
        value.range(of: "^[0-9]+\\.[0-9]+\\.[0-9]+$", options: .regularExpression) != nil
    }

    private func isNewer(_ lhs: String, than rhs: String) -> Bool {
        lhs.compare(rhs, options: .numeric) == .orderedDescending
    }
}
