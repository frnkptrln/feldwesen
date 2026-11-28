import AppKit
import MetalKit
import Foundation

struct LaboratoryError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
let parameterCount = 10_040
let allowedRange = 32...400_000
struct Args {
    var n, offset, seed, tick, gw, gh: UInt32
    var test: UInt32 = 0
    var pad: UInt32 = 0
}
struct Brush { var xy: SIMD2<Float>; var radius: Float; var tool: UInt32 }
struct Bank {
    let size, offset: Int
    let cells, genes, counts, emptySlots, parents, tracks: MTLBuffer
}

final class Ecosystem {
    let device: MTLDevice, queue: MTLCommandQueue
    let seed: UInt32, capacity: Int, gw: Int, gh: Int
    let test: Bool
    var banks = [Bank]()
    var buffers = [MTLBuffer]()
    let ink: MTLBuffer, pipelines: [String:MTLComputePipelineState]
    let dots: MTLRenderPipelineState
    let fieldDisplay, exposure, membranes: MTLRenderPipelineState
    var front = 0
    var tick: UInt32 = 0
    var live, births, deaths: Int
    var pendingBrush: Brush?
    private(set) var busy = false
    var lastError: String?
    var onUpdate: (() -> Void)?

    init(device: MTLDevice, source: String, count: Int, seed: UInt32, test: Bool = false) throws {
        guard allowedRange.contains(count) else { throw LaboratoryError("Die Teilchenzahl muss zwischen 32 und 400.000 liegen.") }
        guard let queue = device.makeCommandQueue() else { throw LaboratoryError("Metal konnte keine Befehlswarteschlange anlegen.") }
        self.device = device; self.queue = queue; capacity = count; self.seed = seed; self.test = test
        live = count; births = 0; deaths = 0
        let width = max(120, Int((Double(count)*2.25).squareRoot()) / 8 * 8)
        gw = width; gh = width * 5 / 8
        let lib = try device.makeLibrary(source: source, options: nil)
        var pipes = [String:MTLComputePipelineState]()
        for name in ["seedField","seedGenome","seedCells","decide","advance","divide","diffuse","editField","cutCells"] {
            guard let function = lib.makeFunction(name: name) else { throw LaboratoryError("Metal-Kernel fehlt: " + name) }
            pipes[name] = try device.makeComputePipelineState(function: function)
        }
        pipelines = pipes
        func presentation(_ vertex: String, _ fragment: String,
                          destination: MTLBlendFactor? = nil) throws -> MTLRenderPipelineState {
            let desc = MTLRenderPipelineDescriptor()
            desc.vertexFunction = lib.makeFunction(name: vertex)
            desc.fragmentFunction = lib.makeFunction(name: fragment)
            let color = desc.colorAttachments[0]!
            color.pixelFormat = .bgra8Unorm
            if let destination {
                color.isBlendingEnabled = true
                color.sourceRGBBlendFactor = .sourceAlpha
                color.destinationRGBBlendFactor = destination
                color.sourceAlphaBlendFactor = .one
                color.destinationAlphaBlendFactor = .oneMinusSourceAlpha
            }
            return try device.makeRenderPipelineState(descriptor: desc)
        }
        dots = try presentation("points", "paint", destination: .one)
        fieldDisplay = try presentation("fieldScreen", "fieldPaint")
        exposure = try presentation("pathRibbon", "exposePath", destination: .one)
        membranes = try presentation("cellBody", "exposeCell", destination: .oneMinusSourceAlpha)
        func make(_ length: Int, _ shared: Bool = false) throws -> MTLBuffer {
            guard let buffer = device.makeBuffer(length: length, options: shared ? .storageModeShared : .storageModePrivate)
            else { throw LaboratoryError("Der Grafikprozessor kann den benötigten Speicher nicht bereitstellen. Bitte eine kleinere Kultur wählen.") }
            return buffer
        }
        let gridBytes = gw*gh*16
        ink = try make(gridBytes)
        buffers = try [make(gridBytes), make(gridBytes)]
        let bankSize = min(12_288, device.maxBufferLength / parameterCount)
        guard bankSize >= 32 else { throw LaboratoryError("Das Pufferlimit der GPU ist zu klein.") }
        var offset = 0
        // Metal Cell layout is 48 bytes of fields plus two aligned float4s.
        while offset < count {
            let n = min(bankSize,count-offset)
            banks.append(try Bank(size:n,offset:offset,cells:make(n*80),genes:make(n*parameterCount),counts:make(16,true),
                                  emptySlots:make(n*4),parents:make(n*4),tracks:make(n*8*4)))
            offset += n
        }
        try initialize()
    }
    func args(_ b: Bank? = nil) -> Args {
        Args(n:UInt32(b?.size ?? capacity),offset:UInt32(b?.offset ?? 0), seed:seed,tick:tick,
             gw:UInt32(gw),gh:UInt32(gh),test:test ? 1 : 0)
    }
    func kernel(_ name: String, _ cmd: MTLCommandBuffer, _ buffers: [MTLBuffer], _ a: Args,
                count: Int, groups: Bool = false, brush: Brush? = nil) {
        let e = cmd.makeComputeCommandEncoder()!
        e.label = name; e.setComputePipelineState(pipelines[name]!)
        for (i,b) in buffers.enumerated() { e.setBuffer(b,offset:0,index:i) }
        var args = a; e.setBytes(&args,length:MemoryLayout<Args>.stride,index:buffers.count)
        if var b = brush { e.setBytes(&b,length:MemoryLayout<Brush>.stride,index:buffers.count+1) }
        let threads = MTLSize(width:64,height:1,depth:1)
        e.dispatchThreadgroups(MTLSize(width:groups ? count : (count+63)/64,height:1,depth:1),threadsPerThreadgroup:threads)
        e.endEncoding()
    }
    func checked(_ cmd: MTLCommandBuffer) throws {
        cmd.commit(); cmd.waitUntilCompleted()
        if cmd.status != .completed { throw LaboratoryError(cmd.error?.localizedDescription ?? "Metal-Befehl fehlgeschlagen.") }
    }
    private func initialize() throws {
        guard let base = queue.makeCommandBuffer() else { throw LaboratoryError("Metal-Befehl fehlt.") }
        kernel("seedField",base,[buffers[0]],args(),count:gw*gh)
        try checked(base)
        for b in banks {
            guard let cmd = queue.makeCommandBuffer() else { throw LaboratoryError("Metal-Befehl fehlt.") }
            kernel("seedGenome",cmd,[b.genes],args(b),count:b.size,groups:true)
            kernel("seedCells",cmd,[b.cells,b.tracks],args(b),count:b.size)
            try checked(cmd)
        }
    }
    func step(_ cmd: MTLCommandBuffer) {
        let blit = cmd.makeBlitCommandEncoder()!
        blit.fill(buffer:ink,range:0..<ink.length,value:0)
        for b in banks { blit.fill(buffer:b.counts,range:0..<16,value:0) }
        blit.endEncoding()
        let field=buffers[front], next=buffers[1-front]
        if let brush=pendingBrush {
            kernel("editField",cmd,[field],args(),count:gw*gh,brush:brush)
            if brush.tool==2 { for b in banks { kernel("cutCells",cmd,[b.cells],args(b),count:b.size,brush:brush) } }
            pendingBrush=nil
        }
        for b in banks {
            let a = args(b)
            kernel("decide",cmd,[b.cells,b.genes,field],a,count:(b.size+31)/32,groups:true)
            kernel("advance",cmd,[b.cells,field,ink,b.counts,b.emptySlots,b.parents,b.tracks],a,count:b.size)
            // Bounded births per bank and step keep frame times predictable.
            kernel("divide",cmd,[b.cells,b.genes,b.counts,b.emptySlots,b.parents,b.tracks],a,count:min(64,b.size),groups:true)
        }
        kernel("diffuse",cmd,[field,next,ink],args(),count:gw*gh)
        front=1-front; tick &+= 1
    }
    func collect() {
        var vacant=0, born=0, dead=0
        for b in banks {
            let v=b.counts.contents().bindMemory(to:UInt32.self,capacity:4)
            vacant += Int(v[0]); born += Int(v[2]); dead += Int(v[3])
        }
        live=capacity-vacant+born; births+=born; deaths+=dead
    }
    func draw(_ view: MTKView, advance: Bool, camera: SIMD4<Float>, mode: UInt32) -> Bool {
        guard !busy, lastError == nil, let pass=view.currentRenderPassDescriptor,let drawable=view.currentDrawable,
              let cmd=queue.makeCommandBuffer() else { return false }
        busy=true
        if advance { step(cmd) }
        let e=cmd.makeRenderCommandEncoder(descriptor:pass)!
        var transform = camera
        let width = Float(view.drawableSize.width), height = Float(view.drawableSize.height)
        if mode != 0 {
            e.setRenderPipelineState(fieldDisplay)
            var fieldInfo = SIMD4<UInt32>(UInt32(gw), UInt32(gh), mode, 0)
            e.setFragmentBuffer(buffers[front],offset:0,index:0)
            e.setFragmentBytes(&transform,length:16,index:1)
            e.setFragmentBytes(&fieldInfo,length:16,index:2)
            e.drawPrimitives(type:.triangle,vertexStart:0,vertexCount:3)
        }
        if mode == 3 {
            // Bound trail geometry even in the 400k dish. Sampling is stable across frames.
            let spacing = max(1,(capacity+47_999)/48_000)
            var pathInfo = SIMD4<UInt32>((tick/3)&7,UInt32(spacing),0,0)
            var viewport = SIMD4<Float>(width,height,width/Float(gw),height/Float(gh))
            e.setRenderPipelineState(exposure)
            e.setVertexBytes(&transform,length:16,index:2)
            e.setVertexBytes(&viewport,length:16,index:3)
            e.setVertexBytes(&pathInfo,length:16,index:4)
            for b in banks {
                e.setVertexBuffer(b.cells,offset:0,index:0)
                e.setVertexBuffer(b.tracks,offset:0,index:1)
                e.drawPrimitives(type:.triangleStrip,vertexStart:0,vertexCount:18,
                                 instanceCount:(b.size+spacing-1)/spacing)
            }
            e.setRenderPipelineState(membranes)
            e.setVertexBytes(&transform,length:16,index:2)
            e.setVertexBytes(&viewport,length:16,index:3)
            for b in banks {
                e.setVertexBuffer(b.cells,offset:0,index:0)
                e.drawPrimitives(type:.point,vertexStart:0,vertexCount:b.size)
            }
        } else if mode == 0 {
            e.setRenderPipelineState(dots)
            var size = max(1.3,min(6.0,width/Float(gw)*0.62))
            e.setVertexBytes(&size,length:4,index:1)
            e.setVertexBytes(&transform,length:16,index:2)
            for b in banks {
                e.setVertexBuffer(b.cells,offset:0,index:0)
                e.drawPrimitives(type:.point,vertexStart:0,vertexCount:b.size)
            }
        }
        e.endEncoding(); cmd.present(drawable)
        cmd.addCompletedHandler { [weak self] finished in
            let failure = finished.status == .completed ? nil : (finished.error?.localizedDescription ?? "GPU-Fehler.")
            DispatchQueue.main.async {
                guard let self else { return }
                if let failure { self.lastError=failure } else if advance { self.collect() }
                self.busy=false; self.onUpdate?()
            }
        }
        cmd.commit()
        return true
    }
    func synchronousStep() throws {
        guard let cmd=queue.makeCommandBuffer() else { throw LaboratoryError("Kein Metal-Befehl.") }
        step(cmd);try checked(cmd);collect()
    }
    func readGenomes(_ count: Int) throws -> [UInt8] {
        let length=count*parameterCount
        guard let b=banks.first, count <= b.size, let staging=device.makeBuffer(length:length,options:.storageModeShared),
              let cmd=queue.makeCommandBuffer(),let e=cmd.makeBlitCommandEncoder()
        else { throw LaboratoryError("Genom-Auslese fehlgeschlagen.") }
        e.copy(from:b.genes,sourceOffset:0,to:staging,destinationOffset:0,size:length)
        e.endEncoding();try checked(cmd)
        return Array(UnsafeBufferPointer(start:staging.contents().assumingMemoryBound(to:UInt8.self),count:length))
    }
}
func number(_ n:Int)->String { n.formatted(.number.locale(Locale(identifier:"de_DE"))) }
final class Laboratory: NSObject, NSApplicationDelegate, NSWindowDelegate, MTKViewDelegate {
    let device:MTLDevice, source:String, suppliedCount:Int?, seed:UInt32
    var world:Ecosystem?, window:NSWindow?, canvas:MicroscopeCanvas?
    let stats=NSTextField(labelWithString:"Kultur keimt …"),pause=NSButton(title:"Pause",target:nil,action:nil)
    let stepButton = NSButton(title:"Einzelschritt",target:nil,action:nil)
    let zoomLabel = NSTextField(labelWithString:"1×")
    var mode:UInt32 = 3
    var paused=false, frame=0, cadence=1
    var redrawPending=true, stepPending=false
    var instrumentViews = [NSView]()
    var panelLayout = [NSLayoutConstraint]()
    var fullLayout = [NSLayoutConstraint]()
    var activeWindow:Bool {
        guard let window else { return false }
        return NSApp.isActive && !window.isMiniaturized && window.occlusionState.contains(.visible)
    }
    init(_ d:MTLDevice,_ source:String,_ count:Int?,_ seed:UInt32){
        device=d; self.source=source; suppliedCount=count; self.seed=seed
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{true}
    func applicationDidFinishLaunching(_ n:Notification) {
        NSApp.activate(ignoringOtherApps:true)
        let count:Int
        if let suppliedCount { count=suppliedCount } else {
            let dialog=NSAlert();dialog.messageText="Feldwesen"; dialog.informativeText="Wähle die Größe der Kultur. Bei 400.000 Teilchen belegen allein die neuronalen Gewichte 4,02 GB gemeinsamen Speicher."
            let selection=NSPopUpButton(frame:NSRect(x:0,y:0,width:290,height:28))
            selection.addItems(withTitles:["4.000 Teilchen","24.000 Teilchen","100.000 Teilchen","400.000 Teilchen"])
            dialog.accessoryView=selection;dialog.addButton(withTitle:"Kultur starten");dialog.addButton(withTitle:"Beenden")
            guard dialog.runModal() == .alertFirstButtonReturn else { NSApp.terminate(nil);return }
            count=[4_000,24_000,100_000,400_000][selection.indexOfSelectedItem]
        }
        let w=NSWindow(contentRect:NSRect(x:0,y:0,width:1080,height:700),styleMask:[.titled,.closable,.resizable,.miniaturizable],backing:.buffered,defer:false)
        w.title="Feldwesen · Metal";w.minSize=NSSize(width:650,height:410);w.appearance=NSAppearance(named:.darkAqua)
        w.collectionBehavior.insert(.fullScreenPrimary)
        let v=MicroscopeCanvas(frame:.zero,device:device);v.colorPixelFormat = .bgra8Unorm
        v.clearColor=MTLClearColorMake(0.012,0.019,0.024,1);v.preferredFramesPerSecond=30
        let title=NSTextField(labelWithString:"FELDWESEN");title.font = .monospacedSystemFont(ofSize:13,weight:.semibold);title.textColor = .systemMint
        pause.target=self;pause.action=#selector(toggle);pause.isEnabled=false
        let speed=NSPopUpButton();speed.addItems(withTitles:["Tempo 1×","Tempo ½×","Tempo ¼×"]);speed.target=self;speed.action=#selector(changeSpeed(_:))
        let spacer=NSView();spacer.setContentHuggingPriority(.defaultLow,for:.horizontal)
        stepButton.target=self; stepButton.action=#selector(singleStep); stepButton.isEnabled=false
        let project=NSButton(title:"Bild füllen",target:w,action:#selector(NSWindow.toggleFullScreen(_:)))
        project.toolTip="Bildschirmfüllende Projektion. Mit Esc zur Beobachtung zurückkehren."
        let top=NSStackView(views:[title,spacer,project,pause,stepButton,speed]);top.spacing=10
        let layers=NSSegmentedControl(labels:["Fluoreszenz","Kolonie","Signalspuren","Nahrung"],trackingMode:.selectOne,
                                      target:self,action:#selector(changeLayer(_:)))
        layers.selectedSegment=0;layers.toolTip="Fluoreszenz mit Bewegungsspuren, lebende Zellen, chemische Signale oder Nahrung anzeigen."
        let opticalSpacer=NSView()
        opticalSpacer.setContentHuggingPriority(.defaultLow,for:.horizontal)
        let minus=NSButton(title:"−",target:self,action:#selector(zoomOut))
        let plus=NSButton(title:"+",target:self,action:#selector(zoomIn))
        minus.toolTip="Verkleinern";plus.toolTip="Vergrößern"
        zoomLabel.font = .monospacedDigitSystemFont(ofSize:12,weight:.medium)
        zoomLabel.alignment = .center
        zoomLabel.widthAnchor.constraint(greaterThanOrEqualToConstant:42).isActive = true
        let origin=NSButton(title:"Übersicht",target:self,action:#selector(resetView))
        origin.toolTip="Gesamte Kultur zentrieren (0)"
        let optics=NSStackView(views:[layers,opticalSpacer,minus,zoomLabel,plus,origin])
        optics.spacing=7
        stats.font = .monospacedDigitSystemFont(ofSize:12,weight:.regular)
        let help=NSTextField(labelWithString:"Scrollen oder Aufziehen zoomt · Ziehen verschiebt · Klick füttert · ⇧-Klick schneidet")
        help.font = .systemFont(ofSize:11);help.textColor = .secondaryLabelColor
        let body=NSView();w.contentView=body
        for item in [top,optics,v,stats,help] {item.translatesAutoresizingMaskIntoConstraints=false;body.addSubview(item)}
        fullLayout=[v.topAnchor.constraint(equalTo:body.topAnchor),v.bottomAnchor.constraint(equalTo:body.bottomAnchor)]
        panelLayout=[v.topAnchor.constraint(equalTo:optics.bottomAnchor,constant:8),
                     stats.topAnchor.constraint(equalTo:v.bottomAnchor,constant:9)]
        instrumentViews=[top,optics,stats,help]
        NSLayoutConstraint.activate(panelLayout)
        NSLayoutConstraint.activate([
            top.leadingAnchor.constraint(equalTo:body.leadingAnchor,constant:16),top.trailingAnchor.constraint(equalTo:body.trailingAnchor,constant:-16),top.topAnchor.constraint(equalTo:body.topAnchor,constant:9),
            optics.leadingAnchor.constraint(equalTo:top.leadingAnchor),optics.trailingAnchor.constraint(equalTo:top.trailingAnchor),
            optics.topAnchor.constraint(equalTo:top.bottomAnchor,constant:6),
            v.leadingAnchor.constraint(equalTo:body.leadingAnchor),v.trailingAnchor.constraint(equalTo:body.trailingAnchor),
            stats.leadingAnchor.constraint(equalTo:body.leadingAnchor,constant:16),
            help.leadingAnchor.constraint(equalTo:stats.leadingAnchor),help.topAnchor.constraint(equalTo:stats.bottomAnchor,constant:4),help.bottomAnchor.constraint(equalTo:body.bottomAnchor,constant:-9)])
        window=w;canvas=v;w.delegate=self
        v.isPaused=true;v.enableSetNeedsDisplay=true
        v.onCameraChange={ [weak self] in self?.cameraChanged() }
        w.center();w.makeKeyAndOrderFront(nil);w.makeFirstResponder(v)
        stats.stringValue="Setze "+number(count)+" individuelle Netze auf der GPU …"
        DispatchQueue.global(qos:.userInitiated).async { [self] in
            do {
                let result=try Ecosystem(device:self.device,source:self.source,count:count,seed:self.seed)
                DispatchQueue.main.async { [self] in
                    self.world=result;self.pause.isEnabled=true;self.refresh()
                    result.onUpdate={ [weak self] in self?.completedFrame() }
                    v.interact={ [weak self] brush in self?.world?.pendingBrush=brush }
                    v.delegate=self;self.updateClock()
                }
            } catch { DispatchQueue.main.async {self.fail(error.localizedDescription)} }
        }
    }
    func fail(_ message:String){
        canvas?.isPaused=true; let a=NSAlert();a.messageText="Feldwesen konnte den Lauf nicht starten.";a.informativeText=message;a.runModal();NSApp.terminate(nil)
    }
    func refresh(){
        guard let w=world else{return}
        if let error=w.lastError{fail(error);return}
        if w.tick%8==0 || paused{
            stats.stringValue="Population "+number(w.live)+"    ·    Teilungen "+number(w.births)+"    ·    Tote "+number(w.deaths)+"    ·    Schritt "+number(Int(w.tick))+"    ·    Seed "+String(seed)
        }
    }
    func requestFrame() {
        redrawPending=true
        if activeWindow { canvas?.needsDisplay=true }
    }
    func completedFrame() {
        refresh()
        if (redrawPending || stepPending) && activeWindow { canvas?.needsDisplay=true }
    }
    func updateClock() {
        guard let canvas, world != nil else {return}
        let shouldPause = paused || !activeWindow
        // Set the display mode only on transitions to keep the normal render loop intact.
        canvas.enableSetNeedsDisplay = shouldPause
        canvas.isPaused = shouldPause
        if activeWindow { requestFrame() }
    }
    func cameraChanged() {
        guard let canvas else {return}
        zoomLabel.stringValue=Double(canvas.camera.zoom).formatted(.number.locale(Locale(identifier:"de_DE")).precision(.fractionLength(0...1)))+"×"
        requestFrame()
    }
    @objc func zoomIn(){canvas?.zoomBy(1.5)}
    @objc func zoomOut(){canvas?.zoomBy(1/1.5)}
    @objc func resetView(){canvas?.resetCamera()}
    @objc func changeLayer(_ sender:NSSegmentedControl){
        let layers: [UInt32] = [3, 0, 1, 2]
        guard layers.indices.contains(sender.selectedSegment) else{return}
        mode=layers[sender.selectedSegment];requestFrame()
    }
    @objc func toggle(){
        guard world != nil else{return}
        paused.toggle();pause.title=paused ? "Weiter" : "Pause"
        stepPending=false;stepButton.isEnabled=paused;updateClock();refresh()
    }
    @objc func singleStep(){
        guard paused, world != nil else{return}
        stepPending=true;requestFrame()
    }
    @objc func changeSpeed(_ sender:NSPopUpButton){cadence=[1,2,4][sender.indexOfSelectedItem]}
    func draw(in view:MTKView){
        guard activeWindow, let world, let canvas, !world.busy else{return}
        frame &+= 1
        let advance=stepPending || (!paused && frame%cadence==0)
        guard advance || redrawPending else{return}
        if world.draw(view,advance:advance,camera:canvas.camera.packed,mode:mode){
            redrawPending=false
            if advance {stepPending=false}
        }
    }
    func mtkView(_ view:MTKView,drawableSizeWillChange size:CGSize){requestFrame()}
    func applicationDidBecomeActive(_ notification:Notification){updateClock()}
    func applicationDidResignActive(_ notification:Notification){updateClock()}
    func windowDidChangeOcclusionState(_ notification:Notification){updateClock()}
    func windowDidMiniaturize(_ notification:Notification){updateClock()}
    func windowDidDeminiaturize(_ notification:Notification){updateClock()}
    private func setProjection(_ enabled:Bool) {
        NSLayoutConstraint.deactivate(enabled ? panelLayout : fullLayout)
        for view in instrumentViews {view.isHidden=enabled}
        NSLayoutConstraint.activate(enabled ? fullLayout : panelLayout)
        window?.makeFirstResponder(canvas)
        requestFrame()
    }
    func windowWillEnterFullScreen(_ notification:Notification){setProjection(true)}
    func windowWillExitFullScreen(_ notification:Notification){setProjection(false)}
    func windowDidFailToEnterFullScreen(_ window:NSWindow){setProjection(false)}
    func windowDidFailToExitFullScreen(_ window:NSWindow){setProjection(true)}
    func windowWillClose(_ notification:Notification){canvas?.isPaused=true}
}

func option(_ key:String) throws -> String? {
    guard let i=CommandLine.arguments.firstIndex(of:key) else {return nil}
    guard CommandLine.arguments.indices.contains(i+1) else {throw LaboratoryError("Wert fehlt für "+key)}
    return CommandLine.arguments[i+1]
}
func modelAudit() throws {
    let slices=[16*96,96,96*80,80,80*8,8]
    guard slices.reduce(0,+)==parameterCount,MemoryLayout<Args>.stride==32,
          MemoryLayout<Brush>.stride==16,parameterCount%4==0 else{throw LaboratoryError("Layoutfehler")}
    print("Layout OK: 16 → 96 → 80 → 8, einschließlich Bias \(parameterCount) int8-Parameter, 400.000 Netze = \(parameterCount*400_000) Bytes.")
}
func gpuTest(_ d:MTLDevice,_ source:String) throws {
    let w=try Ecosystem(device:d,source:source,count:256,seed:73,test:true)
    let before=try w.readGenomes(2)
    let p=parameterCount
    guard before[..<p] != before[p...] else{throw LaboratoryError("Die Startgenome sind gleich.")}
    try w.synchronousStep()
    let after=try w.readGenomes(2)
    let diff=(0..<p).reduce(0){$0+(after[$1] != after[p+$1] ? 1:0)}
    guard w.births==1,w.deaths==1,w.live==256,(1..<300).contains(diff),before[p...]==after[p...] else{
        throw LaboratoryError("Vererbungstest fehlgeschlagen: \(diff) Mutationen, \(w.births) Teilungen, \(w.deaths) Tote.")
    }
    for _ in 0..<40{try w.synchronousStep()}
    guard w.tick==41,w.live>0,w.live<=256,w.live==256+w.births-w.deaths else{throw LaboratoryError("Populationsbilanz fehlerhaft.")}
    print("GPU-Test bestanden: \(d.name), unterschiedliche Anfangsgenome, \(diff) mutierte Parameter in der Tochter, Populationsbilanz über 41 Schritte.")
}

@main
enum FeldwesenMain {
  static func main() {
    do {
    let argv=CommandLine.arguments
    if argv.contains("--layout-test") {try modelAudit();try cameraAudit();exit(0)}
    guard let d=MTLCreateSystemDefaultDevice() else {throw LaboratoryError("Kein zugängliches Metal-Gerät. Bitte lokal in einer grafischen macOS-Sitzung starten.")}
    let shader=try option("--shader") ?? Bundle.main.url(forResource:"Kultur",withExtension:"metal")?.path ?? "Kultur.metal"
    let source=try String(contentsOfFile:shader,encoding:.utf8)
    if argv.contains("--self-test"){try modelAudit();try gpuTest(d,source);exit(0)}
    var size:Int? = nil
    if let raw=try option("--particles"){guard let n=Int(raw),allowedRange.contains(n) else {throw LaboratoryError("Ungültige Teilchenzahl (32–400000).")};size=n}
    let seed:UInt32
    if let raw=try option("--seed"){guard let s=UInt32(raw) else{throw LaboratoryError("Seed muss eine ganze Zahl zwischen 0 und 4294967295 sein.")};seed=s}
    else{seed=UInt32.random(in:0...UInt32.max)}
    let app=NSApplication.shared;app.setActivationPolicy(.regular)
    let delegate=Laboratory(d,source,size,seed);app.delegate=delegate
    let menu=NSMenu(), appItem=NSMenuItem();menu.addItem(appItem)
    let sub=NSMenu();sub.addItem(withTitle:"Feldwesen beenden",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
    appItem.submenu=sub
    let displayItem=NSMenuItem(),displayMenu=NSMenu(title:"Darstellung")
    let fullScreen=displayMenu.addItem(withTitle:"Vollbild ein/aus",action:#selector(NSWindow.toggleFullScreen(_:)),keyEquivalent:"f")
    fullScreen.keyEquivalentModifierMask=[.command,.control]
    let pauseAction=displayMenu.addItem(withTitle:"Pause / Weiter",action:#selector(Laboratory.toggle),keyEquivalent:" ")
    pauseAction.keyEquivalentModifierMask=[];pauseAction.target=delegate
    displayItem.submenu=displayMenu;menu.addItem(displayItem);app.mainMenu=menu
    app.run()
} catch {
    let message="Feldwesen: "+error.localizedDescription+"\n"
    FileHandle.standardError.write(Data(message.utf8));exit(1)
}
  }
}
