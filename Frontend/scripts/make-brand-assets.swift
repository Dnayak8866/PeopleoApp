// Regenerates the app icon, Android adaptive icon (foreground / background / monochrome), native splash image and
// favicon from one drawing (a white "P" with an amber dot on the indigo-violet gradient).
//
//   cd Frontend && swift scripts/make-brand-assets.swift assets/images
//
// Then rebuild the native app (`npx expo prebuild --clean` or `npx expo run:ios`): icons and the splash are native
// resources and do not change with a JS reload. To use a different logo, replace the images in assets/images directly
// (keep the sizes: icon 1024x1024 opaque; adaptive-icon 1024x1024 transparent with the artwork inside the central 66%;
// splash-icon 1024x1024 transparent).
import AppKit

// Peopleo mark: a bold "P" (stroked path) + an amber dot, on the app's indigo -> violet gradient.
let indigo = NSColor(srgbRed: 0x63/255, green: 0x66/255, blue: 0xF1/255, alpha: 1)
let violet = NSColor(srgbRed: 0x7C/255, green: 0x3A/255, blue: 0xED/255, alpha: 1)
let amber  = NSColor(srgbRed: 0xF5/255, green: 0x9E/255, blue: 0x0B/255, alpha: 1)

func render(_ size: Int, _ draw: (CGFloat) -> Void) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                               bytesPerRow: 0, bitsPerPixel: 0)!
    let ctx = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = ctx
    ctx.cgContext.clear(CGRect(x: 0, y: 0, width: size, height: size))
    draw(CGFloat(size))
    NSGraphicsContext.restoreGraphicsState()
    return rep
}

func save(_ rep: NSBitmapImageRep, _ path: String) {
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

func gradient(_ s: CGFloat) {
    NSGradient(colors: [indigo, violet])!.draw(in: NSRect(x: 0, y: 0, width: s, height: s), angle: -45)
}

/// The mark in a 1000-unit design space, centred on (500, 500) and scaled so its height is `height` points.
func mark(_ s: CGFloat, height: CGFloat, color: NSColor, accent: NSColor) {
    // stroked P in design units
    let stroke: CGFloat = 120
    let p = NSBezierPath()
    p.move(to: NSPoint(x: 360, y: 240))
    p.line(to: NSPoint(x: 360, y: 760))
    p.line(to: NSPoint(x: 520, y: 760))
    p.appendArc(withCenter: NSPoint(x: 520, y: 595), radius: 165, startAngle: 90, endAngle: -90, clockwise: true)
    p.line(to: NSPoint(x: 360, y: 430))
    p.lineWidth = stroke
    p.lineCapStyle = .round
    p.lineJoinStyle = .round
    // bounding box of the stroked P (x 300..745, y 180..820) + accent dot at (600, 250) r 40
    let minX: CGFloat = 300, maxX: CGFloat = 745, minY: CGFloat = 180, maxY: CGFloat = 820
    let unit = height / (maxY - minY)
    let cx = (minX + maxX) / 2, cy = (minY + maxY) / 2
    let t = NSAffineTransform()
    t.translateX(by: s / 2, yBy: s / 2)
    t.scale(by: unit)
    t.translateX(by: -cx, yBy: -cy)
    NSGraphicsContext.current!.saveGraphicsState()
    t.concat()
    color.setStroke()
    p.stroke()
    accent.setFill()
    NSBezierPath(ovalIn: NSRect(x: 600 - 42, y: 250 - 42, width: 84, height: 84)).fill()
    NSGraphicsContext.current!.restoreGraphicsState()
}

let out = CommandLine.arguments[1]

// iOS app icon: opaque, full-bleed (iOS applies its own rounded mask)
save(render(1024) { s in gradient(s); mark(s, height: 600, color: .white, accent: amber) }, "\(out)/icon.png")

// Android adaptive icon: foreground (transparent, inside the 66% safe zone), background (gradient), monochrome
save(render(1024) { s in mark(s, height: 470, color: .white, accent: amber) }, "\(out)/adaptive-icon.png")
save(render(1024) { s in gradient(s) }, "\(out)/android-icon-background.png")
save(render(1024) { s in mark(s, height: 470, color: .white, accent: .white) }, "\(out)/android-icon-monochrome.png")

// Native splash image: rounded gradient tile on transparent (shown on the dark splash background)
func tile(_ s: CGFloat) {
    let r = NSBezierPath(roundedRect: NSRect(x: 0, y: 0, width: s, height: s), xRadius: s * 0.22, yRadius: s * 0.22)
    NSGraphicsContext.current!.saveGraphicsState()
    r.addClip()
    gradient(s)
    NSGraphicsContext.current!.restoreGraphicsState()
    mark(s, height: s * 0.58, color: .white, accent: amber)
}
save(render(1024) { s in tile(s) }, "\(out)/splash-icon.png")
save(render(48) { s in tile(s) }, "\(out)/favicon.png")
print("done")
