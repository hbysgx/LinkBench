import AppKit
import ServiceManagement

final class LinkBench: NSObject, NSApplicationDelegate {
    private let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let popover = NSPopover()
    private let portField = NSTextField()
    private let saveButton = NSButton(title: "保存", target: nil, action: nil)
    private let openButton = NSButton(title: "打开应用", target: nil, action: nil)
    private let restartButton = NSButton(title: "重启应用", target: nil, action: nil)
    private let loginItem = NSButton(checkboxWithTitle: "开机自动启动", target: nil, action: nil)
    private let loginApproval = NSButton(title: "在系统设置中允许", target: nil, action: nil)
    private let autoOpenBrowser = NSButton(checkboxWithTitle: "启动后自动打开浏览器", target: nil, action: nil)
    private let githubButton = NSButton(title: "GitHub", target: nil, action: nil)
    private let githubURL = URL(string: "https://github.com/hbysgx/LinkBench")!
    private let workDirectoryButton = NSButton(title: "打开工作目录", target: nil, action: nil)
    private let serviceButton = NSButton(title: "重新安装", target: nil, action: nil)
    private let quitButton = NSButton(title: "退出 LinkBench", target: nil, action: nil)
    private let serviceStatusLabel = NSTextField(wrappingLabelWithString: "")
    private let serviceStore = LinkBenchService()
    private let errorLabel = NSTextField(wrappingLabelWithString: "")
    private let portPreference = "WebServerPort"
    private let browserPreference = "OpenBrowserOnLaunch"
    private let loginDefaultAppliedPreference = "LoginItemDefaultApplied"
    private let popoverWidth: CGFloat = 264
    private let popoverInset: CGFloat = 14
    private var openBrowserWhenReady = false
    private var settings: NSStackView?

    private var process: Process?
    private var serverInput: FileHandle?
    private var serverOutput: FileHandle?
    private var outputBuffer = Data()
    private var activePort: Int?
    private var workDirectory: URL?
    private var pending = false
    private var serviceBusy = false
    private var runningService: LinkBenchService.Installation?
    private var serviceChange: ServiceChange?
    private var restoringService = false
    private var startupTimeout: DispatchWorkItem?
    private var manualRestart: ManualRestart?

    private enum ManualRestart {
        case stopping(port: Int)
        case starting
    }

    private struct ServiceChange {
        let next: LinkBenchService.Installation
        let previous: LinkBenchService.Installation?
        let replacing: LinkBenchService.Installation?
        let port: Int
        let updating: Bool
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        signal(SIGPIPE, SIG_IGN)
        UserDefaults.standard.register(defaults: [browserPreference: true])
        openBrowserWhenReady = UserDefaults.standard.bool(forKey: browserPreference)
        configureInterface()
        applyDefaultLoginItem()
        refreshLoginItem()
        portField.stringValue = String(savedPort)
        startServer(port: savedPort)
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        refreshLoginItem()
    }

    func applicationWillTerminate(_ notification: Notification) {
        startupTimeout?.cancel()
        serverOutput?.readabilityHandler = nil
        try? serverInput?.close()
        if let process, process.isRunning {
            process.terminate()
        }
    }

    private func configureInterface() {
        if let button = statusItem.button {
            button.image = NSImage(systemSymbolName: "link", accessibilityDescription: "链路调试台")
            button.toolTip = "链路调试台 · LinkBench"
            button.target = self
            button.action = #selector(showSettings)
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }

        let label = NSTextField(labelWithString: "服务端口")
        label.setAccessibilityLabel("服务端口")
        portField.setAccessibilityLabel("服务端口")
        portField.alignment = .right
        portField.target = self
        portField.action = #selector(savePort)
        portField.widthAnchor.constraint(equalToConstant: 70).isActive = true
        saveButton.target = self
        saveButton.action = #selector(savePort)
        openButton.target = self
        openButton.action = #selector(openBrowser)
        openButton.toolTip = "在浏览器中打开链路调试台"
        restartButton.target = self
        restartButton.action = #selector(restartApplication)
        restartButton.toolTip = "重启后台服务并在浏览器中打开页面"
        loginItem.target = self
        loginItem.action = #selector(toggleLoginItem)
        loginApproval.target = self
        loginApproval.action = #selector(openLoginSettings)
        loginApproval.bezelStyle = .inline
        loginApproval.isHidden = true
        autoOpenBrowser.target = self
        autoOpenBrowser.action = #selector(toggleAutoOpenBrowser)
        autoOpenBrowser.state = openBrowserWhenReady ? .on : .off
        githubButton.target = self
        githubButton.action = #selector(openGitHub)
        githubButton.toolTip = "在浏览器中打开 GitHub 仓库"
        githubButton.setAccessibilityLabel("打开 GitHub 仓库")
        if let iconURL = Bundle.main.url(forResource: "GitHub", withExtension: "svg"),
           let icon = NSImage(contentsOf: iconURL) {
            icon.isTemplate = true
            githubButton.image = icon
            githubButton.imagePosition = .imageOnly
        }

        workDirectoryButton.target = self
        workDirectoryButton.action = #selector(openWorkDirectory)
        workDirectoryButton.toolTip = "在 Finder 中打开会话和配置目录"
        serviceButton.target = self
        serviceButton.action = #selector(installOrUpdateService)
        serviceButton.toolTip = "安装 LinkBench 服务或检查服务更新"
        quitButton.target = NSApp
        quitButton.action = #selector(NSApplication.terminate(_:))
        quitButton.toolTip = "停止后台服务并退出 LinkBench"

        let contentWidth = popoverWidth - 2 * popoverInset
        serviceStatusLabel.preferredMaxLayoutWidth = contentWidth
        serviceStatusLabel.isHidden = true
        errorLabel.textColor = .systemRed
        errorLabel.preferredMaxLayoutWidth = contentWidth
        errorLabel.isHidden = true

        let portRow = NSStackView(views: [label, portField, saveButton])
        portRow.alignment = .firstBaseline
        portRow.spacing = 8

        let appActions = NSStackView(views: [openButton, restartButton])
        appActions.spacing = 6
        let actions = NSStackView(views: [appActions, githubButton])
        actions.distribution = .equalSpacing
        actions.widthAnchor.constraint(equalToConstant: contentWidth).isActive = true

        let serviceActions = NSStackView(views: [serviceButton, quitButton])
        serviceActions.spacing = 8

        let settings = NSStackView(views: [
            actions, portRow, loginItem, loginApproval, autoOpenBrowser, errorLabel,
            workDirectoryButton, serviceStatusLabel, serviceActions
        ])
        settings.orientation = .vertical
        settings.alignment = .leading
        settings.spacing = 10
        settings.edgeInsets = NSEdgeInsets(
            top: popoverInset, left: popoverInset, bottom: popoverInset, right: popoverInset
        )
        settings.translatesAutoresizingMaskIntoConstraints = false

        let controller = NSViewController()
        controller.view = NSView()
        controller.view.addSubview(settings)
        NSLayoutConstraint.activate([
            settings.topAnchor.constraint(equalTo: controller.view.topAnchor),
            settings.bottomAnchor.constraint(equalTo: controller.view.bottomAnchor),
            settings.leadingAnchor.constraint(equalTo: controller.view.leadingAnchor),
            settings.trailingAnchor.constraint(equalTo: controller.view.trailingAnchor),
            errorLabel.widthAnchor.constraint(equalToConstant: contentWidth),
            serviceStatusLabel.widthAnchor.constraint(equalToConstant: contentWidth),
            controller.view.widthAnchor.constraint(equalToConstant: popoverWidth),
        ])
        popover.behavior = .transient
        popover.contentViewController = controller
        self.settings = settings
        resizePopover()
    }

    @objc private func showSettings(_ button: NSStatusBarButton) {
        if NSApp.currentEvent?.type == .rightMouseUp {
            let menu = NSMenu()
            let quit = menu.addItem(withTitle: "退出链路调试台", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
            quit.target = NSApp
            menu.popUp(positioning: nil, at: NSPoint(x: 0, y: button.bounds.minY), in: button)
        } else if popover.isShown {
            popover.performClose(nil)
        } else {
            refreshLoginItem()
            NSApp.activate(ignoringOtherApps: true)
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        }
    }

    @objc private func savePort() {
        let value = portField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let port = Int(value), (1...65535).contains(port) else {
            showError("请输入 1–65535 之间的整数端口")
            return
        }
        guard !pending, !serviceBusy else { return }
        guard let serverInput else {
            startServer(port: port)
            return
        }

        showError(nil)
        setPending(true)
        do {
            try serverInput.write(contentsOf: Data("\(port)\n".utf8))
        } catch {
            setPending(false)
            showError("无法连接本地服务，请重试")
        }
    }

    @objc private func openBrowser() {
        guard let activePort,
              let url = URL(string: "http://127.0.0.1:\(activePort)/") else { return }
        if !NSWorkspace.shared.open(url) {
            showError("无法打开默认浏览器")
        }
    }

    @objc private func openWorkDirectory() {
        let files = FileManager.default
        let directory: URL
        if let workDirectory {
            directory = workDirectory
        } else if let configured = configuredWorkDirectory {
            directory = URL(fileURLWithPath: configured, isDirectory: true, relativeTo: runningService?.directory).standardizedFileURL
        } else {
            directory = defaultWorkDirectory
        }

        if !files.fileExists(atPath: directory.path) {
            showError("工作目录尚未就绪")
        } else if !NSWorkspace.shared.open(directory) {
            showError("无法在 Finder 中打开工作目录")
        }
    }

    @objc private func openGitHub() {
        if !NSWorkspace.shared.open(githubURL) {
            showError("无法打开 GitHub 仓库")
        }
    }

    @objc private func toggleAutoOpenBrowser() {
        let enabled = autoOpenBrowser.state == .on
        UserDefaults.standard.set(enabled, forKey: browserPreference)
        if !enabled {
            openBrowserWhenReady = false
        }
    }

    private func applyDefaultLoginItem() {
        guard #available(macOS 13.0, *) else { return }
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: loginDefaultAppliedPreference) else { return }

        // Apply the default once so a later opt-out in LinkBench or System Settings is respected.
        defaults.set(true, forKey: loginDefaultAppliedPreference)
        let service = SMAppService.mainApp
        let status = service.status
        guard status != .enabled && status != .requiresApproval else { return }
        do {
            try service.register()
        } catch {
            NSLog("LinkBench: could not register the default login item: %@", error.localizedDescription)
        }
    }

    private func refreshLoginItem() {
        guard #available(macOS 13.0, *) else {
            loginItem.isEnabled = false
            loginItem.toolTip = "需要 macOS 13 或更新版本"
            return
        }
        let status = SMAppService.mainApp.status
        loginItem.state = status == .enabled || status == .requiresApproval ? .on : .off
        loginApproval.isHidden = status != .requiresApproval
        resizePopover()
    }

    @objc private func toggleLoginItem() {
        guard #available(macOS 13.0, *) else { return }
        let service = SMAppService.mainApp
        do {
            if loginItem.state == .on {
                try service.register()
            } else {
                try service.unregister()
            }
            showError(nil)
        } catch {
            showError(service.status == .requiresApproval ? nil : "无法更改开机启动设置")
        }
        refreshLoginItem()
    }

    @objc private func openLoginSettings() {
        if #available(macOS 13.0, *) {
            SMAppService.openSystemSettingsLoginItems()
        }
    }

    private var defaultWorkDirectory: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".linkbench", isDirectory: true)
    }

    private var configuredWorkDirectory: String? {
        let environment = ProcessInfo.processInfo.environment
        return [environment["LINKBENCH_DATA_DIR"], environment["SERIAL_TOOL_DATA_DIR"]]
            .compactMap { $0 }.first { !$0.isEmpty }
    }

    private var savedPort: Int {
        let port = UserDefaults.standard.integer(forKey: portPreference)
        return (1...65535).contains(port) ? port : 8765
    }

    @objc private func restartApplication() {
        guard !pending, !serviceBusy else { return }
        let port = activePort ?? savedPort
        serviceBusy = true
        setPending(true)
        showServiceStatus("正在重启后台服务…")
        if let process, process.isRunning {
            manualRestart = .stopping(port: port)
            process.terminate()
        } else {
            restartServer(port: port, using: runningService)
        }
    }

    private func restartServer(port: Int, using service: LinkBenchService.Installation?) {
        manualRestart = .starting
        startServer(port: port, using: service)
    }

    private func finishRestart(error: String? = nil) {
        manualRestart = nil
        finishServiceChange(error ?? "后台服务已重启", isError: error != nil)
    }

    @objc private func installOrUpdateService() {
        guard !pending, !serviceBusy else { return }
        serviceBusy = true
        setPending(false)
        let currentVersion = activePort != nil && process?.isRunning == true ? runningService?.version : nil
        showServiceStatus(currentVersion == nil ? "正在安装服务…" : "正在检查服务更新…")

        let store = serviceStore
        Task { @MainActor in
            do {
                let plan = try await Task.detached(priority: .userInitiated) { try await store.prepare(runningVersion: currentVersion) }.value
                switch plan {
                case let .current(version):
                    finishServiceChange("服务已是最新版本 \(version)")
                case let .install(next, replacing):
                    let updating = currentVersion != nil || replacing != nil
                    showServiceStatus(updating ? "正在启动新版服务…" : "正在启动已安装的服务…")
                    let port = activePort ?? savedPort
                    serviceChange = ServiceChange(
                        next: next, previous: runningService, replacing: replacing, port: port, updating: updating
                    )
                    setPending(true)
                    if let process, process.isRunning {
                        process.terminate()
                    } else {
                        startServer(port: port, using: next)
                    }
                }
            } catch {
                NSLog("LinkBench service install: %@", error.localizedDescription)
                let message = (error as? LinkBenchService.InstallError)?.errorDescription
                    ?? "服务安装或更新失败，请检查网络和本地存储后重试"
                finishServiceChange(message, isError: true)
            }
        }
    }

    private func finishServiceChange(_ message: String, isError: Bool = false) {
        serviceBusy = false
        setPending(pending)
        showServiceStatus(message, isError: isError)
    }

    private func showServiceStatus(_ message: String, isError: Bool = false) {
        serviceStatusLabel.stringValue = message
        serviceStatusLabel.textColor = isError ? .systemRed : .secondaryLabelColor
        serviceStatusLabel.isHidden = false
        resizePopover()
    }

    private func startServer(port: Int, using requestedService: LinkBenchService.Installation? = nil) {
        guard let service = requestedService ?? serviceStore.installed ?? serviceStore.bundled else {
            setPending(false)
            let message = "找不到本地服务，请点击「重新安装」"
            if case .starting? = manualRestart { finishRestart(error: message) }
            else { showError(message) }
            return
        }

        let child = Process()
        child.executableURL = service.directory.appendingPathComponent("node")
        child.arguments = [service.directory.appendingPathComponent("dist/index.js").path]
        child.currentDirectoryURL = service.directory
        var environment = ProcessInfo.processInfo.environment
        environment["LINKBENCH_DESKTOP"] = "1"
        environment["LINKBENCH_PORT"] = String(port)
        environment["SERIAL_TOOL_PORT"] = String(port)
        // 兼容旧版服务在更新失败后的回退，使用已经迁移的数据。
        if let directory = configuredWorkDirectory ?? (FileManager.default.fileExists(atPath: defaultWorkDirectory.path)
            ? defaultWorkDirectory.path : nil) {
            environment["LINKBENCH_DATA_DIR"] = directory
            environment["SERIAL_TOOL_DATA_DIR"] = directory
        }
        child.environment = environment

        let input = Pipe()
        let output = Pipe()
        child.standardInput = input
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice
        child.terminationHandler = { [weak self] child in
            DispatchQueue.main.async { self?.serverStopped(child) }
        }

        process = child
        runningService = service
        serverInput = input.fileHandleForWriting
        serverOutput = output.fileHandleForReading
        outputBuffer.removeAll()
        output.fileHandleForReading.readabilityHandler = { [weak self, weak child] handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
            } else {
                DispatchQueue.main.async {
                    guard let self, let child, self.process === child else { return }
                    self.receive(data)
                }
            }
        }

        showError(nil)
        setPending(true)
        do {
            try child.run()
            let timeout = DispatchWorkItem { [weak self, weak child] in
                guard let self, let child, self.process === child, child.isRunning else { return }
                child.terminate()
            }
            startupTimeout = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 12, execute: timeout)
        } catch {
            serverStopped(child)
        }
    }

    private func serverStopped(_ child: Process) {
        guard process === child else { return }
        startupTimeout?.cancel()
        startupTimeout = nil
        serverOutput?.readabilityHandler = nil
        serverOutput = nil
        serverInput = nil
        process = nil
        activePort = nil

        let stoppedService = runningService
        runningService = nil
        if case let .stopping(port)? = manualRestart {
            restartServer(port: port, using: stoppedService)
            return
        }
        if case .starting? = manualRestart {
            setPending(false)
            finishRestart(error: "后台服务重启失败")
            return
        }
        if let change = serviceChange {
            if stoppedService?.id == change.next.id {
                serviceChange = nil
                serviceStore.discard(change.next)
                if let previous = change.previous ?? serviceStore.installed ?? serviceStore.bundled {
                    restoringService = true
                    showServiceStatus("新服务启动失败，正在恢复原服务", isError: true)
                    startServer(port: change.port, using: previous)
                } else {
                    setPending(false)
                    finishServiceChange("服务启动失败，请重试", isError: true)
                }
            } else {
                startServer(port: change.port, using: change.next)
            }
            return
        }

        setPending(false)
        if restoringService {
            restoringService = false
            finishServiceChange("新服务启动失败，原服务也未能启动", isError: true)
        }
        showError("本地服务已停止，保存端口可重新启动")
    }

    private func receive(_ data: Data) {
        outputBuffer.append(data)
        while let newline = outputBuffer.firstIndex(of: 10) {
            let line = String(decoding: outputBuffer[..<newline], as: UTF8.self)
            outputBuffer.removeSubrange(...newline)
            let prefix = "LINKBENCH "
            guard line.hasPrefix(prefix),
                  let reply = try? JSONDecoder().decode(ServerReply.self, from: Data(line.dropFirst(prefix.count).utf8)) else {
                continue
            }
            startupTimeout?.cancel()
            startupTimeout = nil
            if let change = serviceChange, runningService?.id == change.next.id, reply.error != nil {
                if let process, process.isRunning { process.terminate() }
                return
            }
            if let port = reply.port {
                activePort = port
                workDirectory = reply.directory.map { URL(fileURLWithPath: $0, isDirectory: true) }
                portField.stringValue = String(port)
                UserDefaults.standard.set(port, forKey: portPreference)
                if let change = serviceChange, runningService?.id == change.next.id {
                    serviceStore.complete(change.next, replacing: change.replacing)
                    serviceChange = nil
                    let action = change.updating ? "更新" : "安装"
                    finishServiceChange("服务\(action)完成 · \(change.next.version)")
                }
            }
            setPending(false)
            showError(reply.error)
            if restoringService {
                restoringService = false
                let message = reply.port == nil
                    ? "新服务启动失败，原服务也未能启动"
                    : "新服务启动失败，已恢复原服务"
                finishServiceChange(message, isError: true)
            }
            var openAfterRestart = false
            if case .starting? = manualRestart {
                openAfterRestart = reply.port != nil
                finishRestart(error: reply.error)
            }
            if reply.port != nil && (openBrowserWhenReady || openAfterRestart) {
                openBrowserWhenReady = false
                openBrowser()
            }
        }
    }

    private func setPending(_ value: Bool) {
        pending = value
        portField.isEnabled = !value && !serviceBusy
        saveButton.isEnabled = !value && !serviceBusy
        openButton.isEnabled = !value && activePort != nil
        restartButton.isEnabled = !value && !serviceBusy
        serviceButton.isEnabled = !value && !serviceBusy
    }

    private func showError(_ message: String?) {
        errorLabel.stringValue = message ?? ""
        errorLabel.isHidden = message == nil
        resizePopover()
    }

    private func resizePopover() {
        guard let settings else { return }
        popover.contentSize = NSSize(width: popoverWidth, height: settings.fittingSize.height)
    }

    private struct ServerReply: Decodable {
        let port: Int?
        let directory: String?
        let error: String?
    }
}

@main
enum LinkBenchApplication {
    static func main() {
        let app = NSApplication.shared
        let delegate = LinkBench()
        app.delegate = delegate
        app.run()
    }
}
