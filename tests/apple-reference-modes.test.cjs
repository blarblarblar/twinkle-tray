const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const {
    APPLE_VENDOR_ID,
    STUDIO_DISPLAY_XDR_2026_PRODUCT_ID,
    PRO_DISPLAY_XDR_PRODUCT_ID,
    USB_CLASS_HID,
    USB_DESCRIPTOR_TYPE_HID,
    USB_DESCRIPTOR_TYPE_REPORT,
    HID_USAGE_PAGE_APPLE_REFERENCE_MODES,
    HID_USAGE_APPLE_REF_ACTIVE_INDEX,
    HID_USAGE_APPLE_REF_QUERY_INDEX,
    REFERENCE_MODE_MAX_SLOTS,
    getAppleDisplayProfile,
    isSupportedFallbackAppleDisplay,
    parseReferenceModesHidDescriptor,
    parseReferenceModeCapabilitiesReport,
    buildActiveReferenceModeReport,
    buildQueryReferenceModeReport,
    parseReferenceModeReport5,
    isEmptyUnallocatedReferenceSlot,
    resolveReferenceModePreset,
    readDeviceReferenceModes,
    setDeviceReferenceMode,
    clearCachedRefModeCatalog,
    getCachedRefModeCatalog
} = require(path.join(root, 'src/apple-display-utils'))

const { getLightSensorBrightnessForMonitor } = require(path.join(root, 'src/light-sensor/light-sensor.utilts'))

// Real 492-byte Interface 4 ("Device Management") HID Report Descriptor captured from
// Apple Pro Display XDR (VID_05AC&PID_9243, bcdDevice 0x400c).
const PRO_DISPLAY_XDR_IFACE4_DESCRIPTOR = Buffer.from(
    '0600ff091aa10185fcc00600ff090ba101090b26ff0075089504850181220616' +
    'ff09039501b10209047540b102c00600ff0938a1010925a1030622ff85027700' +
    '80000095010a01008102c00a02009102c00600ff0a0200a1010620ff0a0100a1' +
    '0285030a0200253275209501b1030a0300b10285040a0400b10285050a050025' +
    '017508b1030a0600b1030a0800760008b1030a090076e017b1030a0a007510b1' +
    '030a0b00760002b1030a0c007510b1030a0d00760006b1030a0e00768000b103' +
    'c0c00600ff0937a10185060600ff0923a1000615ff0903950175408102c00520' +
    '0a0e0395017520b102c00600ff093aa1010925a1030623ff850776803e95010a' +
    '01008102c075200a02009102c00600ff0a4700a1010628ff0a4700a102850809' +
    '01257f75089501b102090276e01724b102090376000824b102c0c00600ff0a4a' +
    '00a101062aff0901a10285090902257f75089501b10209032476e017b1020904' +
    '760018b102c00906a102850a0907257f7508b1022409087540b102c0090aa102' +
    '850b090b760010b103c0090da102850c090e26ff7f7520b102090f24760038b1' +
    '02091026ff7f7520b102c0c00600ff094ca101062bff0901850d950175081500' +
    '2507b102090225007540b102c00600ff094ea101062dff0901850e9501750814' +
    '2507b1020902247540b102c0',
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

function buildMockReport5({
    reportId = 5,
    writable = false,
    valid = true,
    name = 'Pro Display XDR (P3-1600 nits)',
    description = 'General use P3 HDR mode.',
    locked = false,
    minNits = 4,
    maxNits = 500,
    defaultNits = 350,
    recommendedLux = NaN,
    primaries = [0.68, 0.32, 0.265, 0.69, 0.15, 0.06],
    whitePoint = [0.3127, 0.3290],
    gamma = 2.2,
    eotfType = 0,
    peakNits = 1600,
    sdrNits = 500,
    hdrEnabled = true,
    uuidHex = '58627742a50b43f0bfbab725628fcbc7'
} = {}) {
    const buf = Buffer.alloc(1299)
    buf[0] = reportId
    buf[1] = writable ? 1 : 0
    buf[2] = valid ? 1 : 0
    if (name) Buffer.from(name, 'utf16le').copy(buf, 3, 0, Math.min(256, name.length * 2))
    if (description) Buffer.from(description, 'utf16le').copy(buf, 259, 0, Math.min(764, description.length * 2))
    buf.writeUInt16LE(64, 1023)
    buf.writeUInt16LE(192, 1089)

    if (!valid && writable) {
        // Empty custom slot (flash 0xFF)
        buf.fill(0xff, 1025, 1089)
        buf.fill(0xff, 1091, 1283)
        buf.fill(0xff, 1283, 1299)
        return buf
    }
    if (!valid && !writable) {
        // Unallocated slot (all zeros)
        return buf
    }

    // Luminance blobB (64 B at offset 1025)
    const b = buf.subarray(1025, 1089)
    b[0] = 0x78; b[1] = 0x01; b[2] = 0x05; b[3] = 0x01
    if (locked) { b[4] = 1; b[5] = 1; b[6] = 1; b[7] = 1; b[37] = 1 }
    b.writeFloatBE(recommendedLux, 8)
    b.writeFloatBE(NaN, 12)
    b.writeFloatBE(minNits, 16)
    b.writeFloatBE(maxNits, 20)
    b.writeFloatBE(defaultNits, 24)
    b.writeFloatBE(locked ? defaultNits : maxNits, 38)

    // Colorimetry blobD (192 B at offset 1091)
    const d = buf.subarray(1091, 1283)
    d[0] = 0x79; d[1] = 0x01; d[2] = 0x04; d[3] = 0x01
    primaries.forEach((v, idx) => d.writeFloatBE(v, 4 + idx * 4))
    d.writeFloatBE(whitePoint[0], 28)
    d.writeFloatBE(whitePoint[1], 32)
    d.writeFloatBE(gamma, 40)
    d[100] = eotfType
    d.writeFloatBE(peakNits, 112)
    d.writeFloatBE(sdrNits, 120)
    d.writeFloatBE(0.0005, 128)
    d[136] = hdrEnabled ? 1 : 0

    Buffer.from(uuidHex, 'hex').copy(buf, 1283)
    return buf
}

function createMockRefModeDevice({
    productId = PRO_DISPLAY_XDR_PRODUCT_ID,
    busNumber = 4,
    deviceAddress = 12,
    ifaceNumber = 4,
    descriptor = PRO_DISPLAY_XDR_IFACE4_DESCRIPTOR,
    initialActiveIndex = 0,
    initialDefaultIndex = 0,
    initialQueryIndex = 50,
    slots = {}
} = {}) {
    let activeIndex = initialActiveIndex
    let queryIndex = initialQueryIndex
    let openCount = 0
    let closeCount = 0
    const setReportCalls = []

    const ifaceObj = {
        interfaceNumber: ifaceNumber,
        descriptor: {
            bInterfaceClass: USB_CLASS_HID,
            bInterfaceNumber: ifaceNumber,
            extra: buildHidClassExtra(descriptor.length)
        },
        claimed: false,
        claim() {
            if (this.claimed) throw new Error('already claimed')
            this.claimed = true
        },
        release(cb) {
            this.claimed = false
            cb(null)
        }
    }

    const dev = {
        busNumber,
        deviceAddress,
        deviceDescriptor: {
            idVendor: APPLE_VENDOR_ID,
            idProduct: productId,
            iSerialNumber: 3
        },
        interfaces: [ifaceObj],
        open() { openCount++ },
        close() { closeCount++ },
        interface(num) {
            assert.equal(num, ifaceNumber)
            return ifaceObj
        },
        controlTransfer(bmRequestType, bRequest, wValue, wIndex, dataOrLength, cb) {
            if (bmRequestType === 0x81 && bRequest === 0x06 && wValue === 0x2200) {
                return cb(null, descriptor)
            }
            const reportType = (wValue >> 8) & 0xff
            const reportId = wValue & 0xff

            if (bmRequestType === 0xA1 && bRequest === 0x01) {
                // GET_REPORT
                if (reportType === 0x03 && reportId === 0x03) {
                    const out = Buffer.alloc(9)
                    out[0] = 0x03
                    out.writeUInt32LE(initialDefaultIndex, 1)
                    out.writeUInt32LE(activeIndex, 5)
                    return cb(null, out)
                }
                if (reportType === 0x03 && reportId === 0x04) {
                    const out = Buffer.alloc(5)
                    out[0] = 0x04
                    out.writeUInt32LE(queryIndex, 1)
                    return cb(null, out)
                }
                if (reportType === 0x03 && reportId === 0x05) {
                    const slotBuf = slots[queryIndex] || buildMockReport5({ valid: false, writable: false, name: '', description: '' })
                    return cb(null, Buffer.from(slotBuf))
                }
                if (reportType === 0x01 && reportId === 0x06) {
                    const out = Buffer.alloc(9)
                    out[0] = 0x06
                    out.writeUInt32LE(activeIndex === 9 ? 160 : 1600, 1)
                    out.writeUInt32LE(activeIndex === 9 ? 160 : 1000, 5)
                    return cb(null, out)
                }
            }

            if (bmRequestType === 0x21 && bRequest === 0x09) {
                // SET_REPORT
                setReportCalls.push({ reportId, data: Buffer.from(dataOrLength) })
                if (reportType === 0x03 && reportId === 0x04) {
                    queryIndex = dataOrLength.readUInt32LE(1)
                    return cb(null)
                }
                if (reportType === 0x03 && reportId === 0x03) {
                    activeIndex = dataOrLength.readUInt32LE(5)
                    return cb(null)
                }
            }

            cb(new Error(`Unexpected controlTransfer bm=0x${bmRequestType.toString(16)} br=0x${bRequest.toString(16)} wV=0x${wValue.toString(16)}`))
        },
        getState() {
            return { activeIndex, queryIndex, openCount, closeCount, setReportCalls }
        }
    }

    return dev
}

test('parses real 492-byte Pro Display XDR Interface 4 HID descriptor', () => {
    assert.equal(PRO_DISPLAY_XDR_IFACE4_DESCRIPTOR.length, 492)
    const spec = parseReferenceModesHidDescriptor(PRO_DISPLAY_XDR_IFACE4_DESCRIPTOR)
    assert.ok(spec)
    assert.equal(spec.activeReportId, 3)
    assert.equal(spec.activeReportByteLength, 9)
    assert.equal(spec.defaultIndexByteOffset, 1)
    assert.equal(spec.activeIndexByteOffset, 5)
    assert.equal(spec.queryReportId, 4)
    assert.equal(spec.queryReportByteLength, 5)
    assert.equal(spec.queryIndexByteOffset, 1)
    assert.equal(spec.presetReportId, 5)
    assert.equal(spec.presetReportByteLength, 1299)
    assert.equal(spec.maxIndex, 50)
    assert.equal(spec.capabilitiesReportId, 6)
    assert.equal(spec.capabilitiesReportByteLength, 9)
})

test('parses Report 5 factory presets, locked modes, custom slots, and unallocated slots', () => {
    const xdrPreset = parseReferenceModeReport5(buildMockReport5({
        name: 'Pro Display XDR (P3-1600 nits)',
        locked: false,
        minNits: 4,
        maxNits: 500,
        defaultNits: 350,
        peakNits: 1600,
        sdrNits: 500,
        hdrEnabled: true
    }), 0)
    assert.equal(xdrPreset.valid, true)
    assert.equal(xdrPreset.factory, true)
    assert.equal(xdrPreset.brightnessLocked, false)
    assert.equal(xdrPreset.gamutLabel, 'P3')
    assert.equal(xdrPreset.whitePointLabel, 'D65')
    assert.equal(xdrPreset.hdrEnabled, true)
    assert.equal(xdrPreset.peakNits, 1600)
    assert.equal(xdrPreset.uuid, '58627742-a50b-43f0-bfba-b725628fcbc7')

    const photoPreset = parseReferenceModeReport5(buildMockReport5({
        name: 'Photography (P3-D65)',
        locked: true,
        minNits: 160,
        maxNits: 160,
        defaultNits: 160,
        recommendedLux: 64,
        peakNits: 160,
        sdrNits: 160,
        hdrEnabled: false,
        uuidHex: 'a8ef2abc4adf44338b8e3bced699e696'
    }), 9)
    assert.equal(photoPreset.brightnessLocked, true)
    assert.equal(photoPreset.defaultNits, 160)
    assert.equal(photoPreset.recommendedLux, 64)
    assert.equal(photoPreset.hdrEnabled, false)
    assert.equal(photoPreset.gamutLabel, 'P3')
    assert.equal(photoPreset.whitePointLabel, 'D65')

    const printPreset = parseReferenceModeReport5(buildMockReport5({
        name: 'Design & Print (P3-D50)',
        locked: true,
        minNits: 160,
        maxNits: 160,
        defaultNits: 160,
        whitePoint: [0.3457, 0.3585],
        peakNits: 160,
        sdrNits: 160,
        hdrEnabled: false
    }), 8)
    assert.equal(printPreset.whitePointLabel, 'D50')

    const hdtvPreset = parseReferenceModeReport5(buildMockReport5({
        name: 'HDTV Video (BT.709-BT.1886)',
        locked: true,
        minNits: 100,
        maxNits: 100,
        defaultNits: 100,
        primaries: [0.64, 0.33, 0.30, 0.60, 0.15, 0.06],
        gamma: 2.4,
        eotfType: 2,
        peakNits: 100,
        sdrNits: 100,
        hdrEnabled: false
    }), 3)
    assert.equal(hdtvPreset.gamutLabel, 'BT.709')
    assert.equal(hdtvPreset.transferLabel, 'BT.1886')
    assert.equal(hdtvPreset.brightnessLocked, true)

    const emptyCustom = parseReferenceModeReport5(buildMockReport5({ valid: false, writable: true, name: '', description: '' }), 11)
    assert.equal(emptyCustom.writable, true)
    assert.equal(emptyCustom.valid, false)
    assert.equal(isEmptyUnallocatedReferenceSlot(emptyCustom), false)

    const unallocated = parseReferenceModeReport5(buildMockReport5({ valid: false, writable: false, name: '', description: '' }), 31)
    assert.equal(isEmptyUnallocatedReferenceSlot(unallocated), true)
})

test('Report 3 builder preserves r3_f0 and validates index bounds; Report 6 decodes capabilities', () => {
    const cur = Buffer.from('030100000000000000', 'hex')
    const built = buildActiveReferenceModeReport(cur, 9)
    assert.equal(built.toString('hex'), '030100000009000000')
    assert.throws(() => buildActiveReferenceModeReport(cur, -1), RangeError)
    assert.throws(() => buildActiveReferenceModeReport(cur, REFERENCE_MODE_MAX_SLOTS + 1), RangeError)

    const q = buildQueryReferenceModeReport(9)
    assert.equal(q.toString('hex'), '0409000000')

    const caps = parseReferenceModeCapabilitiesReport(Buffer.from('0640060000e8030000', 'hex'))
    assert.deepEqual(caps, { peakNits: 1600, sustainedNits: 1000 })
})

test('readDeviceReferenceModes enumerates slots, stops at unallocated, restores R4, caches by serial, and supports Studio Display XDR (0x1116)', async () => {
    clearCachedRefModeCatalog()
    const slots = {
        0: buildMockReport5({ name: 'Pro Display XDR (P3-1600 nits)', locked: false, uuidHex: '58627742a50b43f0bfbab725628fcbc7' }),
        1: buildMockReport5({ name: 'Photography (P3-D65)', locked: true, minNits: 160, maxNits: 160, defaultNits: 160, hdrEnabled: false, uuidHex: 'a8ef2abc4adf44338b8e3bced699e696' }),
        2: buildMockReport5({ valid: false, writable: true, name: '', description: '' }),
        // slot 3 falls through to unallocated (flag5=0, flag6=0) -> enumeration stops here!
    }

    // Simulate Studio Display XDR (0x1116) exposing 0xFF20 on interface 8
    const dev = createMockRefModeDevice({
        productId: STUDIO_DISPLAY_XDR_2026_PRODUCT_ID,
        busNumber: 2,
        deviceAddress: 9,
        ifaceNumber: 8,
        initialActiveIndex: 0,
        initialQueryIndex: 50,
        slots
    })

    // Fast path reads only active preset (0) without enumerating all slots
    const fast = await readDeviceReferenceModes(dev, { serial: 'SDXDR-SERIAL-1', enumerateAll: false })
    assert.equal(fast.supported, true)
    assert.equal(fast.activeIndex, 0)
    assert.equal(fast.catalogComplete, false)
    assert.equal(fast.presets.length, 1)
    assert.equal(fast.capabilities.peakNits, 1600)
    assert.equal(dev.getState().queryIndex, 50)

    // Full catalog scan reads slots 0..3, stops at unallocated slot 3, skips empty custom slot 2, restores R4=50
    const full = await readDeviceReferenceModes(dev, { serial: 'SDXDR-SERIAL-1', enumerateAll: true, yieldBetweenSlots: true })
    assert.equal(full.catalogComplete, true)
    assert.equal(full.presets.length, 2)
    assert.equal(full.presets[1].name, 'Photography (P3-D65)')
    assert.equal(dev.getState().queryIndex, 50)
    assert.equal(getCachedRefModeCatalog('SDXDR-SERIAL-1').length, 2)

    // Subsequent fast path uses cached catalog
    const fastCached = await readDeviceReferenceModes(dev, { serial: 'SDXDR-SERIAL-1', enumerateAll: false })
    assert.equal(fastCached.catalogComplete, true)
    assert.equal(fastCached.presets.length, 2)

    // Switch active preset to 1 via SET_REPORT(0x03)
    const sw = await setDeviceReferenceMode(dev, 1)
    assert.deepEqual(sw, { previousIndex: 0, targetIndex: 1 })
    assert.equal(dev.getState().activeIndex, 1)
    assert.equal(dev.getState().openCount, dev.getState().closeCount)
})

test('resolveReferenceModePreset matches UUID (case-insensitive), index, and name', () => {
    const presets = [
        { index: 0, uuid: '58627742-a50b-43f0-bfba-b725628fcbc7', name: 'Pro Display XDR (P3-1600 nits)' },
        { index: 9, uuid: 'a8ef2abc-4adf-4433-8b8e-3bced699e696', name: 'Photography (P3-D65)' }
    ]
    assert.equal(resolveReferenceModePreset(presets, 'A8EF2ABC-4ADF-4433-8B8E-3BCED699E696')?.index, 9)
    assert.equal(resolveReferenceModePreset(presets, 9)?.name, 'Photography (P3-D65)')
    assert.equal(resolveReferenceModePreset(presets, '0')?.index, 0)
    assert.equal(resolveReferenceModePreset(presets, { uuid: '58627742-a50b-43f0-bfba-b725628fcbc7' })?.index, 0)
    assert.equal(resolveReferenceModePreset(presets, 'missing'), null)
})

test('Light Sensor pauses automatic brightness in locked SDR Reference Modes', () => {
    const lockedMonitor = {
        key: 'mon1',
        type: 'studio-display',
        hdr: 'supported',
        referenceModes: {
            supported: true,
            activeIndex: 9,
            activePreset: { index: 9, name: 'Photography (P3-D65)', brightnessLocked: true, defaultNits: 160 }
        }
    }
    // Paused by default in SDR locked mode
    assert.equal(getLightSensorBrightnessForMonitor(120, lockedMonitor, { minLux: 5, maxLux: 250 }, {}), null)
    // Allowed if user explicitly disabled pauseLightSensorInLockedReferenceMode
    assert.equal(typeof getLightSensorBrightnessForMonitor(120, lockedMonitor, { minLux: 5, maxLux: 250 }, { pauseLightSensorInLockedReferenceMode: false }), 'number')
    // Allowed when Windows HDR is active (DWM SDR content brightness is independent)
    assert.equal(typeof getLightSensorBrightnessForMonitor(120, { ...lockedMonitor, hdr: 'active' }, { minLux: 5, maxLux: 250 }, {}), 'number')
    // Allowed when Reference Mode is unlocked
    const unlockedMonitor = {
        ...lockedMonitor,
        referenceModes: { supported: true, activeIndex: 0, activePreset: { index: 0, brightnessLocked: false } }
    }
    assert.equal(typeof getLightSensorBrightnessForMonitor(120, unlockedMonitor, { minLux: 5, maxLux: 250 }, {}), 'number')
})

test('Studio Display XDR (0x1116) is registered in APPLE_DISPLAY_PROFILES with dynamic interface discovery', () => {
    const sdxdr = getAppleDisplayProfile(STUDIO_DISPLAY_XDR_2026_PRODUCT_ID)
    assert.ok(sdxdr)
    assert.equal(sdxdr.modelName, 'Apple Studio Display XDR')
    assert.equal(sdxdr.brightnessInterface, null)
    assert.equal(isSupportedFallbackAppleDisplay({ idVendor: APPLE_VENDOR_ID, idProduct: STUDIO_DISPLAY_XDR_2026_PRODUCT_ID }), true)
})

test('en.json is valid JSON and includes all Apple Reference Mode localization keys', () => {
    const en = JSON.parse(fs.readFileSync(path.join(root, 'src/localization/en.json'), 'utf8'))
    assert.equal(en.SETTINGS_SIDEBAR_FEATURES, 'Display Features')
    for (const key of [
        'SETTINGS_REF_MODE_TITLE',
        'SETTINGS_REF_MODE_FLYOUT_DESC',
        'SETTINGS_REF_MODE_PAUSE_ALS_TITLE',
        'SETTINGS_REF_MODE_RECONNECT_NOTE',
        'SETTINGS_REF_MODE_REFRESH',
        'SETTINGS_REF_MODE_ACTIVE',
        'SETTINGS_REF_MODE_ACTIVATE',
        'SETTINGS_REF_MODE_LOCKED',
        'SETTINGS_REF_MODE_ADJUSTABLE',
        'PANEL_REF_MODE_LOCKED_HINT',
        'PANEL_REF_MODE_RAMPING_XDR',
        'PANEL_REF_MODE_SWITCHING',
        'SETTINGS_HOTKEY_TARGET_REF_MODE'
    ]) {
        assert.ok(typeof en[key] === 'string' && en[key].length > 0, `Missing en.json key: ${key}`)
    }
})
