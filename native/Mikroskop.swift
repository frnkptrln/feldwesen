import AppKit
import MetalKit

/// Screen coordinates go from (0,0) at the top left to (1,1) at the bottom right.
/// World positions use the same axes and repeat across each edge of the dish.
struct DishCamera: Equatable {
    private(set) var center = SIMD2<Float>(repeating: 0.5)
    private(set) var zoom: Float = 1
    static let minZoom: Float = 1
    static let maxZoom: Float = 16
    private static let middle = SIMD2<Float>(repeating: 0.5)

    var packed: SIMD4<Float> { SIMD4(center.x, center.y, zoom, 0) }

    private static func wrapped(_ p: SIMD2<Float>) -> SIMD2<Float> {
        SIMD2(p.x - floor(p.x), p.y - floor(p.y))
    }

    func world(at screen: SIMD2<Float>) -> SIMD2<Float> {
        Self.wrapped(center + (screen - Self.middle) / zoom)
    }

    func screen(at world: SIMD2<Float>) -> SIMD2<Float> {
        let delta = Self.wrapped(world - center + Self.middle) - Self.middle
        return Self.middle + delta * zoom
    }

    mutating func zoom(by factor: Float, at screen: SIMD2<Float> = SIMD2(repeating: 0.5)) {
        guard factor.isFinite, factor > 0 else { return }
        let newZoom = min(Self.maxZoom, max(Self.minZoom, zoom * factor))
        guard newZoom != zoom else { return }
        let fixedPoint = world(at: screen)
        center = Self.wrapped(fixedPoint - (screen - Self.middle) / newZoom)
        zoom = newZoom
    }

    mutating func pan(by screenDelta: SIMD2<Float>) {
        center = Self.wrapped(center - screenDelta / zoom)
    }
}

final class MicroscopeCanvas: MTKView {
    private(set) var camera = DishCamera()
    var onCameraChange: (() -> Void)?
    var interact: ((Brush) -> Void)?

    private var pressPoint: CGPoint?
    private var previousPoint = CGPoint.zero
    private var dragging = false
    private var painting = false
    private var brushTool: UInt32 = 1

    override var acceptsFirstResponder: Bool { true }

    private func normalized(_ point: CGPoint) -> SIMD2<Float> {
        let u = (point.x - bounds.minX) / max(1, bounds.width)
        let v = (point.y - bounds.minY) / max(1, bounds.height)
        return SIMD2(Float(u), Float(isFlipped ? v : 1 - v))
    }

    private func location(_ event: NSEvent) -> CGPoint {
        convert(event.locationInWindow, from: nil)
    }

    func zoomBy(_ factor: Float) {
        changeZoom(by: factor, at: SIMD2(repeating: 0.5))
    }

    private func changeZoom(by factor: Float, at fixedPoint: SIMD2<Float>) {
        let before = camera
        camera.zoom(by: factor, at: fixedPoint)
        if camera != before { onCameraChange?() }
    }

    func resetCamera() {
        guard camera != DishCamera() else { return }
        camera = DishCamera()
        onCameraChange?()
    }

    override func scrollWheel(with event: NSEvent) {
        guard event.momentumPhase.isEmpty else { return }
        let sensitivity: CGFloat = event.hasPreciseScrollingDeltas ? 0.012 : 0.17
        let exponent = max(-1.0, min(1.0, event.scrollingDeltaY * sensitivity))
        changeZoom(by: Float(exp(exponent)), at: normalized(location(event)))
    }

    override func magnify(with event: NSEvent) {
        let factor = max(0.25, 1 + Float(event.magnification))
        changeZoom(by: factor, at: normalized(location(event)))
    }

    private func paint(at point: CGPoint) {
        guard bounds.contains(point) else { return }
        let target = camera.world(at: normalized(point))
        interact?(Brush(xy: target, radius: 0.056 / camera.zoom, tool: brushTool))
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        let point = location(event)
        pressPoint = point
        previousPoint = point
        dragging = false
        painting = event.modifierFlags.contains(.option)
        brushTool = event.modifierFlags.contains(.shift) ? 2 : 1
        if painting { paint(at: point) }
    }

    override func mouseDragged(with event: NSEvent) {
        guard let pressPoint else { return }
        let point = location(event)
        if painting {
            paint(at: point)
            return
        }
        if !dragging {
            guard hypot(point.x - pressPoint.x, point.y - pressPoint.y) >= 4 else { return }
            dragging = true
        }
        camera.pan(by: normalized(point) - normalized(previousPoint))
        previousPoint = point
        onCameraChange?()
    }

    override func mouseUp(with event: NSEvent) {
        guard pressPoint != nil else { return }
        if !dragging && !painting { paint(at: location(event)) }
        pressPoint = nil
        dragging = false
        painting = false
    }

    override func keyDown(with event: NSEvent) {
        if event.modifierFlags.intersection([.command, .option, .control]).isEmpty {
            switch event.characters {
            case "+", "=": zoomBy(1.5); return
            case "-", "−": zoomBy(1 / 1.5); return
            case "0": resetCamera(); return
            default: break
            }
        }
        super.keyDown(with: event)
    }
}

func cameraAudit() throws {
    typealias Point = SIMD2<Float>
    func close(_ a: Point, _ b: Point) -> Bool {
        abs(a.x - b.x) < 0.00001 && abs(a.y - b.y) < 0.00001
    }
    var camera = DishCamera()
    let anchor = Point(0.07, 0.91)
    let original = camera.world(at: anchor)
    camera.zoom(by: 2.5, at: anchor)
    guard close(camera.world(at: anchor), original), close(camera.screen(at: original), anchor) else {
        throw LaboratoryError("Der Zoom verschiebt den Punkt unter dem Zeiger.")
    }
    let drag = Point(0.16, -0.12)
    camera.pan(by: drag)
    guard close(camera.screen(at: original), anchor + drag) else {
        throw LaboratoryError("Die Verschiebung des Ausschnitts stimmt nicht.")
    }
    camera.pan(by: Point(17.75, -21.2))
    camera.zoom(by: 1_000, at: anchor)
    let nearEdge = Point(0.999, 0.001)
    guard camera.zoom == DishCamera.maxZoom,
          close(camera.screen(at: camera.world(at: nearEdge)), nearEdge),
          (0..<1).contains(camera.center.x), (0..<1).contains(camera.center.y) else {
        throw LaboratoryError("Der Zoom oder der periodische Bildrand stimmt nicht.")
    }
    camera.zoom(by: 0.0001, at: nearEdge)
    guard camera.zoom == DishCamera.minZoom,
          camera.packed == SIMD4(camera.center.x, camera.center.y, 1, 0),
          MemoryLayout<SIMD4<Float>>.stride == 16 else {
        throw LaboratoryError("Das Layout der Metal-Kamera stimmt nicht.")
    }
    print("Kameratest bestanden: Zoomgrenzen, Zeigeranker, Weltkoordinaten und Verschieben über den Bildrand.")
}
