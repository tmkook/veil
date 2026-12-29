import AppKit
import Sparkle
import WebKit

// Only the explicit "Update now" action pre-authorizes this exact signed release.
// Scheduled checks keep Sparkle's standard confirmation and cancellation UI.
final class VeilUpdateDriver: SPUStandardUserDriver {
  var requestedVersion: String?
  private var installingRequestedVersion = false

  override func showUpdateFound(with appcastItem: SUAppcastItem, state: SPUUserUpdateState,
    reply: @escaping (SPUUserUpdateChoice) -> Void) {
    installingRequestedVersion = state.userInitiated && !appcastItem.isInformationOnlyUpdate &&
      requestedVersion == appcastItem.displayVersionString
    requestedVersion = nil
    if installingRequestedVersion { reply(.install) }
    else { super.showUpdateFound(with: appcastItem, state: state, reply: reply) }
  }

  override func showReady(toInstallAndRelaunch reply: @escaping (SPUUserUpdateChoice) -> Void) {
    if installingRequestedVersion { reply(.install) }
    else { super.showReady(toInstallAndRelaunch: reply) }
  }

  override func dismissUpdateInstallation() {
    requestedVersion = nil
    installingRequestedVersion = false
    super.dismissUpdateInstallation()
  }
}

final class Updates: NSObject, WKScriptMessageHandlerWithReply, SPUUpdaterDelegate {
  private var updater: SPUUpdater?
  private var driver: VeilUpdateDriver?
  private weak var view: WKWebView?
  private let origin: URL
  private var failed = false
  private var pendingInstall: (() -> Void)?

  private let acceleratorFile: URL

  init(origin: URL, root: URL) {
    self.origin = origin
    self.acceleratorFile = root.appendingPathComponent("download-accelerator")
  }

  // Change only the archive request. Sparkle verifies the original signed feed and ZIP.
  func updater(_ updater: SPUUpdater, willDownloadUpdate item: SUAppcastItem,
    with request: NSMutableURLRequest) {
    applyAccelerator(to: request)
  }

  func applyAccelerator(to request: NSMutableURLRequest) {
    guard let url = request.url, url.scheme == "https", url.host == "github.com",
      url.port == nil, url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
      url.path.hasPrefix("/tmkook/veil/releases/download/"),
      let prefix = try? String(contentsOf: acceleratorFile, encoding: .utf8),
      let allowed = Bundle.main.object(forInfoDictionaryKey: "VeilDownloadAccelerators") as? [String],
      allowed.contains(prefix), let target = URL(string: prefix + url.absoluteString)
    else { return }
    request.url = target
  }

  func start(in view: WKWebView) {
    self.view = view
    guard Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") != nil else { return }
    let driver = VeilUpdateDriver(hostBundle: .main, delegate: nil)
    let updater = SPUUpdater(hostBundle: .main, applicationBundle: .main, userDriver: driver, delegate: self)
    do {
      try updater.start()
      self.driver = driver
      self.updater = updater
    } catch {
      failed = true
      NSLog("Sparkle: %@", error.localizedDescription)
    }
  }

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
    switch action {
    case "status": break
    case let value where value.range(of: #"^install:v[0-9]+\.[0-9]+\.[0-9]+$"#, options: .regularExpression) != nil:
      guard let updater, updater.canCheckForUpdates else {
        replyHandler(nil, "Updater unavailable")
        return
      }
      driver?.requestedVersion = String(value.dropFirst("install:v".count))
      updater.checkForUpdates()
    case "enable", "disable": updater?.automaticallyChecksForUpdates = action == "enable"
    default:
      replyHandler(nil, "Unknown command")
      return
    }
    let state: [String: Any] = [
      "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "",
      "configured": updater != nil, "failed": failed,
      "auto": updater?.automaticallyChecksForUpdates ?? false,
      "checking": updater?.sessionInProgress ?? false, "waiting": pendingInstall != nil,
      "last": updater?.lastUpdateCheckDate?.timeIntervalSince1970 ?? 0,
    ]
    replyHandler(state, nil)
  }

  func updater(
    _ updater: SPUUpdater, shouldPostponeRelaunchForUpdate item: SUAppcastItem,
    untilInvokingBlock installHandler: @escaping () -> Void
  ) -> Bool {
    pendingInstall = installHandler
    DispatchQueue.main.async { self.resumeWhenIdle() }
    return true
  }

  private func resumeWhenIdle() {
    guard let view, let install = pendingInstall else { return }
    let probe = """
      if(document.querySelector('[data-update-blocked]')) return false;
      const response = await fetch('/update-ready');
      return response.ok && await response.json();
      """
    view.callAsyncJavaScript(probe, arguments: [:], in: nil, in: .page) { result in
      if case .success(let ready) = result, ready as? Bool == true {
        self.pendingInstall = nil
        install()
      } else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.resumeWhenIdle() }
      }
    }
  }
}
