import AppKit
import ServiceManagement

final class LinkBench: NSObject, NSApplicationDelegate {
    private let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let popover = NSPopover()
    private let portField = NSTextField()
    private let saveButton = NSButton(title: "保存", target: nil, action: nil)
    private let openButton = NSButton(title: "打开应用", target: nil, action: nil)
    private let loginItem = NSButton(checkboxWithTitle: "开机自动启动", target: nil, action: nil)
    private let loginApproval = NSButton(title: "在系统设置中允许", target: nil, action: nil)
    private let autoOpenBrowser = NSButton(checkboxWithTitle: "启动后自动打开浏览器", target: nil, action: nil)
    private let githubButton = NSButton(title: "GitHub", target: nil, action: nil)
    private let githubURL = URL(string: "https://github.com/hbysgx/serialport-tool")!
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
    private var pending = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        signal(SIGPIPE, SIG_IGN)
        UserDefaults.standard.register(defaults: [browserPreference: true])
        openBrowserWhenReady = UserDefaults.standard.bool(forKey: browserPreference)
        configureInterface()
        applyDefaultLoginItem()
        refreshLoginItem()
        let savedPort = UserDefaults.standard.integer(forKey: portPreference)
        let port = (1...65535).contains(savedPort) ? savedPort : 8765
        portField.stringValue = String(port)
        startServer(port: port)
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        refreshLoginItem()
    }

    func applicationWillTerminate(_ notification: Notification) {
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

        let contentWidth = popoverWidth - 2 * popoverInset
        errorLabel.textColor = .systemRed
        errorLabel.preferredMaxLayoutWidth = contentWidth
        errorLabel.isHidden = true

        let portRow = NSStackView(views: [label, portField, saveButton])
        portRow.alignment = .firstBaseline
        portRow.spacing = 8

        let actions = NSStackView(views: [openButton, githubButton])
        actions.distribution = .equalSpacing
        actions.widthAnchor.constraint(equalToConstant: contentWidth).isActive = true

        let settings = NSStackView(views: [actions, portRow, loginItem, loginApproval, autoOpenBrowser, errorLabel])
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
        guard !pending else { return }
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

    private func startServer(port: Int) {
        guard let resources = Bundle.main.resourceURL else {
            showError("找不到应用资源")
            return
        }

        let child = Process()
        child.executableURL = resources.appendingPathComponent("node")
        child.arguments = [resources.appendingPathComponent("dist/index.js").path]
        child.currentDirectoryURL = resources
        var environment = ProcessInfo.processInfo.environment
        environment["LINKBENCH_DESKTOP"] = "1"
        environment["SERIAL_TOOL_PORT"] = String(port)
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
        } catch {
            serverStopped(child)
        }
    }

    private func serverStopped(_ child: Process) {
        guard process === child else { return }
        serverOutput?.readabilityHandler = nil
        serverOutput = nil
        serverInput = nil
        process = nil
        activePort = nil
        setPending(false)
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
            if let port = reply.port {
                activePort = port
                portField.stringValue = String(port)
                UserDefaults.standard.set(port, forKey: portPreference)
            }
            setPending(false)
            showError(reply.error)
            if reply.port != nil && openBrowserWhenReady {
                openBrowserWhenReady = false
                openBrowser()
            }
        }
    }

    private func setPending(_ value: Bool) {
        pending = value
        portField.isEnabled = !value
        saveButton.isEnabled = !value
        openButton.isEnabled = !value && activePort != nil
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
        let error: String?
    }
}

let app = NSApplication.shared
let delegate = LinkBench()
app.delegate = delegate
app.run()
