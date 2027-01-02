//
//  WebKitDelegate.swift
//  Sky
//

import Foundation
import WebKit

class DownloadableWKWebView: WKWebView {
    weak var imageDownloadDelegate: WebKitDelegate?

    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        super.willOpenMenu(menu, with: event)

        guard let imageURL = imageDownloadDelegate?.contextMenuImageURL else {
            return
        }

        if let downloadItem = menu.items.first(where: { $0.title == "Download Image" }) {
            downloadItem.target = self
            downloadItem.action = #selector(downloadImageFromContextMenu(_:))
            downloadItem.representedObject = imageURL
            return
        }

        let downloadItem = NSMenuItem(
            title: "Download Image",
            action: #selector(downloadImageFromContextMenu(_:)),
            keyEquivalent: ""
        )
        downloadItem.target = self
        downloadItem.representedObject = imageURL
        menu.addItem(.separator())
        menu.addItem(downloadItem)
    }

    @objc private func downloadImageFromContextMenu(_ sender: NSMenuItem) {
        guard let imageURL = sender.representedObject as? URL else {
            return
        }
        imageDownloadDelegate?.downloadImage(from: imageURL)
    }
}

class WebKitDelegate: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    weak var webView: WKWebView?
    var contextMenuImageURL: URL?
    private var downloadDestinations: [ObjectIdentifier: URL] = [:]

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "imageContextMenu",
              let details = message.body as? [String: Any] else {
            return
        }
        NSLog("WKWebView context menu target: %@", details as NSDictionary)
        if let imageURLString = details["imageURL"] as? String,
           !imageURLString.isEmpty {
            contextMenuImageURL = URL(string: imageURLString)
        } else {
            contextMenuImageURL = nil
        }
    }

    func downloadImage(from url: URL) {
        guard #available(macOS 11.3, *), let webView else {
            NSLog("Cannot download image with this macOS version: %@", url.absoluteString)
            return
        }

        NSLog("Starting image download: %@", url.absoluteString)
        webView.startDownload(using: URLRequest(url: url)) { download in
            download.delegate = self
        }
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let downloadsDirectory = FileManager.default.urls(
            for: .downloadsDirectory,
            in: .userDomainMask
        ).first!
        let safeSuggestedFilename = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        let filename = safeSuggestedFilename.isEmpty ? "image" : safeSuggestedFilename
        let filenameWithoutExtension = (filename as NSString).deletingPathExtension
        let fileExtension = (filename as NSString).pathExtension

        var destination = downloadsDirectory.appendingPathComponent(filename)
        var suffix = 2
        while FileManager.default.fileExists(atPath: destination.path) {
            let candidateName = fileExtension.isEmpty
                ? "\(filenameWithoutExtension) \(suffix)"
                : "\(filenameWithoutExtension) \(suffix).\(fileExtension)"
            destination = downloadsDirectory.appendingPathComponent(candidateName)
            suffix += 1
        }

        downloadDestinations[ObjectIdentifier(download)] = destination
        NSLog("Saving image download to: %@", destination.path)
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let destination = downloadDestinations.removeValue(forKey: ObjectIdentifier(download)) else {
            NSLog("Image download finished without a recorded destination")
            return
        }

        let downloadedFilePath = destination.resolvingSymlinksInPath().path
        DistributedNotificationCenter.default().post(
            name: Notification.Name("com.apple.DownloadFileFinished"),
            object: downloadedFilePath
        )
        NSLog("Image download finished: %@", downloadedFilePath)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadDestinations.removeValue(forKey: ObjectIdentifier(download))
        NSLog("Image download failed: %@", error.localizedDescription)
    }

    private func isBlueskyCDNImage(_ url: URL) -> Bool {
        url.host == "cdn.bsky.app" && url.path.hasPrefix("/img/")
    }

    // Handle opening links in a new window
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if #available(macOS 11.0, *), navigationAction.shouldPerformDownload {
            NSLog(
                "WKWebView download requested: %@",
                navigationAction.request.url?.absoluteString ?? "<no URL>"
            )
        }

        if navigationAction.navigationType == WKNavigationType.linkActivated {
            let requestURL = navigationAction.request.url!
            if isBlueskyCDNImage(requestURL) {
                decisionHandler(.cancel)
                downloadImage(from: requestURL)
                return
            }

            decisionHandler(WKNavigationActionPolicy.cancel)
            let appViewHost = AppDelegate.shared.getAppViewHost()
            let host = requestURL.host!
            if host == appViewHost {
                webView.load(navigationAction.request)
            } else if host == "staging.bsky.app" && appViewHost == "bsky.app" {
                var urlString = requestURL.absoluteString
                urlString = urlString.replacingOccurrences(
                    of: "//staging.bsky.app/",
                    with: "//bsky.app/")
                let url = URL(string: urlString)
                let urlRequest = URLRequest(url: url!)
                webView.load(urlRequest)
            } else {
                NSWorkspace.shared.open(requestURL)
            }
        } else {
            decisionHandler(WKNavigationActionPolicy.allow)
        }
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let openPanel = NSOpenPanel()
        openPanel.canChooseFiles = true
        openPanel.begin { (result) in
            if result == NSApplication.ModalResponse.OK {
                if let url = openPanel.url {
                    completionHandler([url])
                }
            } else if result == NSApplication.ModalResponse.cancel {
                completionHandler(nil)
            }
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        let action = alert.runModal()
        completionHandler(action == .alertFirstButtonReturn)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures) -> WKWebView?
    {
        if let requestURL = navigationAction.request.url,
           isBlueskyCDNImage(requestURL) {
            downloadImage(from: requestURL)
            return nil
        }

        // open link in new window
        // open image in new window
        NSWorkspace.shared.open(navigationAction.request.url!)
        return nil
    }

}
