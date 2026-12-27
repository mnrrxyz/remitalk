// Draws logo.svg: the window of the icon, and the name under it. As outlines, so that it looks the same everywhere.
// Usage: swift tools/logo.swift > logo.svg
import CoreText
import Foundation

func font(_ url: URL?, _ name: String, _ size: CGFloat) -> CTFont {
  guard let url, let data = try? Data(contentsOf: url), let made = CTFontManagerCreateFontDescriptorFromData(data as CFData) else { return CTFontCreateWithName(name as CFString, size, nil) }
  return CTFontCreateWithFontDescriptor(made, size, nil)
}
func outline(_ letter: Character, _ font: CTFont) -> (CGPath, CGFloat) {
  let codes = Array(String(letter).utf16)
  var glyphs = [CGGlyph](repeating: 0, count: codes.count)
  guard CTFontGetGlyphsForCharacters(font, codes, &glyphs, codes.count) else { fatalError("no \(letter)") }
  return (CTFontCreatePathForGlyph(font, glyphs[0], nil)!, CTFontGetAdvancesForGlyphs(font, .horizontal, glyphs, nil, 1))
}
func svg(_ path: CGPath) -> String {
  var d = ""
  let n = { (p: CGPoint) in String(format: "%.1f %.1f", p.x, p.y) }
  path.applyWithBlock { e in
    let p = e.pointee.points
    switch e.pointee.type {
    case .moveToPoint: d += "M\(n(p[0]))"
    case .addLineToPoint: d += "L\(n(p[0]))"
    case .addQuadCurveToPoint: d += "Q\(n(p[0])) \(n(p[1]))"
    case .addCurveToPoint: d += "C\(n(p[0])) \(n(p[1])) \(n(p[2]))"
    default: d += "Z"
    }
  }
  return d
}
let mincho = font(URL(fileURLWithPath: "brand/fonts/RemiliaMincho-Latin.woff2"), "", 62)
FileHandle.standardError.write("\(CTFontCopyPostScriptName(mincho)) \(CTFontCopyPostScriptName(font(nil, "HiraMinProN-W6", 40)))\n".data(using: .utf8)!)
// The letters, taller than they are, with the same air between them: this font keeps them all as wide.
let word = CGMutablePath()
var x: CGFloat = 0
for letter in "REMITALK" {
  let (shape, _) = outline(letter, mincho)
  let box = shape.boundingBoxOfPath
  word.addPath(shape, transform: CGAffineTransform(a: 1, b: 0, c: 0, d: -1.24, tx: x - box.minX, ty: 0))
  x += box.width + 2.5
}
let wide = word.boundingBoxOfPath
let name = CGMutablePath()
name.addPath(word, transform: CGAffineTransform(translationX: 130 - wide.midX, y: 136 - wide.maxY))
let (letter, _) = outline("信", font(nil, "HiraMinProN-W6", 35))
let box = letter.boundingBoxOfPath
let sign = CGMutablePath()
sign.addPath(letter, transform: CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 130 - box.midX, ty: 37 + box.midY))
print("""
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 146" width="260" height="146">
<rect x="102" y="5" width="56" height="55" rx="6" fill="#a9a9a9"/><rect x="102.75" y="1.75" width="54.5" height="53.5" rx="5.5" fill="#fff"/><path d="M102.75 15V7.25a5.5 5.5 0 0 1 5.5-5.5h43.5a5.5 5.5 0 0 1 5.5 5.5V15z" fill="#d8d8d8"/><path d="M103 15.2h54" stroke="#b0b0b0" stroke-width="1.5"/><rect x="102.75" y="1.75" width="54.5" height="53.5" rx="5.5" fill="none" stroke="#b0b0b0" stroke-width="1.5"/>
<path d="\(svg(sign))" fill="#1d2088"/>
<path d="\(svg(name))" fill="#1d2088" stroke="#fff" stroke-width="11" stroke-linejoin="round" paint-order="stroke"/>
</svg>
""")
