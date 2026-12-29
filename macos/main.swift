import AppKit
import ServiceManagement
import WebKit

final class LoginItem: NSObject, WKScriptMessageHandlerWithReply {
  private let origin: URL
  init(origin: URL) { self.origin = origin }
  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void
  ) {
    let frame = message.frameInfo.securityOrigin
    guard message.frameInfo.isMainFrame, frame.protocol == origin.scheme, frame.host == origin.host,
      frame.port == origin.port, let action = message.body as? String
    else {
      replyHandler(nil, "Invalid origin")
      return
    }
    guard #available(macOS 13.0, *) else {
      replyHandler(
        ["supported": false, "enabled": false, "requiresApproval": false, "failed": false], nil)
      return
    }
    var failed = false
    do {
      switch action {
      case "status": break
      case "enable": try SMAppService.mainApp.register()
      case "disable": try SMAppService.mainApp.unregister()
      default:
        replyHandler(nil, "Unknown command")
        return
      }
    } catch {
      failed = true
      NSLog("LoginItem: %@", error.localizedDescription)
    }
    let status = SMAppService.mainApp.status
    replyHandler(
      [
        "supported": true,
        "enabled": status == .enabled || status == .requiresApproval,
        "requiresApproval": status == .requiresApproval,
        "failed": failed,
      ], nil)
  }
}

final class Studio: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate {
  let server = Process()
  let pipe = Pipe()
  let smoke = CommandLine.arguments.contains("--smoke-test")
  let token = UUID().uuidString + UUID().uuidString
  lazy var origin = URL(string: "http://127.0.0.1:\(smoke ? Int.random(in: 49152...65535) : 48739)")!
  lazy var updates = Updates(origin: origin, root: root)
  lazy var loginItem = LoginItem(origin: origin)
  var window: NSWindow!
  var view: WKWebView!
  var statusItem: NSStatusItem?
  var root: URL!
  var stopping = false
  var loaded = false
  var tested = false

  func applicationDidFinishLaunching(_ notification: Notification) {
    let menu = NSMenu()
    let appMenu = NSMenu()
    let newProfileItem = NSMenuItem(
      title: "新建窗口", action: #selector(menuNewProfile), keyEquivalent: "n")
    newProfileItem.target = self
    appMenu.addItem(newProfileItem)
    let closeAllItem = NSMenuItem(
      title: "关闭全部", action: #selector(menuCloseAll), keyEquivalent: "w")
    closeAllItem.keyEquivalentModifierMask = [.command, .shift]
    closeAllItem.target = self
    appMenu.addItem(closeAllItem)
    appMenu.addItem(.separator())
    let settingsItem = NSMenuItem(
      title: "设置…", action: #selector(menuOpenSettings), keyEquivalent: ",")
    settingsItem.target = self
    appMenu.addItem(settingsItem)
    appMenu.addItem(.separator())
    appMenu.addItem(
      withTitle: "退出应用", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let first = NSMenuItem()
    menu.addItem(first)
    first.submenu = appMenu
    let edit = NSMenu(title: "编辑")
    for (title, action, key) in [
      ("撤销", "undo:", "z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"), ("粘贴", "paste:", "v"),
      ("全选", "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
    }
    let second = NSMenuItem()
    menu.addItem(second)
    second.submenu = edit
    NSApp.mainMenu = menu
    if !smoke { setupTray() }

    let fm = FileManager.default
    let base = Bundle.main.resourceURL!.appendingPathComponent("studio")
    root =
      smoke
      ? fm.temporaryDirectory.appendingPathComponent("studio-" + UUID().uuidString)
      : fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(
        "Veil")
    let config = WKWebViewConfiguration()
    // Some SDKs omit this WebKit property even when the runtime supports it.
    if #available(macOS 15.0, *),
      config.responds(to: NSSelectorFromString("setWritingToolsBehavior:"))
    {
      config.setValue(NSWritingToolsBehavior.none.rawValue, forKey: "writingToolsBehavior")
    }
    if smoke { config.websiteDataStore = .nonPersistent() }
    config.userContentController.addScriptMessageHandler(
      updates, contentWorld: .page, name: "appUpdates")
    config.userContentController.addScriptMessageHandler(
      loginItem, contentWorld: .page, name: "launchAtLogin")
    view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = self
    view.uiDelegate = self
    let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 860)
    window = NSWindow(
      contentRect: NSRect(
        x: 0, y: 0, width: min(1300, screen.width * 0.92), height: min(900, screen.height * 0.9)),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false
    )
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.title = "Veil"
    window.minSize = NSSize(width: 740, height: 520)
    window.contentView = view
    window.center()
    if !smoke {
      window.setFrameAutosaveName("Studio")
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    }
    server.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/bun")
    server.currentDirectoryURL = base
    var env = ProcessInfo.processInfo.environment
    env["PROFILE_ROOT"] = root.path
    env["PORT"] = String(origin.port!)
    env["STUDIO_DESKTOP_SECRET"] = token
    env["BUN_INSTALL_AUTO"] = "disable"
    env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"
    server.environment = env
    server.arguments = ["--no-install", "src/main.ts"]
    server.standardOutput = pipe
    server.terminationHandler = { [weak self] _ in
      DispatchQueue.main.async {
        guard let self, !self.stopping else { return }
        self.fail("本地服务已停止。请确认端口 48739 可用，并重新打开应用。")
      }
    }
    do {
      try fm.createDirectory(
        at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      try server.run()
    } catch {
      fail(error.localizedDescription)
      return
    }
    DispatchQueue.global().async {
      var data = Data()
      while true {
        let bytes = self.pipe.fileHandleForReading.availableData
        if bytes.isEmpty { return }
        data.append(bytes)
        if String(decoding: data, as: UTF8.self).contains(self.origin.absoluteString + "\n") {
          DispatchQueue.main.async { self.connect() }
          return
        }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 25) {
      if (!self.loaded || self.smoke) && !self.stopping { self.fail("工作台启动超时。") }
    }
  }
  func connect() {
    let cookie = HTTPCookie(properties: [
      .name: "studio_session", .value: token, .domain: "127.0.0.1", .path: "/", .discard: "TRUE",
      HTTPCookiePropertyKey("HttpOnly"): "TRUE",
    ])!
    view.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) {
      self.view.load(URLRequest(url: self.origin))
    }
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    let u = action.request.url
    if u?.scheme == origin.scheme && u?.host == origin.host && u?.port == origin.port {
      decisionHandler(.allow)
      return
    }
    if let u, u.scheme == "https", action.navigationType == .linkActivated {
      NSWorkspace.shared.open(u)
    }
    decisionHandler(.cancel)
  }
  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let u = navigationAction.request.url, u.scheme == "https" {
      NSWorkspace.shared.open(u)
    }
    return nil
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { checkUI() }
  func checkUI() {
    if loaded || stopping { return }
    view.evaluateJavaScript("document.querySelector('#app button') !== null") { value, _ in
      guard value as? Bool == true else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.checkUI() }
        return
      }
      self.loaded = true
      self.updates.start(in: self.view)
      if self.smoke {
        self.view.evaluateJavaScript(
          "document.querySelector('button.settings').click();document.title"
        ) { value, error in
          guard error == nil else {
            self.fail("settings failed")
            return
          }
          print("WKWebView ready:", value ?? "")
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            self.view.evaluateJavaScript("document.querySelector('#settings').open") { shown, _ in
              guard shown as? Bool == true else {
                self.fail("Settings failed")
                return
              }
              print("Settings: true")
              let probe = """
                const status = await window.webkit.messageHandlers.appUpdates.postMessage("status");
                if (!status.build || status.failed || status.configured !== \(Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") != nil)) throw Error("Update bridge failed");
                if (!await (await fetch('/update-ready')).json()) throw Error("Unexpected update lock");
                const select = document.querySelector('#pref-accelerator');
                if (!select || select.value !== "" || select.options.length !== 5) throw Error("Missing accelerator");
                const saved = await fetch("/settings/download-accelerator", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accelerator:select.options[4].value})});
                if (!saved.ok) throw Error("Accelerator save failed");
                const search = document.querySelector('input[type="search"]');
                if (!search || search.spellcheck || search.getAttribute('autocorrect') !== 'off' ||
                    search.getAttribute('autocapitalize') !== 'off') throw Error("Input correction enabled");
                const fields = new URLSearchParams({
                  name:"Temporary QA",tag:"macOS",device:"Windows",locale:"zh-CN",
                  timezoneId:"Asia/Shanghai",colorScheme:"light",action:"save"
                });
                const response = await fetch("/create",{method:"POST",body:fields});
                if(!response.ok) throw Error("Save failed: "+response.status);
                const {created}=await response.json();
                const data=await (await fetch("/api")).json();
                if(!data.profiles.some(p=>p.id===created && p.tag==="macOS")) throw Error("Reload failed");
                return created;
                """
              self.view.callAsyncJavaScript(probe, arguments: [:], in: nil, in: .page) { result in
                if case .success(let value) = result, let id = value as? String,
                  UUID(uuidString: id) != nil
                {
                  let source = "https://github.com/tmkook/veil/releases/download/v0.0.1/Veil-v0.0.1-arm64.zip"
                  let request = NSMutableURLRequest(url: URL(string: source)!)
                  self.updates.applyAccelerator(to: request)
                  guard self.updates.responds(to: NSSelectorFromString("updater:willDownloadUpdate:withRequest:")),
                    request.url?.absoluteString == "https://moeyy.cn/gh-proxy/" + source else {
                    self.fail("Sparkle download accelerator failed")
                    return
                  }
                  print("Update bridge and download accelerator: ready")
                  let file = self.root.appendingPathComponent(id + ".json")
                  self.tested = FileManager.default.fileExists(atPath: file.path)
                }
                print("Saved temporary profile:", self.tested)
                NSApp.terminate(nil)
              }
            }
          }
        }
      }
    }
  }
  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) { fail(error.localizedDescription) }
  func webView(
    _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "确认")
    alert.addButton(withTitle: "取消")
    alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }
  func webView(
    _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = message
    alert.beginSheetModal(for: window) { _ in completionHandler() }
  }
  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
  }
  func fail(_ message: String) {
    if stopping { return }
    if smoke {
      print("FAILED:", message)
    } else {
      let alert = NSAlert()
      alert.messageText = message
      alert.runModal()
    }
    NSApp.terminate(nil)
  }
  private func setupTray() {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    if let button = item.button {
      button.toolTip = "Veil"
      if let icon = NSApp.applicationIconImage?.copy() as? NSImage {
        icon.size = NSSize(width: 18, height: 18)
        button.image = icon
      } else {
        button.title = "Veil"
      }
    }
    let trayMenu = NSMenu()
    let settingsItem = NSMenuItem(
      title: "设置", action: #selector(menuOpenSettings), keyEquivalent: "")
    settingsItem.target = self
    trayMenu.addItem(settingsItem)
    trayMenu.addItem(.separator())
    let quitItem = NSMenuItem(
      title: "退出", action: #selector(menuQuit), keyEquivalent: "")
    quitItem.target = self
    trayMenu.addItem(quitItem)
    item.menu = trayMenu
    statusItem = item
  }
  private func showMainWindow() {
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
  private func dispatchMenuAction(_ action: String, showWindow: Bool = true) {
    if showWindow { showMainWindow() }
    guard loaded, !stopping else { return }
    view.evaluateJavaScript(
      "window.dispatchEvent(new CustomEvent('veil:menu', { detail: '\(action)' }))"
    )
  }
  @objc func menuOpenSettings() { dispatchMenuAction("open-settings", showWindow: true) }
  @objc func menuNewProfile() { dispatchMenuAction("new-profile", showWindow: true) }
  @objc func menuCloseAll() { dispatchMenuAction("close-all", showWindow: false) }
  @objc func menuQuit() { NSApp.terminate(nil) }
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if smoke { return true }
    sender.orderOut(nil)
    return false
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag && !smoke { showMainWindow() }
    return true
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
  func applicationWillTerminate(_ notification: Notification) {
    stopping = true
    if server.isRunning {
      server.terminate()
      server.waitUntilExit()
    }
    if smoke {
      if let root { try? FileManager.default.removeItem(at: root) }
      if !tested { exit(1) }
    }
  }
}
let app = NSApplication.shared
let studio = Studio()
app.setActivationPolicy(studio.smoke ? .accessory : .regular)
app.delegate = studio
app.run()
