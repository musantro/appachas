import Foundation
import LinkPresentation
import AppKit

// Public static entry points only. No account, private group or message.
let paths = ["/grupo/entrar", "/grupo/privado", "/g"]
let expected = "Appachas · Cuentas claras, buenos planes"
let providerTimeout: TimeInterval = 30
var step = 0
var active: LPMetadataProvider?
func checkNext() {
    guard step < paths.count else { exit(0) }
    let path = paths[step]
    let url = URL(string: "https://appachas.es" + path)!
    let provider = LPMetadataProvider()
    active = provider
    provider.shouldFetchSubresources = true
    provider.timeout = providerTimeout
    provider.startFetchingMetadata(for: url) { metadata, error in
        guard let meta = metadata, error == nil else {
            print("Metadata unavailable", path, (error as NSError?)?.code ?? 0)
            exit(1)
        }
        let titleMatches = meta.title == expected
        let hostMatches = meta.url?.host == "appachas.es" && meta.originalURL?.host == "appachas.es"
        print("Apple Link Presentation", path, "generic title", titleMatches,
              "host", hostMatches, "image provider", meta.imageProvider != nil)
        guard titleMatches, hostMatches, let image = meta.imageProvider else { exit(2) }
        image.loadObject(ofClass: NSImage.self) { item, _ in
            guard let item = item as? NSImage, item.isValid else { exit(3) }
            let pixels = item.representations.map { ($0.pixelsWide, $0.pixelsHigh) }
            print("Downloaded image dimensions", path, pixels)
            guard pixels.contains(where: { $0.0 >= 300 && $0.1 >= 150 }) else { exit(4) }
            DispatchQueue.main.async {
                step += 1
                checkNext()
            }
        }
    }
}
DispatchQueue.main.asyncAfter(deadline: .now()+120) { exit(5) }
checkNext()
RunLoop.main.run()
