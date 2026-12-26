const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const {
    XDR_MIN_NITS,
    XDR_SDR_MAX_NITS,
    XDR_SDR_BREAKPOINT_PERCENT,
    isPerceptualCurveEnabled,
    sdrLevelToNits,
    nitsToSdrLevel
} = require(path.join(root, 'src/xdr-utils'))
const {
    PRO_DISPLAY_XDR_PRODUCT_ID,
    getAppleDisplayProfile,
    parseBrightnessHidDescriptor,
    resolveEffectiveBrightnessProfile,
    percentToRawBrightness,
    rawBrightnessToPercent,
    buildBrightnessReport,
    parseBrightnessReport
} = require(path.join(root, 'src/apple-display-utils'))
const {
    luxToPerceptualPercent,
    PerceptualAlsController
} = require(path.join(root, 'src/light-sensor/perceptual-als'))
const {
    getBrightnessFromLux,
    getLightSensorBrightnessForMonitor
} = require(path.join(root, 'src/light-sensor/light-sensor.utilts'))
const { AppleDisplayLightSensor } = require(path.join(root, 'src/light-sensor/sensors/apple-display-light-sensor'))
const { LightSensor } = require(path.join(root, 'src/light-sensor/light-sensor'))

const REAL_XDR_79_BYTE_BRIGHTNESS_DESCRIPTOR = Buffer.from(
    '05800901a101850106820009101690012750c3000067e1000001550e75209501b142050f0950150026204e661001550d7510b14206820009101690012750c3000067e1000001550e752095018102c0',
    'hex'
)

test('perceptual HDR curve provides Weber-Fechner equal-ratio steps and exact inverse', () => {
    assert.equal(isPerceptualCurveEnabled({}), true)
    assert.equal(isPerceptualCurveEnabled({ perceptualBrightnessCurve: true }), true)
    assert.equal(isPerceptualCurveEnabled({ perceptualBrightnessCurve: false }), false)
    assert.equal(isPerceptualCurveEnabled(null), false)

    // Endpoints match exactly
    assert.equal(Math.round(sdrLevelToNits(0, true, 750, true)), XDR_MIN_NITS)
    assert.equal(Math.round(sdrLevelToNits(XDR_SDR_BREAKPOINT_PERCENT, true, 750, true)), XDR_SDR_MAX_NITS)
    assert.equal(Math.round(sdrLevelToNits(100, true, 750, true)), 750)

    // Geometric midpoint at 30% (half of 0..60% SDR zone) = sqrt(80 * 480) ~= 196 nits
    const midNits = sdrLevelToNits(30, true, 750, true)
    assert.ok(Math.abs(midNits - Math.sqrt(80 * 480)) < 0.01)

    // Every +5% hotkey step inside 0..60% yields the exact same multiplicative luminance ratio (~1.161x)
    const ratioLow = sdrLevelToNits(5, true, 750, true) / sdrLevelToNits(0, true, 750, true)
    const ratioMid = sdrLevelToNits(30, true, 750, true) / sdrLevelToNits(25, true, 750, true)
    const ratioHigh = sdrLevelToNits(60, true, 750, true) / sdrLevelToNits(55, true, 750, true)
    assert.ok(Math.abs(ratioLow - ratioMid) < 1e-6)
    assert.ok(Math.abs(ratioMid - ratioHigh) < 1e-6)

    // Invertibility across the entire 0..100% range (both XDR enabled and standard HDR)
    for (const lvl of [0, 5, 15, 30, 45, 60, 75, 90, 100]) {
        const nitsXdr = sdrLevelToNits(lvl, true, 750, true)
        assert.equal(nitsToSdrLevel(nitsXdr, true, 750, true), lvl)

        const nitsStd = sdrLevelToNits(lvl, false, 750, true)
        assert.equal(nitsToSdrLevel(nitsStd, false, 750, true), lvl)
    }

    // Linear mode remains unchanged when perceptual=false
    assert.equal(Math.round(sdrLevelToNits(30, true, 750, false)), 280)
})

test('Apple SDR perceptual gamma curve and TCON Duration (0x000F/0x0050) encoding work cleanly', () => {
    const spec = parseBrightnessHidDescriptor(REAL_XDR_79_BYTE_BRIGHTNESS_DESCRIPTOR)
    assert.deepEqual(spec.durationField, {
        bitOffset: 40,
        byteOffset: 5,
        reportSize: 16,
        minDurationMs: 0,
        maxDurationMs: 20000
    })

    const effective = resolveEffectiveBrightnessProfile(getAppleDisplayProfile(PRO_DISPLAY_XDR_PRODUCT_ID), spec)

    // Perceptual gamma=2.2 puts 50% near ~112 nits instead of 252 nits linear, and round-trips cleanly
    const raw50Perceptual = percentToRawBrightness(50, effective, { perceptual: true })
    assert.ok(raw50Perceptual > 10500 && raw50Perceptual < 12000, `Expected ~11200 raw at 50% perceptual, got ${raw50Perceptual}`)
    const roundTrip = rawBrightnessToPercent(raw50Perceptual, effective, { perceptual: true })
    assert.ok(Math.abs(roundTrip - 50) < 0.05)

    // Writing durationMs populates bytes 5-6 (little-endian ms) and clamps to maxDurationMs (20000)
    const prior = Buffer.from([0x01, 0x90, 0x01, 0x00, 0x00, 0xaa, 0xbb])
    const timedReport = buildBrightnessReport(50, effective, prior, { perceptual: true, durationMs: 2000 })
    assert.equal(timedReport.readUInt16LE(5), 2000)
    assert.ok(Math.abs(parseBrightnessReport(timedReport, effective, { perceptual: true }) - 50) < 0.05)

    const clampedDuration = buildBrightnessReport(100, effective, prior, { perceptual: true, durationMs: 50000 })
    assert.equal(clampedDuration.readUInt16LE(5), 20000)

    // Omitting durationMs preserves prior bytes 5-6 untouched
    const preserved = buildBrightnessReport(100, effective, prior)
    assert.equal(preserved[5], 0xaa)
    assert.equal(preserved[6], 0xbb)
})

test('PerceptualAlsController performs log-lux compression, asymmetric EMA, deadband hysteresis, and decaying manual bias', () => {
    // Logarithmic lux compression gives readable dim-room output instead of crushing to 0%
    assert.equal(luxToPerceptualPercent(5, 5, 250), 0)
    assert.equal(luxToPerceptualPercent(250, 5, 250), 100)
    const dimPct = luxToPerceptualPercent(15, 5, 250)
    assert.ok(dimPct > 18 && dimPct < 25, `Expected ~21% at 15 lux, got ${dimPct}`)
    assert.ok(getBrightnessFromLux(15, 5, 250, { perceptual: true }) > getBrightnessFromLux(15, 5, 250, { perceptual: false }))

    // Asymmetric EMA: brightening converges faster than dimming over the same 4s interval
    const upCtrl = new PerceptualAlsController()
    upCtrl.updateAmbientLux(20, 0)
    const afterUp = upCtrl.updateAmbientLux(200, 4000)

    const downCtrl = new PerceptualAlsController()
    downCtrl.updateAmbientLux(200, 0)
    const afterDown = downCtrl.updateAmbientLux(20, 4000)

    const upProgress = (Math.log(afterUp + 5) - Math.log(25)) / (Math.log(205) - Math.log(25))
    const downProgress = (Math.log(205) - Math.log(afterDown + 5)) / (Math.log(205) - Math.log(25))
    assert.ok(upProgress > downProgress * 2, `Expected upProgress (${upProgress.toFixed(3)}) > 2 * downProgress (${downProgress.toFixed(3)})`)

    // Hysteresis deadband + 2-sample confirmation filters minor jitter
    const ctrl = new PerceptualAlsController()
    ctrl.updateAmbientLux(100, 0)
    assert.equal(ctrl.evaluateMonitorTarget('M1', 40, 60), 40) // initial commits immediately
    assert.equal(ctrl.evaluateMonitorTarget('M1', 40.8, 60), null) // inside deadband
    assert.equal(ctrl.evaluateMonitorTarget('M1', 41.5, 60), null) // first sample above deadband (needs 2)
    assert.equal(ctrl.evaluateMonitorTarget('M1', 41.8, 60), 42) // second confirming sample commits!

    // Large step (>= immediateStep) commits on first sample without delay
    assert.equal(ctrl.evaluateMonitorTarget('M1', 55, 60), 55)

    // macOS-style manual bias holds user preference near anchor lux and decays on major ambient shift
    ctrl.updateAmbientLux(100, 4000)
    ctrl.recordManualAdjustment('M1', 50, 42, 60) // +8% brighter preference
    assert.ok(Math.abs(ctrl.getEffectiveManualBias('M1') - 8) < 0.01)
    assert.equal(ctrl.evaluateMonitorTarget('M1', 42, 60), null) // does NOT snap back to 42!

    // Large lighting shift (100 lux -> 5 lux night) decays manual bias toward 0
    for (let t = 8000; t <= 120000; t += 4000) {
        ctrl.updateAmbientLux(5, t)
    }
    assert.ok(ctrl.getEffectiveManualBias('M1') < 1.0, 'Bias should decay across major day->night ambient shift')
})

test('AppleDisplayLightSensor integrates perceptual smoothing, manual bias, and LightSensor default healing', async () => {
    const applied = []
    let mockSensors = [{ id: 'front', modelName: 'Apple Pro Display XDR', position: 'front', lux: 120 }]

    const sensor = new AppleDisplayLightSensor()
    const monitors = {
        XDR: {
            id: '\\\\?\\DISPLAY#APPAE2D#XDR',
            key: 'XDR',
            type: 'studio-display',
            hdr: 'active',
            sdrNits: 320,
            sdrLevel: 45,
            xdrBoostSupported: true
        }
    }
    const appSettings = {
        sdrAsMainSliderDisplays: { XDR: true },
        xdrBrightnessDisplays: { XDR: true },
        xdrBrightnessMaxNits: { XDR: 750 },
        perceptualBrightnessCurve: true
    }
    const lightSettings = {
        enabled: true,
        active: 'apple',
        sensorPollingInterval: 4,
        perceptualSmoothing: true,
        sensors: { apple: { sensorMode: 'max' } },
        monitorSettings: { XDR: { enabled: true, minLux: 5, maxLux: 250 } }
    }

    sensor.initialize(
        lightSettings,
        monitors,
        () => {},
        (id, level, useCap, sendUpdate, vcp, raw, source) => applied.push({ id, level, source })
    )
    sensor.setAppSettingsGetter(() => appSettings)
    sensor.setReader(async () => mockSensors)

    // Initial poll commits and tags source === 'als'
    await sensor._pollSensors(10000)
    assert.equal(applied.length, 1)
    assert.equal(applied[0].source, 'als')
    const initialLevel = applied[0].level
    assert.ok(initialLevel > 35 && initialLevel < 55)

    // Minor ambient jitter (120 -> 124 -> 117 lux) triggers ZERO brightness changes
    mockSensors = [{ id: 'front', modelName: 'Apple Pro Display XDR', position: 'front', lux: 124 }]
    await sensor._pollSensors(14000)
    mockSensors = [{ id: 'front', modelName: 'Apple Pro Display XDR', position: 'front', lux: 117 }]
    await sensor._pollSensors(18000)
    assert.equal(applied.length, 1)

    // User manually nudges +6% via F5 hotkey -> ALS records bias and does NOT fight back on subsequent polls
    const userLevel = Math.min(60, initialLevel + 6)
    sensor.recordManualBrightness(monitors.XDR, userLevel)
    mockSensors = [{ id: 'front', modelName: 'Apple Pro Display XDR', position: 'front', lux: 122 }]
    await sensor._pollSensors(22000)
    mockSensors = [{ id: 'front', modelName: 'Apple Pro Display XDR', position: 'front', lux: 118 }]
    await sensor._pollSensors(26000)
    assert.equal(applied.length, 1)

    // LightSensor._healSettings enables perceptualSmoothing by default for existing configs
    const ls = new LightSensor()
    let written = null
    const healed = ls._healSettings({
        enabled: true,
        active: 'apple',
        sensorPollingInterval: 4,
        sensors: { yocto: { hubUrl: '' }, fake: { overriddenLux: 50 }, windows: {}, apple: { sensorMode: 'max' } },
        monitorSettings: {}
    }, (patch) => { written = patch })
    assert.equal(healed.perceptualSmoothing, true)
    assert.equal(written.lightSensor.perceptualSmoothing, true)

    await sensor.disconnect()
})

test('Monitors.js eases 80..480 nit HDR transitions smoothly without blocking Apple USB HID polling', () => {
    const source = fs.readFileSync(path.join(root, 'src/Monitors.js'), 'utf8')
    const startIdx = source.indexOf('function shouldPauseAppleUsbHid(')
    const endIdx = source.indexOf('function setBrightness(')
    assert.ok(startIdx > 0 && endIdx > startIdx)

    const sdrCalls = []
    const xdrUtils = require(path.join(root, 'src/xdr-utils'))
    const context = {
        ...xdrUtils,
        settings: { disableHDR: false, perceptualBrightnessCurve: true, xdrBrightnessDisplays: { K1: true }, xdrBrightnessMaxNits: { K1: 750 } },
        monitors: {
            K1: { id: 'MON1', key: 'K1', hdr: 'active', sdrNits: 160, xdrBoostSupported: true }
        },
        xdrStateById: new Map(),
        referenceModeSwitchInProgress: false,
        referenceModeSwitchPauseUntilMs: 0,
        orientationSwitchInProgress: false,
        orientationSwitchPauseUntilMs: 0,
        hdr: {
            setSDRBrightness(id, nits) { sdrCalls.push({ id, nits }); return true },
            setSDRBoost() { return true }
        },
        console: { log() {} },
        Date,
        setInterval: () => 123,
        clearInterval: () => {},
        findMonitorById(id) { return Object.values(context.monitors).find(m => m.id === id) || null },
        stopXdrSlew(state) { state.isSlewing = false; state.timer = null }
    }
    vm.createContext(context)
    vm.runInContext(source.slice(startIdx, endIdx), context)

    // ALS transition 160 -> 260 nits starts smooth slewing in 80..480 range AND does NOT pause Apple USB HID!
    context.setXdrTargetNits('MON1', 260, context.monitors.K1, 'als')
    const state = context.xdrStateById.get('MON1')
    assert.equal(state.isSlewing, true)
    assert.ok(state.currentNits < 260, 'ALS transition should ease smoothly rather than snap to 260 nits')
    assert.equal(context.shouldPauseAppleUsbHid(), false, 'Standard 80..480 nit ease must NOT pause Apple USB HID polling')

    // Boost > 480 nits DOES pause Apple USB HID polling
    context.setXdrTargetNits('MON1', 600, context.monitors.K1, 'manual')
    assert.equal(context.shouldPauseAppleUsbHid(), true)

    // Exiting XDR Boost (>480 -> 356 nits) MUST call hdr.setSDRBrightness(480) on the 480-nit boundary tick
    // even when osSdrNits is already 480 so DwmpSDRToHDRBoost hands cleanly back to DWM SDR.
    const xdrState = context.xdrStateById.get('MON1')
    xdrState.currentNits = 481
    xdrState.targetNits = 356
    xdrState.osSdrNits = 480
    xdrState.sdrSlewRateNitsPerSec = 200
    xdrState.reversalHoldUntilMs = 0
    xdrState.lastTickMs = Date.now() - 50
    sdrCalls.length = 0
    context.stepXdrSlew('MON1')
    assert.equal(xdrState.currentNits, 480)
    assert.equal(sdrCalls.length, 1)
    assert.equal(sdrCalls[0].nits, 480)

    // Instant transition below 480 commits immediately without starting slew
    context.xdrStateById.clear()
    context.monitors.K1.sdrNits = 160
    sdrCalls.length = 0
    context.setXdrTargetNits('MON1', 260, context.monitors.K1, 'instant')
    assert.equal(context.xdrStateById.get('MON1').isSlewing, false)
    assert.equal(sdrCalls.at(-1).nits, 260)
})

test('LightSensor.start prevents re-entrant double-connect during _healSettings and connect() never wedges isPolling', async () => {
    const ls = new LightSensor()
    const statuses = []
    let readCount = 0
    ls.setAppleAmbientLightReader(async () => {
        readCount++
        await new Promise(r => setTimeout(r, 10))
        return [{ id: 'front', modelName: 'Apple Pro Display XDR', position: 'front', lux: 120 }]
    })

    // Simulate electron.js writeSettings() synchronously invoking lightSensor.changeSettings()
    const legacySettings = {
        enabled: true,
        active: 'apple',
        sensorPollingInterval: 60,
        sensors: { yocto: { hubUrl: '' }, fake: { overriddenLux: 50 }, windows: {}, apple: { sensorMode: 'max' } },
        monitorSettings: { XDR: { enabled: true, minLux: 5, maxLux: 250 } }
    }
    const writeSettings = (patch) => {
        if (patch?.lightSensor) {
            ls.changeSettings(patch.lightSensor)
        }
    }

    await ls.start(
        legacySettings,
        { XDR: { id: 'MON1', key: 'XDR', type: 'studio-display' } },
        (ch, payload) => { if (ch === 'light-sensor--apple') statuses.push(payload) },
        () => {},
        writeSettings,
        () => ({})
    )
    await new Promise(r => setTimeout(r, 25))
    assert.equal(readCount, 1, 'Expected single initial poll, not re-entrant double connect')
    assert.equal(ls.sensors.apple.isPolling, false, 'isPolling must reset cleanly after poll')
    assert.equal(statuses.at(-1).sensorCount, 1)

    // Calling connect() twice back-to-back while a poll is in flight must never wedge isPolling
    await ls.sensors.apple.connect()
    await ls.sensors.apple.connect()
    await new Promise(r => setTimeout(r, 25))
    assert.equal(ls.sensors.apple.isPolling, false)
    assert.equal(ls.sensors.apple.sensorsAvailable.length, 1)

    await ls.sensors.apple.disconnect()
})

test('en.json includes perceptual ALS and brightness curve localization strings', () => {
    const en = JSON.parse(fs.readFileSync(path.join(root, 'src/localization/en.json'), 'utf8'))
    for (const key of [
        'SETTINGS_LIGHT_SENSOR_PERCEPTUAL_SMOOTHING_TITLE',
        'SETTINGS_LIGHT_SENSOR_PERCEPTUAL_SMOOTHING_DESC',
        'SETTINGS_LIGHT_SENSOR_PERCEPTUAL_CURVE_TITLE',
        'SETTINGS_LIGHT_SENSOR_PERCEPTUAL_CURVE_DESC'
    ]) {
        assert.ok(typeof en[key] === 'string' && en[key].length > 0, `Missing localization key ${key}`)
    }
})
