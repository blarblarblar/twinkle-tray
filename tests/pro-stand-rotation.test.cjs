const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const {
    APPLE_VENDOR_ID,
    PRO_DISPLAY_XDR_PRODUCT_ID,
    STUDIO_DISPLAY_2026_PRODUCT_ID,
    USB_CLASS_HID,
    USB_DESCRIPTOR_TYPE_HID,
    USB_DESCRIPTOR_TYPE_REPORT,
    HID_USAGE_PAGE_SENSORS,
    HID_USAGE_SENSOR_ORIENTATION,
    HID_USAGE_SENSOR_DATA_TILT_X,
    HID_USAGE_SENSOR_DATA_TILT_Y,
    HID_USAGE_SENSOR_DATA_TILT_Z,
    isSupportedOrientationAppleDisplay,
    parseOrientationHidDescriptor,
    parseOrientationReport,
    readDeviceOrientation,
    readAppleDisplayOrientations
} = require(path.join(root, 'src/apple-display-utils'))

const {
    DMDO_DEFAULT,
    DMDO_90,
    DMDO_180,
    DMDO_270,
    normalizeAngleDegrees,
    angularDistanceDegrees,
    extractRollAngle,
    getOrientationLabel,
    orientationSwapRequired,
    computeRotatedDisplayMode,
    classifyOrientationAngle,
    isAutoRotateEnabledForMonitor,
    hasAnyAutoRotateEnabled,
    createProStandRotationController
} = require(path.join(root, 'src/pro-stand-rotation'))

const {
    resolveTaskbarLayout,
    computePanelBounds,
    computeOverlayBounds
} = require(path.join(root, 'src/muelle-utils'))

// Real 40-byte Interface 3 HID Report Descriptor captured from Apple Pro Display XDR (PID 0x9243).
const REAL_XDR_ORIENTATION_DESCRIPTOR = Buffer.from(
    '0520098aa1018501466801342668011465140a7f040a80040a8104950375098102950175058105c0',
    'hex'
)

const REAL_XDR_BRIGHTNESS_DESCRIPTOR = Buffer.from(
    '05800901a101850106820009101690012750c3000067e1000001550e75209501b142050f0950150026204e661001550d7510b14206820009101690012750c3000067e1000001550e752095018102c0',
    'hex'
)

function buildHidClassExtra(reportDescriptorLength) {
    const buf = Buffer.alloc(9)
    buf[0] = 9
    buf[1] = USB_DESCRIPTOR_TYPE_HID
    buf.writeUInt16LE(0x0111, 2)
    buf[4] = 0
    buf[5] = 1
    buf[6] = USB_DESCRIPTOR_TYPE_REPORT
    buf.writeUInt16LE(reportDescriptorLength, 7)
    return buf
}

function pack9BitOrientationReport(reportId, tiltX, tiltY, tiltZ, pad = 0) {
    const buf = Buffer.alloc(5)
    buf[0] = reportId
    const writeBits = (bitOffset, bitSize, val) => {
        for (let i = 0; i < bitSize; i++) {
            if ((val >> i) & 1) {
                const totalBit = bitOffset + i
                buf[totalBit >> 3] |= (1 << (totalBit & 7))
            }
        }
    }
    writeBits(8, 9, tiltX)
    writeBits(17, 9, tiltY)
    writeBits(26, 9, tiltZ)
    writeBits(35, 5, pad)
    return buf
}

test('parses real 40-byte Pro Display XDR Interface 3 orientation HID descriptor', () => {
    const spec = parseOrientationHidDescriptor(REAL_XDR_ORIENTATION_DESCRIPTOR)
    assert.ok(spec)
    assert.equal(spec.reportId, 1)
    assert.equal(spec.reportByteLength, 5)
    assert.deepEqual(spec.tiltX, {
        bitOffset: 8,
        bitSize: 9,
        logicalMin: 0,
        logicalMax: 360,
        physicalMin: 0,
        physicalMax: 360,
        unit: 0x14,
        unitExponent: 0
    })
    assert.deepEqual(spec.tiltY, {
        bitOffset: 17,
        bitSize: 9,
        logicalMin: 0,
        logicalMax: 360,
        physicalMin: 0,
        physicalMax: 360,
        unit: 0x14,
        unitExponent: 0
    })
    assert.deepEqual(spec.tiltZ, {
        bitOffset: 26,
        bitSize: 9,
        logicalMin: 0,
        logicalMax: 360,
        physicalMin: 0,
        physicalMax: 360,
        unit: 0x14,
        unitExponent: 0
    })

    // Non-orientation descriptors return null
    assert.equal(parseOrientationHidDescriptor(REAL_XDR_BRIGHTNESS_DESCRIPTOR), null)
    assert.equal(parseOrientationHidDescriptor(Buffer.alloc(0)), null)
    assert.equal(HID_USAGE_PAGE_SENSORS, 0x0020)
    assert.equal(HID_USAGE_SENSOR_ORIENTATION, 0x008a)
    assert.equal(HID_USAGE_SENSOR_DATA_TILT_X, 0x047f)
    assert.equal(HID_USAGE_SENSOR_DATA_TILT_Y, 0x0480)
    assert.equal(HID_USAGE_SENSOR_DATA_TILT_Z, 0x0481)
})

test('decodes live captured Pro Display XDR orientation reports and packed 9-bit fields accurately', () => {
    const spec = parseOrientationHidDescriptor(REAL_XDR_ORIENTATION_DESCRIPTOR)

    // Live hardware captures: Landscape upright (0100000000) and Portrait 90° (0100b40000)
    const landscape = parseOrientationReport(Buffer.from('0100000000', 'hex'), spec)
    assert.equal(landscape.reportId, 1)
    assert.equal(landscape.tiltX, 0)
    assert.equal(landscape.tiltY, 0)
    assert.equal(landscape.tiltZ, 0)

    const portrait90 = parseOrientationReport(Buffer.from('0100b40000', 'hex'), spec)
    assert.equal(portrait90.tiltX, 0)
    assert.equal(portrait90.tiltY, 90)
    assert.equal(portrait90.tiltZ, 0)

    // Verify packed 270° and simultaneous non-zero 9-bit fields have zero bit bleed
    const portrait270Buf = pack9BitOrientationReport(1, 0, 270, 0)
    const portrait270 = parseOrientationReport(portrait270Buf, spec)
    assert.equal(portrait270.tiltX, 0)
    assert.equal(portrait270.tiltY, 270)
    assert.equal(portrait270.tiltZ, 0)

    const multiAxisBuf = pack9BitOrientationReport(1, 359, 270, 180, 0x15)
    const multiAxis = parseOrientationReport(multiAxisBuf, spec)
    assert.equal(multiAxis.tiltX, 359)
    assert.equal(multiAxis.tiltY, 270)
    assert.equal(multiAxis.tiltZ, 180)

    // Error handling for mismatched report ID and truncated packets
    assert.throws(() => parseOrientationReport(Buffer.from('0200000000', 'hex'), spec), /Unexpected Apple orientation report ID/)
    assert.throws(() => parseOrientationReport(Buffer.from('0100', 'hex'), spec), RangeError)
})

test('readDeviceOrientation and readAppleDisplayOrientations discover, cache, and close WinUSB cleanly', async () => {
    assert.equal(isSupportedOrientationAppleDisplay({ idVendor: APPLE_VENDOR_ID, idProduct: PRO_DISPLAY_XDR_PRODUCT_ID }), true)
    assert.equal(isSupportedOrientationAppleDisplay({ idVendor: APPLE_VENDOR_ID, idProduct: STUDIO_DISPLAY_2026_PRODUCT_ID }), false)

    let descriptorReads = 0
    let reportReads = 0
    let openCount = 0
    let closeCount = 0
    let currentReport = Buffer.from('0100b40000', 'hex')

    const makeIface = (num, descLen) => ({
        interfaceNumber: num,
        descriptor: {
            bInterfaceClass: USB_CLASS_HID,
            bInterfaceNumber: num,
            extra: buildHidClassExtra(descLen)
        },
        claim() {},
        release(cb) { cb(null) }
    })

    const mockDev = {
        busNumber: 4,
        deviceAddress: 88,
        deviceDescriptor: {
            idVendor: APPLE_VENDOR_ID,
            idProduct: PRO_DISPLAY_XDR_PRODUCT_ID
        },
        interfaces: [
            makeIface(2, REAL_XDR_BRIGHTNESS_DESCRIPTOR.length),
            makeIface(3, REAL_XDR_ORIENTATION_DESCRIPTOR.length)
        ],
        interface(num) {
            return this.interfaces.find(i => i.interfaceNumber === num)
        },
        open() { openCount++ },
        close() { closeCount++ },
        controlTransfer(bmRequestType, bRequest, wValue, wIndex, dataOrLen, cb) {
            if (bmRequestType === 0x81 && bRequest === 0x06 && wValue === 0x2200) {
                descriptorReads++
                if (wIndex === 2) return cb(null, REAL_XDR_BRIGHTNESS_DESCRIPTOR)
                if (wIndex === 3) return cb(null, REAL_XDR_ORIENTATION_DESCRIPTOR)
            }
            if (bmRequestType === 0xa1 && bRequest === 0x01 && wValue === 0x0101 && wIndex === 3) {
                reportReads++
                return cb(null, Buffer.from(currentReport))
            }
            cb(new Error(`Unexpected control transfer ${bmRequestType}/${bRequest}/${wValue}/${wIndex}`))
        }
    }

    const first = await readDeviceOrientation(mockDev)
    assert.equal(first.supported, true)
    assert.equal(first.interfaceNumber, 3)
    assert.equal(first.tiltY, 90)
    assert.equal(descriptorReads, 2)
    assert.equal(reportReads, 1)
    assert.equal(openCount, closeCount)

    // Second read uses cached interface spec (no re-probing descriptors)
    currentReport = Buffer.from('0100000000', 'hex')
    const second = await readAppleDisplayOrientations({
        usb: { getDeviceList: () => [mockDev] }
    })
    assert.equal(second.length, 1)
    assert.equal(second[0].tiltY, 0)
    assert.equal(descriptorReads, 2)
    assert.equal(reportReads, 2)
    assert.equal(openCount, closeCount)
})

test('classifyOrientationAngle enforces angular hysteresis deadband, wrap-around, and invertPortrait', () => {
    assert.equal(normalizeAngleDegrees(360), 0)
    assert.equal(normalizeAngleDegrees(-90), 270)
    assert.equal(angularDistanceDegrees(355, 5), 10)
    assert.equal(extractRollAngle({ tiltX: 0, tiltY: 90, tiltZ: 0 }), 90)

    // Landscape upright and wrap-around near 0°/360°
    assert.equal(classifyOrientationAngle(0, DMDO_DEFAULT), DMDO_DEFAULT)
    assert.equal(classifyOrientationAngle(355, DMDO_DEFAULT), DMDO_DEFAULT)
    assert.equal(classifyOrientationAngle(30, DMDO_DEFAULT), DMDO_DEFAULT) // Within ±35° exit band

    // Mid-rotation deadband (45°, 60°) stays latched in current orientation
    assert.equal(classifyOrientationAngle(45, DMDO_DEFAULT), DMDO_DEFAULT)
    assert.equal(classifyOrientationAngle(60, DMDO_DEFAULT), DMDO_DEFAULT)
    assert.equal(classifyOrientationAngle(45, DMDO_270), DMDO_270)
    assert.equal(classifyOrientationAngle(60, DMDO_270), DMDO_270)

    // Entering Portrait (90° ± 20° -> DMDO_270 upright for CCW Pro Stand; 270° ± 20° -> DMDO_90)
    assert.equal(classifyOrientationAngle(70, DMDO_DEFAULT), DMDO_270)
    assert.equal(classifyOrientationAngle(90, DMDO_DEFAULT), DMDO_270)
    assert.equal(classifyOrientationAngle(110, DMDO_DEFAULT), DMDO_270)
    assert.equal(classifyOrientationAngle(270, DMDO_DEFAULT), DMDO_90)

    // 180° upside-down ignored unless explicitly enabled
    assert.equal(classifyOrientationAngle(180, DMDO_DEFAULT), DMDO_DEFAULT)
    assert.equal(classifyOrientationAngle(180, DMDO_DEFAULT, { allowUpsideDown: true }), DMDO_180)

    // Invert portrait swaps DMDO_270 <-> DMDO_90 cleanly (for CW VESA mounts)
    assert.equal(classifyOrientationAngle(90, DMDO_DEFAULT, { invertPortrait: true }), DMDO_90)
    assert.equal(classifyOrientationAngle(270, DMDO_DEFAULT, { invertPortrait: true }), DMDO_270)
    assert.equal(classifyOrientationAngle(90, DMDO_90, { invertPortrait: true }), DMDO_90)
})

test('Pro Stand rotation state machine requires sustained hold, rejects desk bumps, and enforces cooldown', () => {
    const ctrl = createProStandRotationController({
        initialOrientation: DMDO_DEFAULT,
        holdDurationMs: 1500,
        minConfirmingSamples: 2,
        cooldownMs: 3000
    })

    // Steady landscape
    let step = ctrl.update({ tiltX: 0, tiltY: 0, tiltZ: 0 }, DMDO_DEFAULT, 1000)
    assert.equal(step.action, 'steady')
    assert.equal(ctrl.hasPendingCandidate(), false)

    // Brief desk bump to 90° for 500ms, then back to 0° -> must cancel without rotating
    step = ctrl.update({ tiltX: 0, tiltY: 90, tiltZ: 0 }, DMDO_DEFAULT, 2000)
    assert.equal(step.action, 'pending')
    assert.equal(ctrl.hasPendingCandidate(), true)
    step = ctrl.update({ tiltX: 0, tiltY: 90, tiltZ: 0 }, DMDO_DEFAULT, 2500)
    assert.equal(step.action, 'pending')
    step = ctrl.update({ tiltX: 0, tiltY: 0, tiltZ: 0 }, DMDO_DEFAULT, 2800)
    assert.equal(step.action, 'steady')
    assert.equal(ctrl.hasPendingCandidate(), false)

    // Real physical rotation to 90° held for >= 1500ms with >= 2 samples -> triggers rotate!
    step = ctrl.update({ tiltX: 0, tiltY: 90, tiltZ: 0 }, DMDO_DEFAULT, 5000)
    assert.equal(step.action, 'pending')
    step = ctrl.update({ tiltX: 0, tiltY: 90, tiltZ: 0 }, DMDO_DEFAULT, 6000)
    assert.equal(step.action, 'pending')
    step = ctrl.update({ tiltX: 0, tiltY: 90, tiltZ: 0 }, DMDO_DEFAULT, 6500)
    assert.equal(step.action, 'rotate')
    assert.equal(step.fromOrientation, DMDO_DEFAULT)
    assert.equal(step.targetOrientation, DMDO_270)
    assert.equal(ctrl.hasPendingCandidate(), false)

    ctrl.markRotationApplied(DMDO_270, 6600)

    // Immediate flip back during 3000ms cooldown must be suppressed
    step = ctrl.update({ tiltX: 0, tiltY: 0, tiltZ: 0 }, DMDO_270, 8000)
    assert.equal(step.action, 'cooldown')

    // After cooldown expires, returning to Landscape requires full 1500ms hold again
    step = ctrl.update({ tiltX: 0, tiltY: 0, tiltZ: 0 }, DMDO_270, 10000)
    assert.equal(step.action, 'pending')
    step = ctrl.update({ tiltX: 0, tiltY: 0, tiltZ: 0 }, DMDO_270, 11500)
    assert.equal(step.action, 'rotate')
    assert.equal(step.fromOrientation, DMDO_270)
    assert.equal(step.targetOrientation, DMDO_DEFAULT)

    // Failed rotation enters cooldown to prevent hot retry loops
    ctrl.markRotationFailed(11600)
    step = ctrl.update({ tiltX: 0, tiltY: 0, tiltZ: 0 }, DMDO_270, 12500)
    assert.equal(step.action, 'cooldown')
})

test('computeRotatedDisplayMode swaps width/height across parity changes and preserves refresh/bpp', () => {
    assert.equal(orientationSwapRequired(DMDO_DEFAULT, DMDO_90), true)
    assert.equal(orientationSwapRequired(DMDO_DEFAULT, DMDO_270), true)
    assert.equal(orientationSwapRequired(DMDO_DEFAULT, DMDO_180), false)
    assert.equal(orientationSwapRequired(DMDO_90, DMDO_270), false)
    assert.equal(getOrientationLabel(DMDO_DEFAULT), 'Landscape')
    assert.equal(getOrientationLabel(DMDO_90), 'Portrait')
    assert.equal(getOrientationLabel(DMDO_270), 'Portrait (Flipped)')

    const landscapeMode = { orientation: DMDO_DEFAULT, width: 6016, height: 3384, frequency: 60, bitsPerPel: 32 }
    const toPortrait = computeRotatedDisplayMode(landscapeMode, DMDO_90)
    assert.deepEqual(toPortrait, {
        unchanged: false,
        orientation: DMDO_90,
        width: 3384,
        height: 6016,
        frequency: 60,
        bitsPerPel: 32
    })

    const portraitToPortraitFlipped = computeRotatedDisplayMode(toPortrait, DMDO_270)
    assert.equal(portraitToPortraitFlipped.width, 3384)
    assert.equal(portraitToPortraitFlipped.height, 6016)
    assert.equal(portraitToPortraitFlipped.frequency, 60)

    const backToLandscape = computeRotatedDisplayMode(toPortrait, DMDO_DEFAULT)
    assert.equal(backToLandscape.width, 6016)
    assert.equal(backToLandscape.height, 3384)

    const noop = computeRotatedDisplayMode(landscapeMode, DMDO_DEFAULT)
    assert.equal(noop.unchanged, true)
})

test('auto-rotation is strictly opt-in by default and packaged/localized properly', () => {
    const xdrMonitor = { key: '5&871a489&0&UID4353', type: 'studio-display', orientationSupported: true }
    const studioMonitor = { key: 'studio1', type: 'studio-display', orientationSupported: false }
    const monitors = { [xdrMonitor.key]: xdrMonitor, [studioMonitor.key]: studioMonitor }

    assert.equal(isAutoRotateEnabledForMonitor(xdrMonitor, { appleAutoRotateDisplays: {} }), false)
    assert.equal(hasAnyAutoRotateEnabled(monitors, { appleAutoRotateDisplays: {} }), false)
    assert.equal(isAutoRotateEnabledForMonitor(xdrMonitor, { appleAutoRotateDisplays: { [xdrMonitor.key]: true } }), true)
    assert.equal(hasAnyAutoRotateEnabled(monitors, { appleAutoRotateDisplays: { [xdrMonitor.key]: true } }), true)
    assert.equal(isAutoRotateEnabledForMonitor(studioMonitor, { appleAutoRotateDisplays: { [studioMonitor.key]: true } }), false)

    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    assert.ok(pkg.build.files.includes('src/pro-stand-rotation.js'))

    const en = JSON.parse(fs.readFileSync(path.join(root, 'src/localization/en.json'), 'utf8'))
    for (const key of [
        'SETTINGS_AUTO_ROTATE_TITLE',
        'SETTINGS_AUTO_ROTATE_DESC',
        'SETTINGS_AUTO_ROTATE_INVERT_TITLE',
        'SETTINGS_AUTO_ROTATE_INVERT_DESC',
        'SETTINGS_AUTO_ROTATE_SENSOR_LABEL',
        'SETTINGS_AUTO_ROTATE_DETAIL_LABEL',
        'SETTINGS_AUTO_ROTATE_STATUS_RAMPING',
        'SETTINGS_AUTO_ROTATE_STATUS_ROTATING',
        'SETTINGS_AUTO_ROTATE_STATUS_ROTATED',
        'SETTINGS_AUTO_ROTATE_STATUS_ERROR'
    ]) {
        assert.equal(typeof en[key], 'string', `Missing localization key ${key}`)
        assert.ok(en[key].length > 0, `Empty localization key ${key}`)
    }
})

test('dual-shell panel and overlay positioning stay cleanly bounded in Portrait mode (Muelle + Win11)', () => {
    // 6016x3384 @ 200% DPI rotated to Portrait -> 1692x3008 logical bounds
    const portraitBounds = { x: 0, y: 0, width: 1692, height: 3008 }

    // 1. Muelle top menu bar (34px top inset, hidden Shell_TrayWnd, floating bottom dock)
    const muelleWorkArea = { x: 0, y: 34, width: 1692, height: 2974 }
    const muelleTaskbar = resolveTaskbarLayout({
        bounds: portraitBounds,
        workArea: muelleWorkArea,
        detectedTaskbarPos: 'BOTTOM',
        detectedTaskbarHeight: 48,
        detectedTaskbarHide: true,
        taskbarEnv: { nativeTaskbarVisible: false, nativeEdge: 'BOTTOM', isRestrictedTrayHost: true, detectedHostName: 'Muelle' }
    })
    assert.equal(muelleTaskbar.position, 'TOP')
    assert.equal(muelleTaskbar.gap, 34)

    const muellePanel = computePanelBounds({
        bounds: portraitBounds,
        workArea: muelleWorkArea,
        panelWidth: 356,
        panelHeight: 240,
        taskbar: muelleTaskbar
    })
    assert.equal(muellePanel.y, 34)
    assert.equal(muellePanel.x, 1692 - 356)

    const muelleOverlay = computeOverlayBounds({
        bounds: portraitBounds,
        workArea: muelleWorkArea,
        panelWidth: 356,
        panelHeight: 120,
        taskbarEnv: { nativeTaskbarVisible: false, isRestrictedTrayHost: true },
        taskbarPosition: 'TOP'
    })
    assert.equal(muelleOverlay.x, Math.round((1692 - 356) / 2))
    assert.ok(muelleOverlay.y <= 3008 - 120 - 112)

    // 2. Native Windows 11 bottom taskbar (48px bottom inset)
    const win11WorkArea = { x: 0, y: 0, width: 1692, height: 2960 }
    const win11Taskbar = resolveTaskbarLayout({
        bounds: portraitBounds,
        workArea: win11WorkArea,
        detectedTaskbarPos: 'BOTTOM',
        detectedTaskbarHeight: 48,
        detectedTaskbarHide: false,
        taskbarEnv: { nativeTaskbarVisible: true, nativeEdge: 'BOTTOM', isRestrictedTrayHost: false }
    })
    assert.equal(win11Taskbar.position, 'BOTTOM')
    const win11Panel = computePanelBounds({
        bounds: portraitBounds,
        workArea: win11WorkArea,
        panelWidth: 356,
        panelHeight: 240,
        taskbar: win11Taskbar
    })
    assert.equal(win11Panel.x, 1692 - 356)
    assert.equal(win11Panel.y, 2960 - 240)
})
