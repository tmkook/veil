import AppKit

let target = URL(fileURLWithPath: CommandLine.arguments[1])
let sourcePath =
  CommandLine.arguments.count > 2
  ? CommandLine.arguments[2]
  : URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("AppIcon.png")
    .path

guard let source = NSImage(contentsOfFile: sourcePath) else {
  fputs("Failed to load icon source: \(sourcePath)\n", stderr)
  exit(1)
}

for size in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let n = size * scale
    let bitmap = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: n, pixelsHigh: n, bitsPerSample: 8, samplesPerPixel: 4,
      hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    bitmap.size = NSSize(width: n, height: n)
    NSGraphicsContext.saveGraphicsState()
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    context.imageInterpolation = .high
    NSGraphicsContext.current = context
    source.draw(
      in: NSRect(x: 0, y: 0, width: n, height: n),
      from: .zero,
      operation: .copy,
      fraction: 1.0)
    NSGraphicsContext.restoreGraphicsState()
    let name = "icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
    try bitmap.representation(using: .png, properties: [:])!.write(
      to: target.appendingPathComponent(name))
  }
}
