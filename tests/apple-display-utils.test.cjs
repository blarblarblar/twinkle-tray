const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const appleDisplayUtils = require(path.join(root, 'src/apple-display-utils'))
const {
    APPLE_VENDOR_ID,
    STUDIO_DISPLAY_2026_PRODUCT_ID,
    PRO_DISPLAY_XDR_PRODUCT_ID,
    USB_CLASS_HID,
    USB_DESCRIPTOR_TYPE_HID,
    USB_DESCRIPTOR_TYPE_REPORT,
    getAppleDisplayProfile,
    isSupportedFallbackAppleDisplay,
    percentToRawBrightness,
    rawBrightnessToPercent,
    buildBrightnessReport,
    parseBrightnessReport,
    isValidBrightnessRange,
    resolveEffectiveBrightnessProfile,
    hasHidClassReportDescriptor,
    getHidReportDescriptorLength,
    parseBrightnessHidDescriptor,
    hidDescriptorHasBrightnessUsage,
    discoverAndClaimBrightnessInterface,
    getFallbackAppleDisplays,
    isWinUsbDriverMissingError,
    isDeviceInTimeoutCooldown,
    clearDeviceTimeoutCooldown,
    pruneStaleDeviceCaches,
    isProDisplayXDRAlias,
    isStudioDisplayAlias,
    getAppleDisplayAliasKey
} = appleDisplayUtils

function buildHidClassExtra(reportDescriptorLength, extraSubDescriptors = []) {
    const subDescriptors = [...extraSubDescriptors, { type: USB_DESCRIPTOR_TYPE_REPORT, length: reportDescriptorLength }]
    const buf = Buffer.alloc(6 + subDescriptors.length * 3)
    buf[0] = buf.length
    buf[1] = USB_DESCRIPTOR_TYPE_HID
    buf.writeUInt16LE(0x0111, 2)
    buf[4] = 0
    buf[5] = subDescriptors.length
    subDescriptors.forEach((sub, idx) => {
        const off = 6 + idx * 3
        buf[off] = sub.type
        buf.writeUInt16LE(sub.length, off + 1)
    })
    return buf
}

// Realistic Apple Monitor / VESA Virtual Controls Brightness HID Report Descriptor
// (includes 16-bit Duration Feature field at bytes 5-6 for a 7-byte report)
const PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR = Buffer.from([
    0x05, 0x80,                   // Usage Page (Monitor / 0x0080)
    0x09, 0x01,                   // Usage (Monitor Control / 0x01)
    0xa1, 0x01,                   // Collection (Application)
    0x85, 0x01,                   //   Report ID (1)
    0x05, 0x82,                   //   Usage Page (VESA Virtual Controls / 0x0082)
    0x09, 0x10,                   //   Usage (Brightness / 0x10)
    0x16, 0x90, 0x01,             //   Logical Minimum (400)
    0x27, 0x50, 0xc3, 0x00, 0x00, //   Logical Maximum (50000) - 4-byte short item!
    0x75, 0x20,                   //   Report Size (32)
    0x95, 0x01,                   //   Report Count (1)
    0xb1, 0x02,                   //   Feature (Data, Var, Abs)
    0x05, 0x0f,                   //   Usage Page (Physical Interface)
    0x09, 0x50,                   //   Usage (Duration)
    0x15, 0x00,                   //   Logical Minimum (0)
    0x26, 0x20, 0x4e,             //   Logical Maximum (20000)
    0x55, 0x0d,                   //   Unit Exponent (-3 -> ms)
    0x75, 0x10,                   //   Report Size (16)
    0xb1, 0x42,                   //   Feature (Data, Var, Abs, Null)
    0xc0                          // End Collection
])

// Real captured 79-byte Apple Pro Display XDR (0x9243) Interface 2 HID Report Descriptor
// Includes 32-bit Brightness Feature (400..50000, Unit 0x010000E1, Unit Exponent -2),
// 16-bit Duration Feature (bytes 5-6 -> total 7-byte report), and trailing Input item.
const REAL_XDR_79_BYTE_BRIGHTNESS_DESCRIPTOR = Buffer.from(
    '05800901a101850106820009101690012750c3000067e1000001550e75209501b142050f0950150026204e661001550d7510b14206820009101690012750c3000067e1000001550e752095018102c0',
    'hex'
)

// Studio Display brightness descriptor (400..60000, Unit Exponent -2 -> 4..600 nits, 7-byte report)
const STUDIO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR = Buffer.from([
    0x05, 0x80,                   // Usage Page (Monitor)
    0x09, 0x01,                   // Usage (Monitor Control)
    0xa1, 0x01,                   // Collection (Application)
    0x85, 0x01,                   //   Report ID (1)
    0x06, 0x82, 0x00,             //   Usage Page (VESA Virtual Controls / 0x0082)
    0x09, 0x10,                   //   Usage (Brightness / 0x10)
    0x16, 0x90, 0x01,             //   Logical Minimum (400)
    0x27, 0x60, 0xea, 0x00, 0x00, //   Logical Maximum (60000)
    0x67, 0xe1, 0x00, 0x00, 0x01, //   Unit (0x010000E1)
    0x55, 0x0e,                   //   Unit Exponent (-2)
    0x75, 0x20,                   //   Report Size (32)
    0x95, 0x01,                   //   Report Count (1)
    0xb1, 0x42,                   //   Feature (Data, Var, Abs, Null)
    0x05, 0x0f,                   //   Usage Page (Physical Interface)
    0x09, 0x50,                   //   Usage (Duration)
    0x15, 0x00,                   //   Logical Minimum (0)
    0x26, 0x20, 0x4e,             //   Logical Maximum (20000)
    0x55, 0x0d,                   //   Unit Exponent (-3 -> ms)
    0x75, 0x10,                   //   Report Size (16)
    0xb1, 0x42,                   //   Feature (Data, Var, Abs, Null)
    0xc0                          // End Collection
])

const NON_BRIGHTNESS_HID_DESCRIPTOR = Buffer.from([
    0x05, 0x0c,             // Usage Page (Consumer)
    0x09, 0x01,             // Usage (Consumer Control)
    0xa1, 0x01,             // Collection (Application)
    0x09, 0xe9,             //   Usage (Volume Increment)
    0x81, 0x02,             //   Input
    0xc0                    // End Collection
])

function createMockUsbDevice({
    vendorId = APPLE_VENDOR_ID,
    productId = PRO_DISPLAY_XDR_PRODUCT_ID,
    serial = 'C021343007CJLC0AW',
    busNumber = 1,
    deviceAddress = 2,
    reportId = 0x01,
    initialReport = Buffer.from([0x01, 0x70, 0x62, 0x00, 0x00, 0x5a, 0xa5]), // raw 25200 (50% on Pro Display XDR)
    interfaces = [],
    delayMs = 0,
    openError = null,
    onEvent = null
} = {}) {
    let report = Buffer.from(initialReport)
    let isOpen = false
    const claimed = new Set()
    const calls = {
        open: 0,
        close: 0,
        descriptorProbes: [],
        getReports: [],
        setReports: []
    }

    const record = (ev) => {
        if (onEvent) onEvent(ev)
    }

    const ifaceObjs = interfaces.map(cfg => ({
        interfaceNumber: cfg.interfaceNumber,
        descriptor: {
            bInterfaceNumber: cfg.interfaceNumber,
            bInterfaceClass: cfg.bInterfaceClass,
            extra: cfg.extra || Buffer.alloc(0)
        },
        claim() {
            if (!isOpen) throw new Error('Device not open')
            if (cfg.claimError) throw cfg.claimError
            if (claimed.has(cfg.interfaceNumber)) throw new Error(`Interface ${cfg.interfaceNumber} already claimed`)
            claimed.add(cfg.interfaceNumber)
            record({ type: 'claim', iface: cfg.interfaceNumber })
        },
        release(cb) {
            const done = () => {
                claimed.delete(cfg.interfaceNumber)
                record({ type: 'release', iface: cfg.interfaceNumber })
                cb(null)
            }
            if (delayMs > 0) setTimeout(done, delayMs)
            else queueMicrotask(done)
        }
    }))

    const ifaceByNum = new Map(ifaceObjs.map(i => [i.interfaceNumber, i]))
    const reportDescByNum = new Map(interfaces.map(cfg => [cfg.interfaceNumber, cfg.reportDescriptor]))

    const dev = {
        busNumber,
        deviceAddress,
        deviceDescriptor: {
            idVendor: vendorId,
            idProduct: productId,
            iSerialNumber: 3
        },
        interfaces: undefined,
        open() {
            if (openError) throw openError
            if (isOpen) throw new Error('Device already open')
            isOpen = true
            calls.open++
            dev.interfaces = ifaceObjs
            record({ type: 'open' })
        },
        close() {
            if (!isOpen) throw new Error('Device is not opened')
            if (claimed.size > 0) throw new Error('Cannot close with claimed interfaces')
            isOpen = false
            calls.close++
            record({ type: 'close' })
        },
        interface(num) {
            if (!isOpen) throw new Error('Device not open')
            const found = ifaceByNum.get(num)
            if (!found) throw new Error(`Unknown interface ${num}`)
            return found
        },
        getStringDescriptor(index, cb) {
            if (!isOpen) return cb(new Error('Device not open'))
            const run = () => {
                if (index !== 3) return cb(new Error(`Unexpected string index ${index}`))
                cb(null, serial)
            }
            if (delayMs > 0) setTimeout(run, delayMs)
            else queueMicrotask(run)
        },
        controlTransfer(bmRequestType, bRequest, wValue, wIndex, dataOrLength, cb) {
            if (!isOpen) return cb(new Error('Device not open'))
            if (!claimed.has(wIndex)) return cb(new Error(`Interface ${wIndex} is not claimed`))

            const run = () => {
                // Standard GET_DESCRIPTOR for HID Report Descriptor
                if (bmRequestType === 0x81 && bRequest === 0x06 && wValue === 0x2200) {
                    calls.descriptorProbes.push({ wIndex, length: dataOrLength })
                    const desc = reportDescByNum.get(wIndex)
                    if (!desc) return cb(new Error(`No report descriptor on interface ${wIndex}`))
                    return cb(null, desc.subarray(0, dataOrLength))
                }

                // HID GET_REPORT (Feature, configured reportId)
                if (bmRequestType === 0xa1 && bRequest === 0x01 && wValue === (0x0300 | reportId)) {
                    calls.getReports.push({ wIndex, length: dataOrLength, wValue })
                    return cb(null, Buffer.from(report))
                }

                // HID SET_REPORT (Feature, configured reportId)
                if (bmRequestType === 0x21 && bRequest === 0x09 && wValue === (0x0300 | reportId)) {
                    const written = Buffer.from(dataOrLength)
                    calls.setReports.push({ wIndex, data: written, wValue })
                    report = written
                    return cb(null, written.length)
                }

                cb(new Error(`Unexpected controlTransfer: ${bmRequestType}, ${bRequest}, ${wValue}, ${wIndex}`))
            }

            if (delayMs > 0) setTimeout(run, delayMs)
            else queueMicrotask(run)
        },
        _calls: calls,
        _getCurrentReport: () => Buffer.from(report)
    }

    return dev
}

test('package.json build.files includes src/apple-display-utils.js', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    assert.ok(pkg.build.files.includes('src/apple-display-utils.js'))
})

test('profiles define Studio Display 2026 (0x1118) and Pro Display XDR (0x9243)', () => {
    const studio2026 = getAppleDisplayProfile(STUDIO_DISPLAY_2026_PRODUCT_ID)
    assert.equal(studio2026.minBrightness, 400)
    assert.equal(studio2026.maxBrightness, 60000)
    assert.equal(studio2026.brightnessInterface, 0x07)
    assert.equal(studio2026.modelName, 'Apple Studio Display')

    const proXdr = getAppleDisplayProfile(PRO_DISPLAY_XDR_PRODUCT_ID)
    assert.equal(proXdr.minBrightness, 400)
    assert.equal(proXdr.maxBrightness, 50000)
    assert.equal(proXdr.brightnessInterface, null)
    assert.equal(proXdr.modelName, 'Apple Pro Display XDR')

    assert.equal(getAppleDisplayProfile(0x1114), null)
    assert.equal(isSupportedFallbackAppleDisplay({ idVendor: APPLE_VENDOR_ID, idProduct: 0x1118 }), true)
    assert.equal(isSupportedFallbackAppleDisplay({ idVendor: APPLE_VENDOR_ID, idProduct: 0x9243 }), true)
    assert.equal(isSupportedFallbackAppleDisplay({ idVendor: 0x1234, idProduct: 0x9243 }), false)
    assert.equal(isSupportedFallbackAppleDisplay({ idVendor: APPLE_VENDOR_ID, idProduct: 0x1114 }), false)
})

test('brightness scaling and uint32LE report encoding preserve bytes 5-6', () => {
    const studioProfile = getAppleDisplayProfile(0x1118)
    const xdrProfile = getAppleDisplayProfile(0x9243)

    assert.equal(percentToRawBrightness(0, studioProfile), 400)
    assert.equal(percentToRawBrightness(50, studioProfile), 30200)
    assert.equal(percentToRawBrightness(100, studioProfile), 60000)

    assert.equal(percentToRawBrightness(0, xdrProfile), 400)
    assert.equal(percentToRawBrightness(50, xdrProfile), 25200)
    assert.equal(percentToRawBrightness(100, xdrProfile), 50000)
    assert.equal(percentToRawBrightness(-15, xdrProfile), 400)
    assert.equal(percentToRawBrightness(150, xdrProfile), 50000)
    assert.throws(() => percentToRawBrightness(NaN, xdrProfile), RangeError)

    assert.equal(rawBrightnessToPercent(400, xdrProfile), 0)
    assert.equal(rawBrightnessToPercent(25200, xdrProfile), 50)
    assert.equal(rawBrightnessToPercent(50000, xdrProfile), 100)
    assert.equal(rawBrightnessToPercent(200, xdrProfile), 0)
    assert.equal(rawBrightnessToPercent(80000, xdrProfile), 100)

    const existing = Buffer.from([0x01, 0x90, 0x01, 0x00, 0x00, 0xab, 0xcd])
    const reportMax = buildBrightnessReport(100, xdrProfile, existing)
    assert.deepEqual(reportMax, Buffer.from([0x01, 0x50, 0xc3, 0x00, 0x00, 0xab, 0xcd]))
    assert.equal(parseBrightnessReport(reportMax, xdrProfile), 100)

    const reportNoPrior = buildBrightnessReport(0, xdrProfile)
    assert.deepEqual(reportNoPrior, Buffer.from([0x01, 0x90, 0x01, 0x00, 0x00, 0x00, 0x00]))
    assert.equal(parseBrightnessReport(reportNoPrior, xdrProfile), 0)

    // Verify full 32-bit LE decoding (value > 65535 clamps cleanly to 100%, not truncated to uint16)
    const high32Report = Buffer.from([0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00]) // 65536
    assert.equal(parseBrightnessReport(high32Report, xdrProfile), 100)

    assert.throws(() => parseBrightnessReport(Buffer.from([0x01, 0x00]), xdrProfile))
})

test('HID class descriptor length and report descriptor parser match Usage Page 0x0082 / Usage 0x0010', () => {
    const extra = buildHidClassExtra(142, [{ type: 0x23, length: 16 }])
    assert.equal(getHidReportDescriptorLength(extra), 142)

    // Preceded by another class descriptor
    const combined = Buffer.concat([Buffer.from([0x04, 0x24, 0x00, 0x01]), buildHidClassExtra(88)])
    assert.equal(getHidReportDescriptorLength(combined), 88)
    assert.equal(getHidReportDescriptorLength(Buffer.alloc(0)), 1024)

    // Standard Apple Pro Display XDR brightness descriptor (includes 4-byte short item)
    assert.equal(hidDescriptorHasBrightnessUsage(PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR), true)
    assert.equal(hidDescriptorHasBrightnessUsage(NON_BRIGHTNESS_HID_DESCRIPTOR), false)

    // 2-byte Usage Page (0x0082) + 2-byte Usage (0x0010)
    assert.equal(hidDescriptorHasBrightnessUsage(Buffer.from([
        0x06, 0x82, 0x00,
        0x0a, 0x10, 0x00,
        0xb1, 0x02
    ])), true)

    // Extended 4-byte Usage (0x00820010)
    assert.equal(hidDescriptorHasBrightnessUsage(Buffer.from([
        0x0b, 0x10, 0x00, 0x82, 0x00,
        0xb1, 0x02
    ])), true)

    // Global Push/Pop preserves Usage Page 0x0082
    assert.equal(hidDescriptorHasBrightnessUsage(Buffer.from([
        0x05, 0x82, // Usage Page 0x0082
        0xa4,       // Push
        0x05, 0x0c, // Usage Page 0x000C
        0x09, 0x10, // Usage 0x0010 under 0x000C (must not match)
        0xb4,       // Pop (back to 0x0082)
        0x09, 0x10  // Usage 0x0010 under 0x0082 (matches!)
    ])), true)

    // Usage Min / Usage Max range containing 0x0010
    assert.equal(hidDescriptorHasBrightnessUsage(Buffer.from([
        0x05, 0x82,
        0x19, 0x08,
        0x29, 0x20,
        0xb1, 0x02
    ])), true)

    // Long item (0xFE) skipped without losing alignment
    assert.equal(hidDescriptorHasBrightnessUsage(Buffer.from([
        0xfe, 0x02, 0x01, 0xaa, 0xbb,
        0x05, 0x82,
        0x09, 0x10
    ])), true)

    // Usage Page 0x0082 with non-brightness Usage (0x0012 Contrast) does not match
    assert.equal(hidDescriptorHasBrightnessUsage(Buffer.from([
        0x05, 0x82,
        0x09, 0x12,
        0xb1, 0x02
    ])), false)

    // Truncated descriptor does not throw
    assert.equal(hidDescriptorHasBrightnessUsage(Buffer.from([0x06, 0x82])), false)
    assert.equal(hidDescriptorHasBrightnessUsage(null), false)
})

test('Pro Display XDR (0x9243) dynamically discovers HID interface, caches it, and preserves bytes 5-6 on write', async () => {
    const mockDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        serial: 'C021343007CJLC0AW\0 ',
        busNumber: 2,
        deviceAddress: 10,
        initialReport: Buffer.from([0x01, 0x70, 0x62, 0x00, 0x00, 0x5a, 0xa5]),
        interfaces: [
            { interfaceNumber: 0, bInterfaceClass: 0x01 }, // Audio (not HID)
            {
                interfaceNumber: 2,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(NON_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: NON_BRIGHTNESS_HID_DESCRIPTOR
            },
            {
                interfaceNumber: 3,
                bInterfaceClass: USB_CLASS_HID,
                claimError: new Error('LIBUSB_ERROR_ACCESS')
            },
            {
                interfaceNumber: 5,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR
            }
        ]
    })

    const displays = getFallbackAppleDisplays([], {
        usb: { getDeviceList: () => [mockDev] },
        log: () => {}
    })
    assert.equal(displays.length, 1)
    const display = displays[0]

    assert.equal(display.getProductId(), PRO_DISPLAY_XDR_PRODUCT_ID)
    assert.equal(display.getModelName(), 'Apple Pro Display XDR')
    assert.equal(await display.getSerialNumber(), 'C021343007CJLC0AW')
    assert.equal(await display.getBrightness(), 50)

    await display.setBrightness(100)
    assert.equal(await display.getBrightness(), 100)

    // Interface discovery probed interface 2 then matched interface 5, and cached it (no re-probing)
    assert.deepEqual(mockDev._calls.descriptorProbes.map(p => p.wIndex), [2, 5])
    assert.equal(mockDev._calls.setReports.length, 1)
    assert.equal(mockDev._calls.setReports[0].wIndex, 5)
    assert.deepEqual(
        mockDev._calls.setReports[0].data,
        Buffer.from([0x01, 0x50, 0xc3, 0x00, 0x00, 0x5a, 0xa5])
    )
    assert.equal(mockDev._calls.open, mockDev._calls.close)
})

test('Studio Display 2026 (0x1118) uses static interface 0x07 without HID descriptor discovery', async () => {
    const mockDev = createMockUsbDevice({
        productId: STUDIO_DISPLAY_2026_PRODUCT_ID,
        serial: 'STUDIO2026SERIAL',
        busNumber: 2,
        deviceAddress: 11,
        initialReport: Buffer.from([0x01, 0xf8, 0x75, 0x00, 0x00, 0x11, 0x22]), // 30200 = 50%
        interfaces: [
            { interfaceNumber: 0x07, bInterfaceClass: USB_CLASS_HID }
        ]
    })

    const displays = getFallbackAppleDisplays(['ALREADY_HANDLED'], {
        usb: { getDeviceList: () => [mockDev] },
        log: () => {}
    })
    assert.equal(displays.length, 1)
    const display = displays[0]

    assert.equal(display.getModelName(), 'Apple Studio Display')
    assert.equal(await display.getSerialNumber(), 'STUDIO2026SERIAL')
    assert.equal(await display.getBrightness(), 50)

    await display.setBrightness(100)
    assert.equal(mockDev._calls.descriptorProbes.length, 0)
    assert.equal(mockDev._calls.setReports[0].wIndex, 0x07)
    assert.deepEqual(
        mockDev._calls.setReports[0].data,
        Buffer.from([0x01, 0x60, 0xea, 0x00, 0x00, 0x11, 0x22])
    )

    // Deduplicates serials already handled by studio-display-control
    const dupDisplays = getFallbackAppleDisplays(['STUDIO2026SERIAL'], {
        usb: { getDeviceList: () => [mockDev] },
        log: () => {}
    })
    assert.equal(await dupDisplays[0].getSerialNumber(), undefined)
})

test('failed HID discovery closes device cleanly and failed open does not close', async () => {
    const noMatchDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        busNumber: 3,
        deviceAddress: 1,
        interfaces: [
            {
                interfaceNumber: 1,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(NON_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: NON_BRIGHTNESS_HID_DESCRIPTOR
            }
        ]
    })

    const [noMatchDisplay] = getFallbackAppleDisplays([], {
        usb: { getDeviceList: () => [noMatchDev] },
        log: () => {}
    })
    await assert.rejects(() => noMatchDisplay.getBrightness(), /Could not find HID brightness interface/)
    assert.equal(noMatchDev._calls.open, 1)
    assert.equal(noMatchDev._calls.close, 1)

    const openFailDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        busNumber: 3,
        deviceAddress: 2,
        openError: new Error('LIBUSB_ERROR_NOT_SUPPORTED')
    })
    const [openFailDisplay] = getFallbackAppleDisplays([], {
        usb: { getDeviceList: () => [openFailDev] },
        log: () => {}
    })
    await assert.rejects(() => openFailDisplay.getBrightness(), /LIBUSB_ERROR_NOT_SUPPORTED/)
    assert.equal(openFailDev._calls.close, 0)
})

test('per-device async mutex serializes same-device calls, recovers after errors, and isolates different devices', async () => {
    const events = []
    let activeCount = 0
    let maxConcurrentSameDevice = 0

    const devA = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        serial: 'XDR-A',
        busNumber: 4,
        deviceAddress: 1,
        delayMs: 10,
        interfaces: [
            {
                interfaceNumber: 5,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR
            }
        ],
        onEvent(ev) {
            if (ev.type === 'open') {
                activeCount++
                maxConcurrentSameDevice = Math.max(maxConcurrentSameDevice, activeCount)
            } else if (ev.type === 'close') {
                activeCount--
            }
            events.push(`A:${ev.type}`)
        }
    })

    // Second wrapper targeting the same busNumber/deviceAddress must share the same mutex
    const [displayA1] = getFallbackAppleDisplays([], { usb: { getDeviceList: () => [devA] }, log: () => {} })
    const [displayA2] = getFallbackAppleDisplays([], { usb: { getDeviceList: () => [devA] }, log: () => {} })

    const results = await Promise.allSettled([
        displayA1.setBrightness(25),
        displayA1.withBrightnessInterface(async () => { throw new Error('transient usb error') }),
        displayA2.setBrightness(75),
        displayA1.getBrightness()
    ])

    assert.equal(results[0].status, 'fulfilled')
    assert.equal(results[1].status, 'rejected')
    assert.equal(results[2].status, 'fulfilled')
    assert.equal(results[3].status, 'fulfilled')
    assert.equal(results[3].value, 75)
    assert.equal(maxConcurrentSameDevice, 1)

    // Two distinct devices run concurrently without blocking each other
    let simultaneousActive = 0
    let maxSimultaneousAcrossDevices = 0
    const makeConcurrentDev = (address) => createMockUsbDevice({
        productId: STUDIO_DISPLAY_2026_PRODUCT_ID,
        serial: `SD-${address}`,
        busNumber: 5,
        deviceAddress: address,
        delayMs: 25,
        interfaces: [{ interfaceNumber: 0x07, bInterfaceClass: USB_CLASS_HID }],
        onEvent(ev) {
            if (ev.type === 'open') {
                simultaneousActive++
                maxSimultaneousAcrossDevices = Math.max(maxSimultaneousAcrossDevices, simultaneousActive)
            } else if (ev.type === 'close') {
                simultaneousActive--
            }
        }
    })

    const [d1, d2] = getFallbackAppleDisplays([], {
        usb: { getDeviceList: () => [makeConcurrentDev(1), makeConcurrentDev(2)] },
        log: () => {}
    })
    await Promise.all([d1.getBrightness(), d2.getBrightness()])
    assert.equal(maxSimultaneousAcrossDevices, 2)
})

test('alias matching binds APPAE2D / prodisplayxdr without duplicating or swapping sliders', () => {
    const proDisplayWin32 = {
        id: '\\\\?\\DISPLAY#APPAE2D#5&871A489&0&UID4353',
        key: '5&871A489&0&UID4353',
        hwid: ['\\\\?\\DISPLAY', 'APPAE2D', '5&871A489&0&UID4353'],
        name: 'Generic Monitor (ProDisplayXDR)',
        type: 'none'
    }
    const studioDisplayWin32 = {
        id: '\\\\?\\DISPLAY#APPAE3A#5&1111111&0&UID4352',
        key: '5&1111111&0&UID4352',
        hwid: ['\\\\?\\DISPLAY', 'APPAE3A', '5&1111111&0&UID4352'],
        name: 'Studio Display',
        type: 'none'
    }
    const dellWin32 = {
        id: '\\\\?\\DISPLAY#DEL419A#5&2222222&0&UID4354',
        key: '5&2222222&0&UID4354',
        hwid: ['\\\\?\\DISPLAY', 'DEL419A', '5&2222222&0&UID4354'],
        name: 'DELL U2723QE',
        type: 'ddcci'
    }

    assert.equal(isProDisplayXDRAlias(proDisplayWin32), true)
    assert.equal(isProDisplayXDRAlias({ name: 'Pro Display XDR', hwid: ['DISPLAY', 'UNKNOWN', 'K1'] }), true)
    assert.equal(isProDisplayXDRAlias(studioDisplayWin32), false)
    assert.equal(isStudioDisplayAlias(proDisplayWin32), true)
    assert.equal(isStudioDisplayAlias({ name: 'ProDisplayXDR' }), true)
    assert.equal(isStudioDisplayAlias(dellWin32), false)

    // Mixed Studio Display + Pro Display XDR: each binds to its matching Windows display key
    const monitors = {
        [dellWin32.key]: { ...dellWin32 },
        [studioDisplayWin32.key]: { ...studioDisplayWin32 },
        [proDisplayWin32.key]: { ...proDisplayWin32 }
    }
    const xdrKey = getAppleDisplayAliasKey(monitors, [], 'C021343007CJLC0AW', {
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        modelName: 'Apple Pro Display XDR'
    })
    assert.equal(xdrKey, proDisplayWin32.key)

    const studioKey = getAppleDisplayAliasKey(monitors, [xdrKey], 'STUDIO_SERIAL', {
        productId: STUDIO_DISPLAY_2026_PRODUCT_ID,
        modelName: 'Apple Studio Display'
    })
    assert.equal(studioKey, studioDisplayWin32.key)

    // Re-pairing after DDC/CI resets type to "none" while serial remains on the monitor
    monitors[proDisplayWin32.key].serial = 'C021343007CJLC0AW'
    monitors[proDisplayWin32.key].type = 'none'
    assert.equal(
        getAppleDisplayAliasKey(monitors, [], 'C021343007CJLC0AW', { productId: PRO_DISPLAY_XDR_PRODUCT_ID }),
        proDisplayWin32.key
    )
})

function loadMonitorsAppleFunctions({ sdctl, usb }) {
    const source = fs.readFileSync(path.join(root, 'src/Monitors.js'), 'utf8')
    const startIdx = source.indexOf('let appleStudioUnavailable = false')
    const endIdx = source.indexOf('getHDRDisplays = async')
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Could not locate Apple display section in src/Monitors.js')
    const snippet = source.slice(startIdx, endIdx)

    const ipcMessages = []
    const context = {
        monitors: {},
        monitorsAppleStudio: {},
        ipcMessages,
        process: { send: (msg) => ipcMessages.push(msg) },
        console: { log() {} },
        updateDisplay(target, key, info) {
            if (!target[key]) target[key] = {}
            Object.assign(target[key], info)
            return true
        },
        require(specifier) {
            if (specifier === './apple-display-utils') {
                return {
                    ...appleDisplayUtils,
                    getFallbackAppleDisplays: (existingSerials) =>
                        appleDisplayUtils.getFallbackAppleDisplays(existingSerials, { usb, log: () => {} })
                }
            }
            if (specifier === './pro-stand-rotation') return require(path.join(root, 'src/pro-stand-rotation'))
            if (specifier === 'studio-display-control') return sdctl
            throw new Error(`Unexpected require in Monitors Apple test: ${specifier}`)
        }
    }
    vm.createContext(context)
    vm.runInContext(snippet, context)
    return context
}

test('Monitors.js isolates per-display USB errors and avoids duplicating APPAE2D sliders across DDC/CI passes', async () => {
    const workingXdrDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        serial: 'C021343007CJLC0AW',
        busNumber: 6,
        deviceAddress: 1,
        initialReport: Buffer.from([0x01, 0x70, 0x62, 0x00, 0x00, 0x33, 0x44]),
        interfaces: [
            {
                interfaceNumber: 4,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR
            }
        ]
    })

    const brokenFallbackDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        busNumber: 6,
        deviceAddress: 2,
        openError: new Error('LIBUSB_ERROR_ACCESS')
    })

    const brokenSdctlDisplay = {
        async getSerialNumber() { throw new Error('broken studio display') },
        async getBrightness() { throw new Error('broken studio display') },
        async setBrightness() { throw new Error('broken studio display') },
        getModelName() { return 'Apple Studio Display' }
    }

    const ctx = loadMonitorsAppleFunctions({
        sdctl: { getDisplays: () => [brokenSdctlDisplay] },
        usb: { getDeviceList: () => [brokenFallbackDev, workingXdrDev] }
    })

    const monitors = {
        '5&871A489&0&UID4353': {
            id: '\\\\?\\DISPLAY#APPAE2D#5&871A489&0&UID4353',
            key: '5&871A489&0&UID4353',
            hwid: ['\\\\?\\DISPLAY', 'APPAE2D', '5&871A489&0&UID4353'],
            name: 'Generic Monitor (ProDisplayXDR)',
            type: 'none'
        }
    }
    ctx.monitors = monitors

    // Pass 1 (before DDC/CI)
    ctx.monitorsAppleStudio = await ctx.getStudioDisplay(monitors)
    assert.deepEqual(Object.keys(monitors), ['5&871A489&0&UID4353'])
    assert.equal(monitors['5&871A489&0&UID4353'].type, 'studio-display')
    assert.equal(monitors['5&871A489&0&UID4353'].serial, 'C021343007CJLC0AW')
    assert.equal(monitors['5&871A489&0&UID4353'].brightness, 50)

    // Simulate DDC/CI marking the monitor as unsupported
    monitors['5&871A489&0&UID4353'].type = 'none'

    // Pass 2 (after DDC/CI) — must re-attach to the exact same key without duplicating sliders
    ctx.monitorsAppleStudio = await ctx.getStudioDisplay(monitors)
    assert.deepEqual(Object.keys(monitors), ['5&871A489&0&UID4353'])
    assert.equal(monitors['5&871A489&0&UID4353'].type, 'studio-display')

    // Setting brightness via cached display succeeds and preserves trailing bytes
    assert.equal(await ctx.setStudioDisplayBrightness('C021343007CJLC0AW', 100), true)
    assert.deepEqual(
        workingXdrDev._getCurrentReport(),
        Buffer.from([0x01, 0x50, 0xc3, 0x00, 0x00, 0x33, 0x44])
    )

    // Setting brightness when cache is missing/broken falls back to rediscovery and isolates broken devices
    ctx.monitorsAppleStudio = {
        '5&871A489&0&UID4353': {
            async setBrightness() { throw new Error('stale usb handle') }
        }
    }
    assert.equal(await ctx.setStudioDisplayBrightness('C021343007CJLC0AW', 0), true)
    assert.deepEqual(
        workingXdrDev._getCurrentReport(),
        Buffer.from([0x01, 0x90, 0x01, 0x00, 0x00, 0x33, 0x44])
    )
})

test('WinUSB driver missing detection and Monitors.js warning IPC emit/clear cleanly', async () => {
    assert.equal(isWinUsbDriverMissingError(new Error('LIBUSB_ERROR_NOT_SUPPORTED')), true)
    assert.equal(isWinUsbDriverMissingError(new Error('LIBUSB_ERROR_ACCESS')), true)
    assert.equal(isWinUsbDriverMissingError({ errno: -12 }), true)
    assert.equal(isWinUsbDriverMissingError({ errno: -3 }), true)
    assert.equal(isWinUsbDriverMissingError(new Error('LIBUSB_ERROR_TIMEOUT')), false)
    assert.equal(isWinUsbDriverMissingError(null), false)

    // Stale mutex cache pruning succeeds without throwing
    pruneStaleDeviceCaches([])

    const missingWinUsbDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        busNumber: 8,
        deviceAddress: 1,
        openError: Object.assign(new Error('LIBUSB_ERROR_NOT_SUPPORTED'), { errno: -12 })
    })
    const workingXdrDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        serial: 'C021343007CJLC0AW',
        busNumber: 8,
        deviceAddress: 2,
        interfaces: [
            {
                interfaceNumber: 2,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR
            }
        ]
    })

    let currentDevices = [missingWinUsbDev]
    const ctx = loadMonitorsAppleFunctions({
        sdctl: { getDisplays: () => [] },
        usb: { getDeviceList: () => currentDevices }
    })

    // First scan with missing WinUSB emits warning status
    await ctx.getStudioDisplay({})
    assert.equal(ctx.ipcMessages.length, 1)
    assert.equal(ctx.ipcMessages[0].type, 'appleDisplayWinUsbStatus')
    assert.equal(ctx.ipcMessages[0].missing.length, 1)
    assert.equal(ctx.ipcMessages[0].missing[0].deviceId, 'USB\\VID_05AC&PID_9243')

    // Second scan with same missing state does NOT spam duplicate IPC messages
    await ctx.getStudioDisplay({})
    assert.equal(ctx.ipcMessages.length, 1)

    // Once WinUSB is installed and device opens cleanly, warning clears back to []
    currentDevices = [workingXdrDev]
    await ctx.getStudioDisplay({})
    assert.equal(ctx.ipcMessages.length, 2)
    assert.equal(ctx.ipcMessages[1].type, 'appleDisplayWinUsbStatus')
    assert.equal(ctx.ipcMessages[1].missing.length, 0)
})

test('parseBrightnessHidDescriptor extracts exact metadata from real 79-byte Pro Display XDR and Studio Display descriptors', () => {
    assert.equal(REAL_XDR_79_BYTE_BRIGHTNESS_DESCRIPTOR.length, 79)
    const xdrSpec = parseBrightnessHidDescriptor(REAL_XDR_79_BYTE_BRIGHTNESS_DESCRIPTOR)
    assert.deepEqual(xdrSpec, {
        reportId: 1,
        reportLength: 7,
        bitOffset: 8,
        byteOffset: 1,
        reportSize: 32,
        minBrightness: 400,
        maxBrightness: 50000,
        unit: 0x010000e1,
        unitExponent: -2,
        minNits: 4,
        maxNits: 500,
        durationField: {
            bitOffset: 40,
            byteOffset: 5,
            reportSize: 16,
            minDurationMs: 0,
            maxDurationMs: 20000
        }
    })
    assert.equal(hidDescriptorHasBrightnessUsage(REAL_XDR_79_BYTE_BRIGHTNESS_DESCRIPTOR), true)
    assert.equal(isValidBrightnessRange(xdrSpec), true)

    const studioSpec = parseBrightnessHidDescriptor(STUDIO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR)
    assert.deepEqual(studioSpec, {
        reportId: 1,
        reportLength: 7,
        bitOffset: 8,
        byteOffset: 1,
        reportSize: 32,
        minBrightness: 400,
        maxBrightness: 60000,
        unit: 0x010000e1,
        unitExponent: -2,
        minNits: 4,
        maxNits: 600,
        durationField: {
            bitOffset: 40,
            byteOffset: 5,
            reportSize: 16,
            minDurationMs: 0,
            maxDurationMs: 20000
        }
    })
    assert.equal(isValidBrightnessRange(studioSpec), true)

    // Minimal descriptor without Unit Exponent still parses range and leaves nit metadata null
    const noExpSpec = parseBrightnessHidDescriptor(PRO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR)
    assert.equal(noExpSpec.minBrightness, 400)
    assert.equal(noExpSpec.maxBrightness, 50000)
    assert.equal(noExpSpec.unitExponent, null)
    assert.equal(noExpSpec.minNits, null)
    assert.equal(noExpSpec.maxNits, null)
    assert.equal(noExpSpec.reportLength, 7)
    assert.equal(noExpSpec.byteOffset, 1)
    assert.equal(noExpSpec.reportSize, 32)

    // 5-byte descriptor without trailing Duration field reports reportLength 5
    const fiveByteSpec = parseBrightnessHidDescriptor(Buffer.from([
        0x85, 0x01, 0x05, 0x82, 0x09, 0x10,
        0x16, 0x90, 0x01, 0x27, 0x50, 0xc3, 0x00, 0x00,
        0x75, 0x20, 0x95, 0x01, 0xb1, 0x02
    ]))
    assert.equal(fiveByteSpec.reportLength, 5)
})

test('parseBrightnessHidDescriptor handles synthetic future ranges, custom offsets/widths, Push/Pop, and Usage Min/Max', () => {
    // Future 1000-nit SDR display: Report ID 2, 16-bit prefix padding, 32-bit brightness (400..100000, exp -2), 16-bit suffix
    const futureDescriptor = Buffer.from([
        0x05, 0x80,                   // Usage Page (Monitor)
        0x09, 0x01,                   // Usage (Monitor Control)
        0xa1, 0x01,                   // Collection (Application)
        0x85, 0x02,                   //   Report ID (2)
        0x75, 0x10,                   //   Report Size (16)
        0x95, 0x01,                   //   Report Count (1)
        0xb1, 0x03,                   //   Feature (Const, Var, Abs) -> bytes 1-2
        0x06, 0x82, 0x00,             //   Usage Page (VESA Virtual Controls)
        0x09, 0x10,                   //   Usage (Brightness)
        0x16, 0x90, 0x01,             //   Logical Min (400)
        0x27, 0xa0, 0x86, 0x01, 0x00, //   Logical Max (100000)
        0x55, 0x0e,                   //   Unit Exponent (-2)
        0x75, 0x20,                   //   Report Size (32)
        0x95, 0x01,                   //   Report Count (1)
        0xb1, 0x02,                   //   Feature (Data, Var, Abs) -> bytes 3-6
        0x05, 0x0f,                   //   Usage Page (Physical Interface)
        0x09, 0x50,                   //   Usage (Duration)
        0x15, 0x00,                   //   Logical Min (0)
        0x26, 0x20, 0x4e,             //   Logical Max (20000)
        0x55, 0x0d,                   //   Unit Exponent (-3 -> ms)
        0x75, 0x10,                   //   Report Size (16)
        0xb1, 0x02,                   //   Feature (Data, Var, Abs) -> bytes 7-8
        0x85, 0x03,                   //   Different Report ID (3) must NOT inflate Report ID 2 length
        0x75, 0x20,
        0xb1, 0x02,
        0xc0
    ])
    const futureSpec = parseBrightnessHidDescriptor(futureDescriptor)
    assert.deepEqual(futureSpec, {
        reportId: 2,
        reportLength: 9,
        bitOffset: 24,
        byteOffset: 3,
        reportSize: 32,
        minBrightness: 400,
        maxBrightness: 100000,
        unit: null,
        unitExponent: -2,
        minNits: 4,
        maxNits: 1000,
        durationField: {
            bitOffset: 56,
            byteOffset: 7,
            reportSize: 16,
            minDurationMs: 0,
            maxDurationMs: 20000
        }
    })

    const effective = resolveEffectiveBrightnessProfile(getAppleDisplayProfile(PRO_DISPLAY_XDR_PRODUCT_ID), futureSpec)
    assert.equal(effective.minBrightness, 400)
    assert.equal(effective.maxBrightness, 100000)
    assert.equal(effective.reportId, 2)
    assert.equal(effective.reportLength, 9)
    assert.equal(effective.byteOffset, 3)
    assert.equal(effective.reportSize, 32)
    assert.equal(effective.minNits, 4)
    assert.equal(effective.maxNits, 1000)
    assert.equal(effective.dynamicRangeApplied, true)

    // Encoding/decoding preserves surrounding prefix (0x12, 0x34) and suffix (0xab, 0xcd) bytes
    const prior = Buffer.from([0x02, 0x12, 0x34, 0x00, 0x00, 0x00, 0x00, 0xab, 0xcd])
    const encoded = buildBrightnessReport(50, effective, prior)
    assert.equal(encoded.length, 9)
    assert.equal(encoded[0], 0x02)
    assert.equal(encoded[1], 0x12)
    assert.equal(encoded[2], 0x34)
    assert.equal(encoded.readUInt32LE(3), 50200)
    assert.equal(encoded[7], 0xab)
    assert.equal(encoded[8], 0xcd)
    assert.equal(parseBrightnessReport(encoded, effective), 50)

    // Push/Pop preserves Logical Min/Max & Unit Exponent; Usage Min/Max locates Brightness slot offset
    const pushPopAndRangeDescriptor = Buffer.from([
        0x06, 0x82, 0x00,       // Usage Page (0x0082)
        0x15, 0x00,             // Logical Min (0)
        0x26, 0xe8, 0x03,       // Logical Max (1000)
        0x55, 0x00,             // Unit Exponent (0)
        0x75, 0x10,             // Report Size (16)
        0x95, 0x03,             // Report Count (3)
        0xa4,                   // Push
        0x05, 0x0c,             //   Usage Page (Consumer)
        0x15, 0x05,             //   Logical Min (5)
        0x25, 0x0a,             //   Logical Max (10)
        0x55, 0x0d,             //   Unit Exponent (-3)
        0x75, 0x08,             //   Report Size (8)
        0xb4,                   // Pop
        0x19, 0x0f,             // Usage Min (0x0F)
        0x29, 0x11,             // Usage Max (0x11) -> 0x10 is index 1 (bitOffset 16, byteOffset 2)
        0xb1, 0x02              // Feature (Data, Var, Abs), Report ID 0
    ])
    const rangeSpec = parseBrightnessHidDescriptor(pushPopAndRangeDescriptor)
    assert.deepEqual(rangeSpec, {
        reportId: 0,
        reportLength: 6,
        bitOffset: 16,
        byteOffset: 2,
        reportSize: 16,
        minBrightness: 0,
        maxBrightness: 1000,
        unit: null,
        unitExponent: 0,
        minNits: 0,
        maxNits: 1000
    })

    const rangeProfile = resolveEffectiveBrightnessProfile(getAppleDisplayProfile(PRO_DISPLAY_XDR_PRODUCT_ID), rangeSpec)
    const rangePrior = Buffer.from([0x11, 0x22, 0x00, 0x00, 0x55, 0x66])
    const rangeEncoded = buildBrightnessReport(25, rangeProfile, rangePrior)
    assert.deepEqual(rangeEncoded, Buffer.from([0x11, 0x22, 0xfa, 0x00, 0x55, 0x66]))
    assert.equal(parseBrightnessReport(rangeEncoded, rangeProfile), 25)
})

test('malformed, inverted, omitted, and overflowing descriptors fall back safely to static profile defaults', () => {
    const baseProfile = getAppleDisplayProfile(PRO_DISPLAY_XDR_PRODUCT_ID)

    // Non-brightness and Input-only descriptors return null
    assert.equal(parseBrightnessHidDescriptor(NON_BRIGHTNESS_HID_DESCRIPTOR), null)
    assert.equal(parseBrightnessHidDescriptor(Buffer.from([
        0x06, 0x82, 0x00, 0x09, 0x10, 0x16, 0x90, 0x01, 0x27, 0x50, 0xc3, 0x00, 0x00, 0x75, 0x20, 0x95, 0x01, 0x81, 0x02
    ])), null)
    assert.equal(parseBrightnessHidDescriptor(null), null)
    assert.equal(parseBrightnessHidDescriptor(Buffer.from([0x06, 0x82])), null)

    // Inverted bounds (min > max)
    const inverted = parseBrightnessHidDescriptor(Buffer.from([
        0x85, 0x01, 0x06, 0x82, 0x00, 0x09, 0x10,
        0x16, 0x00, 0x05, // Logical Min (1280)
        0x26, 0x90, 0x01, // Logical Max (400)
        0x55, 0x0e,
        0x75, 0x20, 0x95, 0x01, 0xb1, 0x02
    ]))
    assert.equal(isValidBrightnessRange(inverted), false)
    assert.equal(inverted.minNits, null)
    assert.equal(inverted.maxNits, null)
    const invertedFallback = resolveEffectiveBrightnessProfile(baseProfile, inverted)
    assert.equal(invertedFallback.minBrightness, baseProfile.minBrightness)
    assert.equal(invertedFallback.maxBrightness, baseProfile.maxBrightness)
    assert.equal(invertedFallback.dynamicRangeApplied, false)
    assert.equal(invertedFallback.minNits, null)
    assert.equal(invertedFallback.maxNits, null)

    // Equal bounds (min === max)
    const equalBounds = parseBrightnessHidDescriptor(Buffer.from([
        0x85, 0x01, 0x06, 0x82, 0x00, 0x09, 0x10,
        0x16, 0x90, 0x01, 0x26, 0x90, 0x01,
        0x75, 0x20, 0x95, 0x01, 0xb1, 0x02
    ]))
    assert.equal(isValidBrightnessRange(equalBounds), false)
    assert.equal(resolveEffectiveBrightnessProfile(baseProfile, equalBounds).dynamicRangeApplied, false)

    // Omitted Logical Min/Max
    const missingBounds = parseBrightnessHidDescriptor(Buffer.from([
        0x85, 0x01, 0x06, 0x82, 0x00, 0x09, 0x10,
        0x75, 0x20, 0x95, 0x01, 0xb1, 0x02
    ]))
    assert.equal(missingBounds.minBrightness, null)
    assert.equal(missingBounds.maxBrightness, null)
    const missingFallback = resolveEffectiveBrightnessProfile(baseProfile, missingBounds)
    assert.equal(missingFallback.minBrightness, 400)
    assert.equal(missingFallback.maxBrightness, 50000)
    assert.equal(missingFallback.dynamicRangeApplied, false)

    // Overflow: maxBrightness 100000 exceeds 16-bit reportSize max (65535)
    const overflow = parseBrightnessHidDescriptor(Buffer.from([
        0x85, 0x01, 0x06, 0x82, 0x00, 0x09, 0x10,
        0x16, 0x90, 0x01,
        0x27, 0xa0, 0x86, 0x01, 0x00,
        0x75, 0x10, 0x95, 0x01, 0xb1, 0x02
    ]))
    const overflowFallback = resolveEffectiveBrightnessProfile(baseProfile, overflow)
    assert.equal(overflowFallback.minBrightness, baseProfile.minBrightness)
    assert.equal(overflowFallback.maxBrightness, baseProfile.maxBrightness)
    assert.equal(overflowFallback.reportId, baseProfile.reportId)
    assert.equal(overflowFallback.reportLength, baseProfile.reportLength)
    assert.equal(overflowFallback.byteOffset, 1)
    assert.equal(overflowFallback.reportSize, 32)
    assert.equal(overflowFallback.dynamicRangeApplied, false)
})

test('dynamic bounds are cached per device, pruned cleanly, applied on static 0x1118 interfaces, and exposed on Monitors.js', async () => {
    // 1. Dynamic discovery returns brightnessSpec, applies 400..100000 range, caches across wrappers, and prunes cleanly
    const futureXdrDescriptor = Buffer.from([
        0x05, 0x80, 0x09, 0x01, 0xa1, 0x01,
        0x85, 0x02,
        0x06, 0x82, 0x00, 0x09, 0x10,
        0x16, 0x90, 0x01,
        0x27, 0xa0, 0x86, 0x01, 0x00, // 100000
        0x55, 0x0e,                   // -2 -> 4..1000 nits
        0x75, 0x20, 0x95, 0x01, 0xb1, 0x42,
        0x05, 0x0f, 0x09, 0x50, 0x75, 0x10, 0xb1, 0x42,
        0xc0
    ])
    const futureDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        serial: 'FUTURE-XDR-1',
        busNumber: 9,
        deviceAddress: 1,
        reportId: 0x02,
        initialReport: Buffer.from([0x02, 0x18, 0xc4, 0x00, 0x00, 0xde, 0xad]), // raw 50200 = 50%
        interfaces: [
            {
                interfaceNumber: 2,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(futureXdrDescriptor.length),
                reportDescriptor: futureXdrDescriptor
            }
        ]
    })

    // Direct discoverAndClaimBrightnessInterface returns { iface, interfaceNumber, brightnessSpec }
    futureDev.open()
    const discovered = await discoverAndClaimBrightnessInterface(futureDev, PRO_DISPLAY_XDR_PRODUCT_ID, () => {})
    assert.equal(discovered.interfaceNumber, 2)
    assert.equal(discovered.brightnessSpec.maxBrightness, 100000)
    assert.equal(discovered.brightnessSpec.maxNits, 1000)
    await new Promise(r => discovered.iface.release(r))
    futureDev.close()
    assert.equal(futureDev._calls.descriptorProbes.length, 1)

    // New wrapper for the same device reuses cached interface + dynamic bounds with 0 extra probes
    const [futureDisplay] = getFallbackAppleDisplays([], { usb: { getDeviceList: () => [futureDev] }, log: () => {} })
    assert.equal(await futureDisplay.getBrightness(), 50)
    await futureDisplay.setBrightness(100)
    assert.equal(futureDev._calls.descriptorProbes.length, 1)
    assert.deepEqual(
        futureDev._getCurrentReport(),
        Buffer.from([0x02, 0xa0, 0x86, 0x01, 0x00, 0xde, 0xad])
    )
    assert.deepEqual(futureDisplay.getBrightnessRange(), {
        minBrightness: 400,
        maxBrightness: 100000,
        reportId: 2,
        reportLength: 7,
        byteOffset: 1,
        reportSize: 32,
        unitExponent: -2,
        minNits: 4,
        maxNits: 1000,
        source: 'hid-descriptor'
    })

    // Pruning evicts stale cache entry so a subsequent read re-probes once
    pruneStaleDeviceCaches([])
    assert.equal(futureDisplay.getBrightnessRange().maxBrightness, 100000) // already hydrated on instance
    const [recreatedDisplay] = getFallbackAppleDisplays([], { usb: { getDeviceList: () => [futureDev] }, log: () => {} })
    assert.equal(recreatedDisplay.getBrightnessRange().source, 'profile-default')
    assert.equal(await recreatedDisplay.getBrightness(), 100)
    assert.equal(futureDev._calls.descriptorProbes.length, 2)

    // 2. Static-interface Studio Display 2026 (0x1118, iface 0x07) probes descriptor ONCE when HID class extra is present
    assert.equal(hasHidClassReportDescriptor(Buffer.alloc(0)), false)
    assert.equal(hasHidClassReportDescriptor(buildHidClassExtra(STUDIO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR.length)), true)

    const studioDev = createMockUsbDevice({
        productId: STUDIO_DISPLAY_2026_PRODUCT_ID,
        serial: 'STUDIO-DYN-1',
        busNumber: 9,
        deviceAddress: 2,
        initialReport: Buffer.from([0x01, 0xf8, 0x75, 0x00, 0x00, 0x12, 0x34]), // 30200 = 50%
        interfaces: [
            {
                interfaceNumber: 0x01,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(NON_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: NON_BRIGHTNESS_HID_DESCRIPTOR
            },
            {
                interfaceNumber: 0x07,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(STUDIO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: STUDIO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR
            }
        ]
    })
    const [studioDisplay] = getFallbackAppleDisplays([], { usb: { getDeviceList: () => [studioDev] }, log: () => {} })
    assert.equal(await studioDisplay.getBrightness(), 50)
    assert.equal(await studioDisplay.getBrightness(), 50)
    const [studioDisplay2] = getFallbackAppleDisplays([], { usb: { getDeviceList: () => [studioDev] }, log: () => {} })
    assert.equal(await studioDisplay2.getBrightness(), 50)
    // Probed interface 0x07 exactly once (never scanned interface 0x01)
    assert.deepEqual(studioDev._calls.descriptorProbes.map(p => p.wIndex), [0x07])
    assert.equal(studioDisplay2.getBrightnessRange().minNits, 4)
    assert.equal(studioDisplay2.getBrightnessRange().maxNits, 600)
    assert.equal(studioDisplay2.getBrightnessRange().source, 'hid-descriptor')

    // 3. Monitors.js surfaces parsed SDR nit metadata on appleBrightnessRange using real 79-byte XDR descriptor
    const realXdrDev = createMockUsbDevice({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        serial: 'REAL-XDR-META',
        busNumber: 9,
        deviceAddress: 3,
        initialReport: Buffer.from('01052a00000000', 'hex'), // raw 10757 -> 107.57 nits
        interfaces: [
            {
                interfaceNumber: 2,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(REAL_XDR_79_BYTE_BRIGHTNESS_DESCRIPTOR.length),
                reportDescriptor: REAL_XDR_79_BYTE_BRIGHTNESS_DESCRIPTOR
            }
        ]
    })
    const ctx = loadMonitorsAppleFunctions({
        sdctl: { getDisplays: () => [] },
        usb: { getDeviceList: () => [realXdrDev] }
    })
    const monitors = {
        '5&871A489&0&UID4353': {
            id: '\\\\?\\DISPLAY#APPAE2D#5&871A489&0&UID4353',
            key: '5&871A489&0&UID4353',
            hwid: ['\\\\?\\DISPLAY', 'APPAE2D', '5&871A489&0&UID4353'],
            name: 'Generic Monitor (ProDisplayXDR)',
            type: 'none'
        }
    }
    ctx.monitors = monitors
    ctx.monitorsAppleStudio = await ctx.getStudioDisplay(monitors)
    assert.deepEqual(monitors['5&871A489&0&UID4353'].appleBrightnessRange, {
        minBrightness: 400,
        maxBrightness: 50000,
        reportId: 1,
        reportLength: 7,
        byteOffset: 1,
        reportSize: 32,
        unitExponent: -2,
        minNits: 4,
        maxNits: 500,
        source: 'hid-descriptor'
    })

    // preserveCachedStudioDisplays keeps appleBrightnessRange across fast refreshes
    const preserved = {
        '5&871A489&0&UID4353': {
            name: 'Generic Monitor (ProDisplayXDR)',
            type: 'none'
        }
    }
    ctx.preserveCachedStudioDisplays(preserved)
    assert.deepEqual(
        preserved['5&871A489&0&UID4353'].appleBrightnessRange,
        monitors['5&871A489&0&UID4353'].appleBrightnessRange
    )

    // Verify readKnownBrightness & applyKnownBrightness forward appleBrightnessRange
    const monitorsSource = fs.readFileSync(path.join(root, 'src/Monitors.js'), 'utf8')
    assert.match(monitorsSource, /result\[monitor\.id\]\.appleBrightnessRange\s*=\s*monitor\.appleBrightnessRange/)
    const electronSource = fs.readFileSync(path.join(root, 'src/electron.js'), 'utf8')
    assert.match(electronSource, /"referenceModes",\s*"appleBrightnessRange"/)
})

test('static-interface descriptor probe respects timeout cooldown guard', async () => {
    let probeCount = 0
    const timeoutDev = createMockUsbDevice({
        productId: STUDIO_DISPLAY_2026_PRODUCT_ID,
        serial: 'STUDIO-TIMEOUT',
        busNumber: 10,
        deviceAddress: 1,
        initialReport: Buffer.from([0x01, 0xf8, 0x75, 0x00, 0x00, 0x00, 0x00]),
        interfaces: [
            {
                interfaceNumber: 0x07,
                bInterfaceClass: USB_CLASS_HID,
                extra: buildHidClassExtra(STUDIO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR.length),
                reportDescriptor: STUDIO_DISPLAY_BRIGHTNESS_HID_DESCRIPTOR
            }
        ]
    })
    const origControlTransfer = timeoutDev.controlTransfer.bind(timeoutDev)
    timeoutDev.controlTransfer = (bmRequestType, bRequest, wValue, wIndex, dataOrLength, cb) => {
        if (bmRequestType === 0x81 && bRequest === 0x06 && wValue === 0x2200) {
            probeCount++
            if (probeCount === 1) {
                return queueMicrotask(() => cb(Object.assign(new Error('LIBUSB_TRANSFER_TIMED_OUT'), { errno: 2 })))
            }
        }
        return origControlTransfer(bmRequestType, bRequest, wValue, wIndex, dataOrLength, cb)
    }

    const [display] = getFallbackAppleDisplays([], { usb: { getDeviceList: () => [timeoutDev] }, log: () => {} })
    assert.equal(await display.getBrightness(), 50)
    assert.equal(isDeviceInTimeoutCooldown(timeoutDev), true)
    assert.equal(probeCount, 1)
    assert.equal(display.getBrightnessRange().source, 'profile-default')

    // Subsequent call while in cooldown does NOT re-probe descriptor
    assert.equal(await display.getBrightness(), 50)
    assert.equal(probeCount, 1)

    // Once cooldown clears, next call probes once and caches dynamic bounds
    clearDeviceTimeoutCooldown(timeoutDev)
    assert.equal(await display.getBrightness(), 50)
    assert.equal(probeCount, 2)
    assert.equal(display.getBrightnessRange().source, 'hid-descriptor')
    assert.equal(display.getBrightnessRange().maxNits, 600)
})
