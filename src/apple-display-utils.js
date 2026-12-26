const APPLE_VENDOR_ID = 0x05ac
const STUDIO_DISPLAY_2022_PRODUCT_ID = 0x1114
const STUDIO_DISPLAY_XDR_2026_PRODUCT_ID = 0x1116
const STUDIO_DISPLAY_2026_PRODUCT_ID = 0x1118
const PRO_DISPLAY_XDR_PRODUCT_ID = 0x9243

const USB_CLASS_HID = 0x03
const USB_DESCRIPTOR_TYPE_HID = 0x21
const USB_DESCRIPTOR_TYPE_REPORT = 0x22
const USB_REQUEST_GET_DESCRIPTOR = 0x06

const HID_REQUEST_TYPE_CLASS_INTERFACE = 0x20 | 0x01
const HID_GET_REPORT = 0x01
const HID_SET_REPORT = 0x09
const HID_REPORT_TYPE_INPUT = 0x0100
const HID_REPORT_TYPE_FEATURE = 0x0300

const HID_USAGE_PAGE_SENSORS = 0x0020
const HID_USAGE_SENSOR_AMBIENT_LIGHT = 0x0041
const HID_USAGE_SENSOR_ORIENTATION = 0x008a
const HID_USAGE_SENSOR_DATA_TILT_X = 0x047f
const HID_USAGE_SENSOR_DATA_TILT_Y = 0x0480
const HID_USAGE_SENSOR_DATA_TILT_Z = 0x0481
const HID_USAGE_SENSOR_DATA_ILLUMINANCE = 0x04d1
const HID_USAGE_SENSOR_DATA_COLOR_TEMP = 0x04d2
const HID_USAGE_SENSOR_DATA_CHROMA_X = 0x04d4
const HID_USAGE_SENSOR_DATA_CHROMA_Y = 0x04d5
const HID_USAGE_PAGE_APPLE_SENSOR_VENDOR = 0xff15

const HID_USAGE_PAGE_VESA_VIRTUAL_CONTROLS = 0x0082
const HID_USAGE_BRIGHTNESS = 0x0010
const HID_USAGE_PAGE_PHYSICAL_INTERFACE = 0x000f
const HID_USAGE_DURATION = 0x0050
const APPLE_SDR_PERCEPTUAL_GAMMA = 2.2

const HID_USAGE_PAGE_APPLE_REFERENCE_MODES = 0xff20
const HID_USAGE_APPLE_REF_COLLECTION = 0x0001
const HID_USAGE_APPLE_REF_DEFAULT_INDEX = 0x0002
const HID_USAGE_APPLE_REF_ACTIVE_INDEX = 0x0003
const HID_USAGE_APPLE_REF_QUERY_INDEX = 0x0004
const HID_USAGE_APPLE_REF_WRITABLE = 0x0005
const HID_USAGE_APPLE_REF_VALID = 0x0006
const HID_USAGE_APPLE_REF_NAME = 0x0008
const HID_USAGE_APPLE_REF_DESCRIPTION = 0x0009
const HID_USAGE_APPLE_REF_LUMINANCE_LEN = 0x000a
const HID_USAGE_APPLE_REF_LUMINANCE_BLOB = 0x000b
const HID_USAGE_APPLE_REF_COLORIMETRY_LEN = 0x000c
const HID_USAGE_APPLE_REF_COLORIMETRY_BLOB = 0x000d
const HID_USAGE_APPLE_REF_UUID = 0x000e
const HID_USAGE_APPLE_CAPABILITIES_NITS = 0x0003

const REFERENCE_MODE_MAX_SLOTS = 50
const REFERENCE_MODE_SWITCH_SETTLE_MS = 8500

const APPLE_ALS_MODEL_NAMES = Object.freeze({
    [STUDIO_DISPLAY_2022_PRODUCT_ID]: "Apple Studio Display",
    [STUDIO_DISPLAY_XDR_2026_PRODUCT_ID]: "Apple Studio Display XDR",
    [STUDIO_DISPLAY_2026_PRODUCT_ID]: "Apple Studio Display",
    [PRO_DISPLAY_XDR_PRODUCT_ID]: "Apple Pro Display XDR"
})

const BRIGHTNESS_REPORT_ID = 0x01
const BRIGHTNESS_REPORT_LENGTH = 7
const DEFAULT_HID_REPORT_DESCRIPTOR_LENGTH = 1024

const APPLE_DISPLAY_PROFILES = Object.freeze({
    [STUDIO_DISPLAY_XDR_2026_PRODUCT_ID]: Object.freeze({
        productId: STUDIO_DISPLAY_XDR_2026_PRODUCT_ID,
        modelName: "Apple Studio Display XDR",
        defaultPnpId: "APPAE3B",
        minBrightness: 400,
        maxBrightness: 60000,
        brightnessInterface: null,
        reportId: BRIGHTNESS_REPORT_ID,
        reportLength: BRIGHTNESS_REPORT_LENGTH
    }),
    [STUDIO_DISPLAY_2026_PRODUCT_ID]: Object.freeze({
        productId: STUDIO_DISPLAY_2026_PRODUCT_ID,
        modelName: "Apple Studio Display",
        defaultPnpId: "APPAE3A",
        minBrightness: 400,
        maxBrightness: 60000,
        brightnessInterface: 0x07,
        reportId: BRIGHTNESS_REPORT_ID,
        reportLength: BRIGHTNESS_REPORT_LENGTH
    }),
    [PRO_DISPLAY_XDR_PRODUCT_ID]: Object.freeze({
        productId: PRO_DISPLAY_XDR_PRODUCT_ID,
        modelName: "Apple Pro Display XDR",
        defaultPnpId: "APPAE2D",
        minBrightness: 400,
        maxBrightness: 50000,
        brightnessInterface: null,
        reportId: BRIGHTNESS_REPORT_ID,
        reportLength: BRIGHTNESS_REPORT_LENGTH
    })
})

const DEVICE_TIMEOUT_COOLDOWN_MS = 15000
const CONSECUTIVE_HID_TIMEOUT_ABORT = 2

const deviceMutexesByKey = new Map()
const deviceMutexesByObject = new WeakMap()
const alsInterfaceCacheByKey = new Map()
const alsInterfaceCacheByObject = new WeakMap()
const orientationInterfaceCacheByKey = new Map()
const orientationInterfaceCacheByObject = new WeakMap()
const brightnessInterfaceCacheByKey = new Map()
const brightnessInterfaceCacheByObject = new WeakMap()
const refModeInterfaceCacheByKey = new Map()
const refModeInterfaceCacheByObject = new WeakMap()
const refModeCatalogBySerial = new Map()
const deviceTimeoutCooldownByKey = new Map()
const deviceTimeoutCooldownByObject = new WeakMap()

function getDeviceCacheKey(dev) {
    const desc = dev?.deviceDescriptor
    if (typeof dev?.busNumber === "number" && typeof dev?.deviceAddress === "number" && desc) {
        return `${dev.busNumber}:${dev.deviceAddress}:${desc.idVendor}:${desc.idProduct}`
    }
    return null
}

function pruneStaleDeviceCaches(activeDevices = []) {
    const activeKeys = new Set()
    for (const dev of activeDevices) {
        const key = getDeviceCacheKey(dev)
        if (key) activeKeys.add(key)
    }
    for (const key of deviceMutexesByKey.keys()) {
        if (!activeKeys.has(key)) {
            deviceMutexesByKey.delete(key)
        }
    }
    for (const key of alsInterfaceCacheByKey.keys()) {
        if (!activeKeys.has(key)) {
            alsInterfaceCacheByKey.delete(key)
        }
    }
    for (const key of orientationInterfaceCacheByKey.keys()) {
        if (!activeKeys.has(key)) {
            orientationInterfaceCacheByKey.delete(key)
        }
    }
    for (const key of brightnessInterfaceCacheByKey.keys()) {
        if (!activeKeys.has(key)) {
            brightnessInterfaceCacheByKey.delete(key)
        }
    }
    for (const key of refModeInterfaceCacheByKey.keys()) {
        if (!activeKeys.has(key)) {
            refModeInterfaceCacheByKey.delete(key)
        }
    }
    for (const key of deviceTimeoutCooldownByKey.keys()) {
        if (!activeKeys.has(key)) {
            deviceTimeoutCooldownByKey.delete(key)
        }
    }
}

function createAsyncMutex() {
    let tail = Promise.resolve()
    return function runExclusive(task) {
        const next = tail.then(task, task)
        tail = next.catch(() => {})
        return next
    }
}

function getDeviceMutex(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) {
        let mutex = deviceMutexesByKey.get(key)
        if (!mutex) {
            mutex = createAsyncMutex()
            deviceMutexesByKey.set(key, mutex)
        }
        return mutex
    }

    let mutex = deviceMutexesByObject.get(dev)
    if (!mutex) {
        mutex = createAsyncMutex()
        deviceMutexesByObject.set(dev, mutex)
    }
    return mutex
}

function isWinUsbDriverMissingError(err) {
    if (!err) return false
    if (err.errno === -12 || err.errno === -3) return true
    const message = String(err.message || err)
    return /LIBUSB_ERROR_NOT_SUPPORTED|LIBUSB_ERROR_ACCESS/i.test(message)
}

function isLibusbTimeoutError(err) {
    if (!err) return false
    if (err.errno === 2) return true
    const message = String(err.message || err)
    return /LIBUSB_TRANSFER_TIMED_OUT|LIBUSB_ERROR_TIMEOUT/i.test(message)
}

function isDeviceInTimeoutCooldown(dev, now = Date.now()) {
    const key = getDeviceCacheKey(dev)
    const expiresAt = key ? deviceTimeoutCooldownByKey.get(key) : deviceTimeoutCooldownByObject.get(dev)
    if (typeof expiresAt !== "number") return false
    if (now >= expiresAt) {
        clearDeviceTimeoutCooldown(dev)
        return false
    }
    return true
}

function markDeviceTimeoutCooldown(dev, cooldownMs = DEVICE_TIMEOUT_COOLDOWN_MS, now = Date.now()) {
    const expiresAt = now + cooldownMs
    const key = getDeviceCacheKey(dev)
    if (key) deviceTimeoutCooldownByKey.set(key, expiresAt)
    else deviceTimeoutCooldownByObject.set(dev, expiresAt)
}

function clearDeviceTimeoutCooldown(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) deviceTimeoutCooldownByKey.delete(key)
    else deviceTimeoutCooldownByObject.delete(dev)
}

function getCachedAlsSpecs(dev) {
    const key = getDeviceCacheKey(dev)
    return key ? alsInterfaceCacheByKey.get(key) : alsInterfaceCacheByObject.get(dev)
}

function setCachedAlsSpecs(dev, specs) {
    const key = getDeviceCacheKey(dev)
    if (key) alsInterfaceCacheByKey.set(key, specs)
    else alsInterfaceCacheByObject.set(dev, specs)
}

function clearCachedAlsSpecs(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) alsInterfaceCacheByKey.delete(key)
    else alsInterfaceCacheByObject.delete(dev)
}

function getCachedOrientationSpec(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) {
        return orientationInterfaceCacheByKey.has(key) ? orientationInterfaceCacheByKey.get(key) : undefined
    }
    return orientationInterfaceCacheByObject.has(dev) ? orientationInterfaceCacheByObject.get(dev) : undefined
}

function setCachedOrientationSpec(dev, spec) {
    const key = getDeviceCacheKey(dev)
    if (key) orientationInterfaceCacheByKey.set(key, spec)
    else orientationInterfaceCacheByObject.set(dev, spec)
}

function clearCachedOrientationSpec(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) orientationInterfaceCacheByKey.delete(key)
    else orientationInterfaceCacheByObject.delete(dev)
}

function getCachedBrightnessSpec(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) {
        return brightnessInterfaceCacheByKey.has(key) ? brightnessInterfaceCacheByKey.get(key) : undefined
    }
    return brightnessInterfaceCacheByObject.has(dev) ? brightnessInterfaceCacheByObject.get(dev) : undefined
}

function setCachedBrightnessSpec(dev, entry) {
    const key = getDeviceCacheKey(dev)
    if (key) brightnessInterfaceCacheByKey.set(key, entry)
    else brightnessInterfaceCacheByObject.set(dev, entry)
}

function clearCachedBrightnessSpec(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) brightnessInterfaceCacheByKey.delete(key)
    else brightnessInterfaceCacheByObject.delete(dev)
}

function getCachedRefModeSpec(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) {
        return refModeInterfaceCacheByKey.has(key) ? refModeInterfaceCacheByKey.get(key) : undefined
    }
    return refModeInterfaceCacheByObject.has(dev) ? refModeInterfaceCacheByObject.get(dev) : undefined
}

function setCachedRefModeSpec(dev, spec) {
    const key = getDeviceCacheKey(dev)
    if (key) refModeInterfaceCacheByKey.set(key, spec)
    else refModeInterfaceCacheByObject.set(dev, spec)
}

function clearCachedRefModeSpec(dev) {
    const key = getDeviceCacheKey(dev)
    if (key) refModeInterfaceCacheByKey.delete(key)
    else refModeInterfaceCacheByObject.delete(dev)
}

function getCachedRefModeCatalog(serial) {
    if (!serial) return null
    return refModeCatalogBySerial.get(serial) || null
}

function setCachedRefModeCatalog(serial, presets) {
    if (!serial || !Array.isArray(presets)) return
    refModeCatalogBySerial.set(serial, presets)
}

function clearCachedRefModeCatalog(serial = null) {
    if (serial) refModeCatalogBySerial.delete(serial)
    else refModeCatalogBySerial.clear()
}

function getAppleDisplayProfile(productId) {
    return Object.prototype.hasOwnProperty.call(APPLE_DISPLAY_PROFILES, productId)
        ? APPLE_DISPLAY_PROFILES[productId]
        : null
}

function isSupportedFallbackAppleDisplay(deviceDescriptor) {
    return Boolean(
        deviceDescriptor &&
        deviceDescriptor.idVendor === APPLE_VENDOR_ID &&
        getAppleDisplayProfile(deviceDescriptor.idProduct)
    )
}

function percentToRawBrightness(percent, profile, options = {}) {
    const numeric = Number(percent)
    if (!Number.isFinite(numeric)) {
        throw new RangeError(`Expected finite brightness percent, received ${percent}`)
    }
    const clamped = Math.max(0, Math.min(100, numeric))
    const { minBrightness, maxBrightness } = profile
    const fraction = clamped / 100
    const curved = options?.perceptual
        ? Math.pow(fraction, options.gamma || APPLE_SDR_PERCEPTUAL_GAMMA)
        : fraction
    return Math.round(minBrightness + ((maxBrightness - minBrightness) * curved))
}

function rawBrightnessToPercent(raw, profile, options = {}) {
    const numeric = Number(raw)
    if (!Number.isFinite(numeric)) return 0
    const { minBrightness, maxBrightness } = profile
    if (maxBrightness === minBrightness) return 0
    const linear = Math.max(0, Math.min(1, (numeric - minBrightness) / (maxBrightness - minBrightness)))
    const curved = options?.perceptual
        ? Math.pow(linear, 1 / (options.gamma || APPLE_SDR_PERCEPTUAL_GAMMA))
        : linear
    return Math.max(0, Math.min(100, curved * 100))
}

function isValidBrightnessRange(spec) {
    return Boolean(
        spec &&
        typeof spec.minBrightness === "number" &&
        typeof spec.maxBrightness === "number" &&
        Number.isFinite(spec.minBrightness) &&
        Number.isFinite(spec.maxBrightness) &&
        spec.minBrightness >= 0 &&
        spec.maxBrightness > spec.minBrightness
    )
}

function resolveEffectiveBrightnessProfile(profile, spec) {
    const defaultReportId = profile.reportId ?? BRIGHTNESS_REPORT_ID
    const defaultByteOffset = profile.byteOffset ?? (defaultReportId > 0 ? 1 : 0)
    const defaultReportSize = profile.reportSize ?? 32

    if (!spec || typeof spec !== "object") {
        return {
            ...profile,
            reportId: defaultReportId,
            reportLength: profile.reportLength || BRIGHTNESS_REPORT_LENGTH,
            byteOffset: defaultByteOffset,
            reportSize: defaultReportSize,
            unitExponent: null,
            minNits: null,
            maxNits: null,
            dynamicRangeApplied: false
        }
    }

    const reportSize = spec.reportSize
    const supportedWidth = reportSize === 8 || reportSize === 16 || reportSize === 32
    const hasValidFormat = Boolean(
        supportedWidth &&
        typeof spec.reportId === "number" && Number.isInteger(spec.reportId) && spec.reportId >= 0 && spec.reportId <= 0xff &&
        typeof spec.byteOffset === "number" && Number.isInteger(spec.byteOffset) && spec.byteOffset >= 0 &&
        typeof spec.reportLength === "number" && Number.isInteger(spec.reportLength) && spec.reportLength >= spec.byteOffset + (reportSize / 8)
    )

    const effectiveReportSize = hasValidFormat ? reportSize : defaultReportSize
    const maxRepresentable = effectiveReportSize === 32 ? 0xffffffff : (Math.pow(2, effectiveReportSize) - 1)
    const hasValidRange = isValidBrightnessRange(spec)
    const rangeConsistentWithWidth = !hasValidRange || spec.maxBrightness <= maxRepresentable
    const rangeFitsWidth = hasValidRange && spec.maxBrightness <= maxRepresentable
    const useDynamicFormat = hasValidFormat && rangeConsistentWithWidth && (rangeFitsWidth || profile.maxBrightness <= maxRepresentable)
    const finalReportSize = useDynamicFormat ? reportSize : defaultReportSize
    const durationField = (
        useDynamicFormat &&
        spec.durationField &&
        Number.isInteger(spec.durationField.byteOffset) &&
        spec.durationField.reportSize === 16 &&
        spec.durationField.byteOffset + 2 <= spec.reportLength
    ) ? { ...spec.durationField } : null

    return {
        ...profile,
        minBrightness: rangeFitsWidth ? spec.minBrightness : profile.minBrightness,
        maxBrightness: rangeFitsWidth ? spec.maxBrightness : profile.maxBrightness,
        reportId: useDynamicFormat ? spec.reportId : defaultReportId,
        reportLength: useDynamicFormat ? spec.reportLength : (profile.reportLength || BRIGHTNESS_REPORT_LENGTH),
        byteOffset: useDynamicFormat ? spec.byteOffset : defaultByteOffset,
        reportSize: finalReportSize,
        unitExponent: typeof spec.unitExponent === "number" && Number.isFinite(spec.unitExponent) ? spec.unitExponent : null,
        minNits: (rangeFitsWidth && typeof spec.minNits === "number" && Number.isFinite(spec.minNits)) ? spec.minNits : null,
        maxNits: (rangeFitsWidth && typeof spec.maxNits === "number" && Number.isFinite(spec.maxNits)) ? spec.maxNits : null,
        durationField,
        dynamicRangeApplied: Boolean(rangeFitsWidth)
    }
}

function buildBrightnessReport(percent, profile, currentReport = null, options = {}) {
    const reportLength = profile.reportLength || BRIGHTNESS_REPORT_LENGTH
    const reportId = profile.reportId ?? BRIGHTNESS_REPORT_ID
    const reportSize = profile.reportSize ?? 32
    const byteWidth = reportSize / 8
    const byteOffset = profile.byteOffset ?? (reportId > 0 ? 1 : 0)

    if (!Number.isInteger(byteOffset) || byteOffset < 0 || (reportSize !== 8 && reportSize !== 16 && reportSize !== 32) || byteOffset + byteWidth > reportLength) {
        throw new RangeError(`Invalid Apple display brightness report layout (offset=${byteOffset}, size=${reportSize}, length=${reportLength})`)
    }

    const bytes = Buffer.alloc(reportLength)

    // Preserve all firmware-owned bytes outside the brightness field (for example,
    // trailing Duration bytes 5-6 on Apple 7-byte feature reports).
    if (Buffer.isBuffer(currentReport) && currentReport.length > 0) {
        const copyEnd = Math.min(reportLength, currentReport.length)
        currentReport.copy(bytes, 0, 0, copyEnd)
    }

    if (reportId > 0) {
        bytes[0] = reportId
    }

    const rawValue = percentToRawBrightness(percent, profile, options)
    if (reportSize === 8) {
        bytes.writeUInt8(rawValue, byteOffset)
    } else if (reportSize === 16) {
        bytes.writeUInt16LE(rawValue, byteOffset)
    } else {
        bytes.writeUInt32LE(rawValue, byteOffset)
    }

    // Optional hardware TCON transition duration (Usage Page 0x000F / Usage 0x0050, uint16LE ms)
    if (
        Number.isFinite(options?.durationMs) &&
        options.durationMs >= 0 &&
        profile.durationField &&
        Number.isInteger(profile.durationField.byteOffset) &&
        profile.durationField.reportSize === 16 &&
        profile.durationField.byteOffset + 2 <= reportLength
    ) {
        const minDur = Number.isFinite(profile.durationField.minDurationMs) ? profile.durationField.minDurationMs : 0
        const maxDur = Number.isFinite(profile.durationField.maxDurationMs) ? profile.durationField.maxDurationMs : 20000
        const clampedMs = Math.round(Math.max(minDur, Math.min(maxDur, options.durationMs)))
        bytes.writeUInt16LE(clampedMs, profile.durationField.byteOffset)
    }

    return bytes
}

function parseBrightnessReport(response, profile, options = {}) {
    const reportId = profile.reportId ?? BRIGHTNESS_REPORT_ID
    const reportSize = profile.reportSize ?? 32
    const byteOffset = profile.byteOffset ?? (reportId > 0 ? 1 : 0)
    const bitOffset = byteOffset * 8
    const minLength = Math.ceil((bitOffset + reportSize) / 8)
    if (!Buffer.isBuffer(response) || response.length < minLength) {
        throw new Error(`Invalid Apple display brightness report (length ${response?.length ?? 0})`)
    }
    return rawBrightnessToPercent(readUnsignedBitsLE(response, bitOffset, reportSize), profile, options)
}

function findHidReportDescriptorLength(extra) {
    if (!Buffer.isBuffer(extra) || extra.length < 2) {
        return null
    }

    let offset = 0
    while (offset + 2 <= extra.length) {
        const bLength = extra[offset]
        const bDescriptorType = extra[offset + 1]
        if (bLength < 2 || offset + bLength > extra.length) break

        if (bDescriptorType === USB_DESCRIPTOR_TYPE_HID && bLength >= 9) {
            const numDescriptors = extra[offset + 5]
            for (let i = 0; i < numDescriptors; i++) {
                const entryOffset = offset + 6 + (i * 3)
                if (entryOffset + 3 > offset + bLength) break
                if (extra[entryOffset] === USB_DESCRIPTOR_TYPE_REPORT) {
                    const reportLength = extra.readUInt16LE(entryOffset + 1)
                    if (reportLength > 0) return reportLength
                }
            }
        }
        offset += bLength
    }

    return null
}

function hasHidClassReportDescriptor(extra) {
    return findHidReportDescriptorLength(extra) !== null
}

function getHidReportDescriptorLength(extra) {
    return findHidReportDescriptorLength(extra) ?? DEFAULT_HID_REPORT_DESCRIPTOR_LENGTH
}

function computeBrightnessNits(rawValue, unitExponent) {
    if (!Number.isFinite(rawValue) || !Number.isFinite(unitExponent)) return null
    const decimals = Math.max(0, Math.min(6, -unitExponent))
    return roundTo(rawValue * Math.pow(10, unitExponent), decimals)
}

function scanBrightnessHidDescriptor(
    descriptor,
    targetUsagePage = HID_USAGE_PAGE_VESA_VIRTUAL_CONTROLS,
    targetUsage = HID_USAGE_BRIGHTNESS
) {
    if (!Buffer.isBuffer(descriptor) || descriptor.length === 0) {
        return { hasUsage: false, spec: null }
    }

    let offset = 0
    let usagePage = 0
    let logicalMin = 0
    let hasLogicalMin = false
    let logicalMax = 0
    let hasLogicalMax = false
    let unit = 0
    let hasUnit = false
    let unitExponent = 0
    let hasUnitExponent = false
    let reportSize = 0
    let reportId = 0
    let reportCount = 0
    const globalStack = []

    let localUsages = []
    let usageMin = null
    let usageMax = null
    let usageMinPage = null
    let usageMaxPage = null

    let hasUsage = false
    let matchedSpec = null
    const featureBitOffsets = new Map()
    const durationFieldsByReport = new Map()

    const clearLocals = () => {
        localUsages = []
        usageMin = null
        usageMax = null
        usageMinPage = null
        usageMaxPage = null
    }

    const rangeMatchesTarget = () => {
        if (usageMin === null || usageMax === null) return false
        const page = usageMinPage ?? usageMaxPage ?? usagePage
        return page === targetUsagePage && usageMin <= targetUsage && targetUsage <= usageMax
    }

    const resolveFieldUsage = (index) => {
        if (localUsages.length > 0) {
            return localUsages[Math.min(index, localUsages.length - 1)]
        }
        if (usageMin !== null && usageMax !== null) {
            const page = usageMinPage ?? usageMaxPage ?? usagePage
            const usage = Math.min(usageMin + index, usageMax)
            return { page, usage }
        }
        return null
    }

    while (offset < descriptor.length) {
        const prefix = descriptor[offset]

        // HID 1.11 Long Item (0xFE)
        if (prefix === 0xfe) {
            if (offset + 3 > descriptor.length) break
            const dataSize = descriptor[offset + 1]
            if (offset + 3 + dataSize > descriptor.length) break
            offset += 3 + dataSize
            continue
        }

        const sizeCode = prefix & 0x03
        const dataSize = sizeCode === 3 ? 4 : sizeCode
        const type = (prefix >> 2) & 0x03
        const tag = (prefix >> 4) & 0x0f

        if (offset + 1 + dataSize > descriptor.length) break

        let value = 0
        if (dataSize === 1) {
            value = descriptor[offset + 1]
        } else if (dataSize === 2) {
            value = descriptor.readUInt16LE(offset + 1)
        } else if (dataSize === 4) {
            value = descriptor.readUInt32LE(offset + 1)
        }

        if (type === 1) {
            // Global items
            if (tag === 0x00) {
                usagePage = value
            } else if (tag === 0x01) {
                logicalMin = decodeHidSignedItemValue(value, dataSize)
                hasLogicalMin = true
            } else if (tag === 0x02) {
                logicalMax = decodeHidSignedItemValue(value, dataSize)
                hasLogicalMax = true
            } else if (tag === 0x05) {
                unitExponent = decodeHidUnitExponent(value)
                hasUnitExponent = true
            } else if (tag === 0x06) {
                unit = value >>> 0
                hasUnit = true
            } else if (tag === 0x07) {
                reportSize = value
            } else if (tag === 0x08) {
                reportId = value
            } else if (tag === 0x09) {
                reportCount = value
            } else if (tag === 0x0a) {
                globalStack.push({
                    usagePage,
                    logicalMin,
                    hasLogicalMin,
                    logicalMax,
                    hasLogicalMax,
                    unit,
                    hasUnit,
                    unitExponent,
                    hasUnitExponent,
                    reportSize,
                    reportId,
                    reportCount
                })
            } else if (tag === 0x0b && globalStack.length > 0) {
                const popped = globalStack.pop()
                usagePage = popped.usagePage
                logicalMin = popped.logicalMin
                hasLogicalMin = popped.hasLogicalMin
                logicalMax = popped.logicalMax
                hasLogicalMax = popped.hasLogicalMax
                unit = popped.unit
                hasUnit = popped.hasUnit
                unitExponent = popped.unitExponent
                hasUnitExponent = popped.hasUnitExponent
                reportSize = popped.reportSize
                reportId = popped.reportId
                reportCount = popped.reportCount
            }
        } else if (type === 2) {
            // Local items
            if (tag === 0x00) {
                const itemPage = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                const itemUsage = dataSize === 4 ? (value & 0xffff) : value
                localUsages.push({ page: itemPage, usage: itemUsage })
                if (itemPage === targetUsagePage && itemUsage === targetUsage) {
                    hasUsage = true
                }
            } else if (tag === 0x01) {
                usageMinPage = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                usageMin = dataSize === 4 ? (value & 0xffff) : value
                if (rangeMatchesTarget()) hasUsage = true
            } else if (tag === 0x02) {
                usageMaxPage = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                usageMax = dataSize === 4 ? (value & 0xffff) : value
                if (rangeMatchesTarget()) hasUsage = true
            }
        } else if (type === 0) {
            // Main items consume and clear local state
            if (rangeMatchesTarget()) hasUsage = true

            if (tag === 0x0b) {
                // Feature item: track total report bit length across all fields on this report ID.
                const totalBits = reportSize * reportCount
                const startBit = featureBitOffsets.has(reportId)
                    ? featureBitOffsets.get(reportId)
                    : (reportId > 0 ? 8 : 0)

                const isData = (value & 0x01) === 0
                if (isData && reportSize > 0 && reportCount > 0) {
                    for (let i = 0; i < reportCount; i++) {
                        const fieldUsage = resolveFieldUsage(i)
                        if (!fieldUsage) continue
                        const bitOffset = startBit + (i * reportSize)
                        const byteOffset = (bitOffset & 7) === 0 ? (bitOffset >> 3) : null

                        if (!matchedSpec && fieldUsage.page === targetUsagePage && fieldUsage.usage === targetUsage) {
                            const minBrightness = hasLogicalMin ? logicalMin : null
                            const maxBrightness = hasLogicalMax ? logicalMax : null
                            const validBounds = minBrightness !== null && maxBrightness !== null && minBrightness >= 0 && maxBrightness > minBrightness
                            const exp = hasUnitExponent ? unitExponent : null

                            matchedSpec = {
                                reportId,
                                reportLength: 0,
                                bitOffset,
                                byteOffset,
                                reportSize,
                                minBrightness,
                                maxBrightness,
                                unit: hasUnit ? unit : null,
                                unitExponent: exp,
                                minNits: (validBounds && exp !== null) ? computeBrightnessNits(minBrightness, exp) : null,
                                maxNits: (validBounds && exp !== null) ? computeBrightnessNits(maxBrightness, exp) : null
                            }
                        } else if (
                            !durationFieldsByReport.has(reportId) &&
                            fieldUsage.page === HID_USAGE_PAGE_PHYSICAL_INTERFACE &&
                            fieldUsage.usage === HID_USAGE_DURATION &&
                            byteOffset !== null &&
                            reportSize === 16
                        ) {
                            const exp = hasUnitExponent ? unitExponent : -3
                            const msScale = Math.pow(10, exp + 3)
                            durationFieldsByReport.set(reportId, {
                                bitOffset,
                                byteOffset,
                                reportSize,
                                minDurationMs: hasLogicalMin ? Math.max(0, Math.min(0xffff, Math.round(logicalMin * msScale))) : 0,
                                maxDurationMs: hasLogicalMax ? Math.max(0, Math.min(0xffff, Math.round(logicalMax * msScale))) : 20000
                            })
                        }
                    }
                }

                featureBitOffsets.set(reportId, startBit + totalBits)
            }

            clearLocals()
        }

        offset += 1 + dataSize
    }

    if (matchedSpec) {
        const totalBits = featureBitOffsets.get(matchedSpec.reportId) || (matchedSpec.bitOffset + matchedSpec.reportSize)
        matchedSpec.reportLength = Math.ceil(totalBits / 8)
        const durField = durationFieldsByReport.get(matchedSpec.reportId)
        if (durField) {
            matchedSpec.durationField = durField
        }
    }

    return { hasUsage, spec: matchedSpec }
}

function parseBrightnessHidDescriptor(
    descriptor,
    targetUsagePage = HID_USAGE_PAGE_VESA_VIRTUAL_CONTROLS,
    targetUsage = HID_USAGE_BRIGHTNESS
) {
    return scanBrightnessHidDescriptor(descriptor, targetUsagePage, targetUsage).spec
}

function hidDescriptorHasBrightnessUsage(
    descriptor,
    targetUsagePage = HID_USAGE_PAGE_VESA_VIRTUAL_CONTROLS,
    targetUsage = HID_USAGE_BRIGHTNESS
) {
    return scanBrightnessHidDescriptor(descriptor, targetUsagePage, targetUsage).hasUsage
}

function controlTransferAsync(dev, bmRequestType, bRequest, wValue, wIndex, dataOrLength) {
    return new Promise((resolve, reject) => {
        dev.controlTransfer(bmRequestType, bRequest, wValue, wIndex, dataOrLength, (err, data) => {
            if (err) reject(err)
            else resolve(data)
        })
    })
}

function getStringDescriptorAsync(dev, index) {
    return new Promise((resolve, reject) => {
        dev.getStringDescriptor(index, (err, data) => {
            if (err) reject(err)
            else resolve(data)
        })
    })
}

function releaseInterfaceAsync(iface) {
    return new Promise((resolve, reject) => {
        iface.release((err) => {
            if (err) reject(err)
            else resolve()
        })
    })
}

async function probeBrightnessSpecOnClaimedInterface(dev, iface, interfaceNumber, log = console.log) {
    if (isDeviceInTimeoutCooldown(dev)) {
        return { brightnessSpec: null, timedOut: true }
    }
    try {
        const reportDescLength = getHidReportDescriptorLength(iface?.descriptor?.extra)
        const reportDesc = await controlTransferAsync(
            dev,
            0x81,
            USB_REQUEST_GET_DESCRIPTOR,
            (USB_DESCRIPTOR_TYPE_REPORT << 8),
            interfaceNumber,
            reportDescLength
        )
        return { brightnessSpec: parseBrightnessHidDescriptor(reportDesc), timedOut: false }
    } catch (e) {
        log(`Apple display brightness HID descriptor probe failed on interface ${interfaceNumber}`, e)
        if (isLibusbTimeoutError(e)) {
            markDeviceTimeoutCooldown(dev)
            return { brightnessSpec: null, timedOut: true }
        }
        return { brightnessSpec: null, timedOut: false }
    }
}

async function discoverAndClaimBrightnessInterface(dev, productId, log = console.log) {
    if (isDeviceInTimeoutCooldown(dev)) {
        throw new Error(
            `Apple display PID 0x${productId.toString(16)} USB HID endpoint is temporarily unresponsive (cooling down after repeated timeouts). If this persists, power-cycle the display (unplug AC power).`
        )
    }

    const interfaces = Array.isArray(dev.interfaces) ? dev.interfaces : []
    const hidInterfaces = interfaces.filter(iface => iface?.descriptor?.bInterfaceClass === USB_CLASS_HID)
    let consecutiveTimeouts = 0

    for (const candidate of hidInterfaces) {
        const ifaceNumber = typeof candidate.interfaceNumber === "number"
            ? candidate.interfaceNumber
            : candidate.descriptor?.bInterfaceNumber
        if (typeof ifaceNumber !== "number") continue

        let claimed = false
        let matched = false
        try {
            candidate.claim()
            claimed = true

            const reportDescLength = getHidReportDescriptorLength(candidate.descriptor?.extra)
            const reportDesc = await controlTransferAsync(
                dev,
                0x81,
                USB_REQUEST_GET_DESCRIPTOR,
                (USB_DESCRIPTOR_TYPE_REPORT << 8),
                ifaceNumber,
                reportDescLength
            )
            consecutiveTimeouts = 0

            const scanned = scanBrightnessHidDescriptor(reportDesc)
            if (scanned.hasUsage) {
                matched = true
                clearDeviceTimeoutCooldown(dev)
                setCachedBrightnessSpec(dev, {
                    interfaceNumber: ifaceNumber,
                    brightnessSpec: scanned.spec
                })
                return { iface: candidate, interfaceNumber: ifaceNumber, brightnessSpec: scanned.spec }
            }
        } catch (e) {
            log(`Fallback Apple display HID probe failed on interface ${ifaceNumber}`, e)
            if (isLibusbTimeoutError(e)) {
                consecutiveTimeouts++
                if (consecutiveTimeouts >= CONSECUTIVE_HID_TIMEOUT_ABORT) {
                    markDeviceTimeoutCooldown(dev)
                    log(`Apple display PID 0x${productId.toString(16)} USB HID control pipe timed out repeatedly; aborting remaining interface probes. Power-cycling AC power usually recovers a wedged HID controller.`)
                    break
                }
            } else {
                consecutiveTimeouts = 0
            }
        } finally {
            if (claimed && !matched) {
                try {
                    await releaseInterfaceAsync(candidate)
                } catch (e) {
                    log(`Fallback Apple display interface ${ifaceNumber} release failed`, e)
                }
            }
        }
    }

    throw new Error(
        `Could not find HID brightness interface (Usage Page 0x0082, Usage 0x0010) for Apple display PID 0x${productId.toString(16)}`
    )
}

function createFallbackAppleDisplay(dev, profile, existingSerials = [], options = {}) {
    const log = options.log || console.log
    const runExclusive = options.mutex || getDeviceMutex(dev)
    let activeBrightnessSpec = null
    let effectiveProfile = resolveEffectiveBrightnessProfile(profile, null)

    const syncCachedBrightnessState = () => {
        const cached = getCachedBrightnessSpec(dev)
        if (cached !== undefined) {
            activeBrightnessSpec = cached.brightnessSpec || null
            effectiveProfile = resolveEffectiveBrightnessProfile(profile, activeBrightnessSpec)
        }
        return cached
    }

    syncCachedBrightnessState()

    async function withBrightnessInterface(callback) {
        return runExclusive(async () => {
            let opened = false
            let iface = null
            let claimed = false
            let usedCachedInterface = false

            try {
                dev.open()
                opened = true

                const cached = syncCachedBrightnessState()
                let interfaceNumber = null

                if (cached !== undefined) {
                    interfaceNumber = cached.interfaceNumber
                    usedCachedInterface = true
                    iface = dev.interface(interfaceNumber)
                    iface.claim()
                    claimed = true
                } else if (typeof profile.brightnessInterface === "number") {
                    interfaceNumber = profile.brightnessInterface
                    iface = dev.interface(interfaceNumber)
                    iface.claim()
                    claimed = true

                    if (!isDeviceInTimeoutCooldown(dev) && hasHidClassReportDescriptor(iface.descriptor?.extra)) {
                        const probed = await probeBrightnessSpecOnClaimedInterface(dev, iface, interfaceNumber, log)
                        if (!probed.timedOut) {
                            activeBrightnessSpec = probed.brightnessSpec
                            effectiveProfile = resolveEffectiveBrightnessProfile(profile, activeBrightnessSpec)
                            setCachedBrightnessSpec(dev, {
                                interfaceNumber,
                                brightnessSpec: activeBrightnessSpec
                            })
                        }
                    } else if (!isDeviceInTimeoutCooldown(dev)) {
                        setCachedBrightnessSpec(dev, {
                            interfaceNumber,
                            brightnessSpec: null
                        })
                    }
                } else {
                    const discovered = await discoverAndClaimBrightnessInterface(dev, profile.productId, log)
                    iface = discovered.iface
                    claimed = true
                    interfaceNumber = discovered.interfaceNumber
                    activeBrightnessSpec = discovered.brightnessSpec || null
                    effectiveProfile = resolveEffectiveBrightnessProfile(profile, activeBrightnessSpec)
                }

                return await callback(dev, interfaceNumber, effectiveProfile)
            } catch (e) {
                if (usedCachedInterface && !claimed) {
                    clearCachedBrightnessSpec(dev)
                }
                throw e
            } finally {
                if (iface && claimed) {
                    try {
                        await releaseInterfaceAsync(iface)
                    } catch (e) {
                        log("Fallback Apple display interface release failed", e)
                    }
                }
                if (opened) {
                    try {
                        dev.close()
                    } catch (e) {}
                }
            }
        })
    }

    return {
        withBrightnessInterface,
        getUsbDevice() {
            return dev
        },
        getProductId() {
            return profile.productId
        },
        getModelName() {
            return profile.modelName
        },
        getDefaultPnpId() {
            return profile.defaultPnpId
        },
        getBrightnessSpec() {
            syncCachedBrightnessState()
            return activeBrightnessSpec ? { ...activeBrightnessSpec } : null
        },
        getBrightnessRange() {
            syncCachedBrightnessState()
            return {
                minBrightness: effectiveProfile.minBrightness,
                maxBrightness: effectiveProfile.maxBrightness,
                reportId: effectiveProfile.reportId,
                reportLength: effectiveProfile.reportLength,
                byteOffset: effectiveProfile.byteOffset,
                reportSize: effectiveProfile.reportSize,
                unitExponent: effectiveProfile.unitExponent,
                minNits: effectiveProfile.minNits,
                maxNits: effectiveProfile.maxNits,
                source: effectiveProfile.dynamicRangeApplied ? "hid-descriptor" : "profile-default"
            }
        },
        async getReferenceModes(readOptions = {}) {
            return readDeviceReferenceModes(dev, { ...options, ...readOptions })
        },
        async setReferenceMode(targetIndex, writeOptions = {}) {
            return setDeviceReferenceMode(dev, targetIndex, { ...options, ...writeOptions })
        },
        async getOrientation(readOptions = {}) {
            return readDeviceOrientation(dev, { ...options, ...readOptions })
        },
        async getSerialNumber() {
            const rawSerial = await withBrightnessInterface(display => {
                return getStringDescriptorAsync(display, display.deviceDescriptor.iSerialNumber)
            })
            const serial = typeof rawSerial === "string" ? rawSerial.replace(/\0/g, "").trim() : rawSerial
            if (!serial) return undefined
            return existingSerials.indexOf(serial) >= 0 ? undefined : serial
        },
        async getBrightness(readOptions = {}) {
            const result = await withBrightnessInterface(async (display, interfaceNumber, activeProfile) => {
                const reportValue = HID_REPORT_TYPE_FEATURE | activeProfile.reportId
                const response = await controlTransferAsync(
                    display,
                    0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
                    HID_GET_REPORT,
                    reportValue,
                    interfaceNumber,
                    activeProfile.reportLength
                )
                return parseBrightnessReport(response, activeProfile, readOptions)
            })
            return result
        },
        async setBrightness(percent, writeOptions = {}) {
            // Validate percent eagerly before claiming the USB device.
            percentToRawBrightness(percent, effectiveProfile, writeOptions)
            await withBrightnessInterface(async (display, interfaceNumber, activeProfile) => {
                const reportValue = HID_REPORT_TYPE_FEATURE | activeProfile.reportId
                const currentReport = await controlTransferAsync(
                    display,
                    0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
                    HID_GET_REPORT,
                    reportValue,
                    interfaceNumber,
                    activeProfile.reportLength
                )
                const updatedReport = buildBrightnessReport(percent, activeProfile, currentReport, writeOptions)
                await controlTransferAsync(
                    display,
                    HID_REQUEST_TYPE_CLASS_INTERFACE,
                    HID_SET_REPORT,
                    reportValue,
                    interfaceNumber,
                    updatedReport
                )
            })
        }
    }
}

function isSupportedAlsAppleDisplay(deviceDescriptor) {
    return Boolean(
        deviceDescriptor &&
        deviceDescriptor.idVendor === APPLE_VENDOR_ID &&
        Object.prototype.hasOwnProperty.call(APPLE_ALS_MODEL_NAMES, deviceDescriptor.idProduct)
    )
}

function isSupportedOrientationAppleDisplay(deviceDescriptor) {
    return Boolean(
        deviceDescriptor &&
        deviceDescriptor.idVendor === APPLE_VENDOR_ID &&
        deviceDescriptor.idProduct === PRO_DISPLAY_XDR_PRODUCT_ID
    )
}

function decodeHidSignedItemValue(raw, dataSize) {
    if (dataSize === 1) return raw >= 0x80 ? raw - 0x100 : raw
    if (dataSize === 2) return raw >= 0x8000 ? raw - 0x10000 : raw
    if (dataSize === 4) return raw | 0
    return 0
}

function signExtendBits(unsignedVal, bitSize) {
    if (bitSize <= 0 || bitSize >= 32) return unsignedVal | 0
    const signBit = 1 << (bitSize - 1)
    return (unsignedVal & signBit) ? (unsignedVal - (1 << bitSize)) : unsignedVal
}

function decodeHidUnitExponent(rawNibble) {
    const n = Number(rawNibble) & 0x0f
    return n > 7 ? n - 16 : n
}

function readUnsignedBitsLE(buffer, bitOffset, bitSize) {
    if (!Buffer.isBuffer(buffer) || bitSize <= 0 || bitSize > 32) {
        throw new RangeError(`Invalid HID bit slice (offset=${bitOffset}, size=${bitSize})`)
    }
    const endByte = Math.ceil((bitOffset + bitSize) / 8)
    if (endByte > buffer.length) {
        throw new RangeError(`HID report too short (need ${endByte} bytes, got ${buffer.length})`)
    }

    if ((bitOffset & 7) === 0) {
        const byteOffset = bitOffset >> 3
        if (bitSize === 8) return buffer[byteOffset]
        if (bitSize === 16) return buffer.readUInt16LE(byteOffset)
        if (bitSize === 32) return buffer.readUInt32LE(byteOffset)
    }

    let value = 0
    for (let i = 0; i < bitSize; i++) {
        const totalBit = bitOffset + i
        const bit = (buffer[totalBit >> 3] >> (totalBit & 7)) & 1
        if (bit) value += Math.pow(2, i)
    }
    return value >>> 0
}

function parseAmbientLightHidDescriptor(descriptor) {
    if (!Buffer.isBuffer(descriptor) || descriptor.length === 0) return []

    let offset = 0
    let usagePage = 0
    let reportSize = 0
    let reportCount = 0
    let reportId = 0
    let unitExponent = 0
    const globalStack = []

    let localUsages = []
    let usageMin = null
    let usageMax = null
    let usageMinPage = null
    let usageMaxPage = null

    const collectionStack = []
    const inputBitOffsets = new Map()
    const reportSpecs = new Map()

    const clearLocals = () => {
        localUsages = []
        usageMin = null
        usageMax = null
        usageMinPage = null
        usageMaxPage = null
    }

    const isInsideAmbientLightCollection = () =>
        collectionStack.some(c => c.page === HID_USAGE_PAGE_SENSORS && c.usage === HID_USAGE_SENSOR_AMBIENT_LIGHT)

    const currentAmbientLightCollection = () => {
        for (let i = collectionStack.length - 1; i >= 0; i--) {
            const c = collectionStack[i]
            if (c.page === HID_USAGE_PAGE_SENSORS && c.usage === HID_USAGE_SENSOR_AMBIENT_LIGHT) {
                return c
            }
        }
        return null
    }

    const getOrCreateReportSpec = (id, positionHint = null) => {
        let spec = reportSpecs.get(id)
        if (!spec) {
            spec = {
                reportId: id,
                reportByteLength: 0,
                positionHint,
                illuminance: null,
                colorTemp: null,
                chromaX: null,
                chromaY: null
            }
            reportSpecs.set(id, spec)
        } else if (!spec.positionHint && positionHint) {
            spec.positionHint = positionHint
        }
        return spec
    }

    const resolveFieldUsage = (index) => {
        if (localUsages.length > 0) {
            return localUsages[Math.min(index, localUsages.length - 1)]
        }
        if (usageMin !== null && usageMax !== null) {
            const page = usageMinPage ?? usageMaxPage ?? usagePage
            const usage = Math.min(usageMin + index, usageMax)
            return { page, usage }
        }
        return null
    }

    while (offset < descriptor.length) {
        const prefix = descriptor[offset]

        if (prefix === 0xfe) {
            if (offset + 3 > descriptor.length) break
            const dataSize = descriptor[offset + 1]
            if (offset + 3 + dataSize > descriptor.length) break
            offset += 3 + dataSize
            continue
        }

        const sizeCode = prefix & 0x03
        const dataSize = sizeCode === 3 ? 4 : sizeCode
        const type = (prefix >> 2) & 0x03
        const tag = (prefix >> 4) & 0x0f

        if (offset + 1 + dataSize > descriptor.length) break

        let value = 0
        if (dataSize === 1) value = descriptor[offset + 1]
        else if (dataSize === 2) value = descriptor.readUInt16LE(offset + 1)
        else if (dataSize === 4) value = descriptor.readUInt32LE(offset + 1)

        if (type === 1) {
            // Global items
            if (tag === 0x00) {
                usagePage = value
            } else if (tag === 0x05) {
                unitExponent = value
            } else if (tag === 0x07) {
                reportSize = value
            } else if (tag === 0x08) {
                reportId = value
            } else if (tag === 0x09) {
                reportCount = value
            } else if (tag === 0x0a) {
                globalStack.push({ usagePage, reportSize, reportCount, reportId, unitExponent })
            } else if (tag === 0x0b && globalStack.length > 0) {
                const popped = globalStack.pop()
                usagePage = popped.usagePage
                reportSize = popped.reportSize
                reportCount = popped.reportCount
                reportId = popped.reportId
                unitExponent = popped.unitExponent
            }
        } else if (type === 2) {
            // Local items
            if (tag === 0x00) {
                const page = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                const usage = dataSize === 4 ? (value & 0xffff) : value
                localUsages.push({ page, usage })
            } else if (tag === 0x01) {
                usageMinPage = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                usageMin = dataSize === 4 ? (value & 0xffff) : value
            } else if (tag === 0x02) {
                usageMaxPage = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                usageMax = dataSize === 4 ? (value & 0xffff) : value
            }
        } else if (type === 0) {
            // Main items
            if (tag === 0x0a) {
                // Collection
                const colUsage = localUsages[0] || { page: usagePage, usage: 0 }
                collectionStack.push({
                    page: colUsage.page,
                    usage: colUsage.usage,
                    positionHint: null
                })
            } else if (tag === 0x0c) {
                // End Collection
                if (collectionStack.length > 0) collectionStack.pop()
            } else if (tag === 0x0b) {
                // Feature item: detect Apple vendor front/rear selector (0xFF15: 0x0101 front, 0x0102 rear)
                const alsCol = currentAmbientLightCollection()
                if (alsCol && !alsCol.positionHint) {
                    for (const u of localUsages) {
                        if (u.page === HID_USAGE_PAGE_APPLE_SENSOR_VENDOR) {
                            if (u.usage === 0x0101) alsCol.positionHint = "front"
                            else if (u.usage === 0x0102) alsCol.positionHint = "rear"
                        }
                    }
                }
            } else if (tag === 0x08) {
                // Input item
                const totalBits = reportSize * reportCount
                const startBit = inputBitOffsets.has(reportId)
                    ? inputBitOffsets.get(reportId)
                    : (reportId > 0 ? 8 : 0)

                const isData = (value & 0x01) === 0
                if (isData && isInsideAmbientLightCollection() && reportSize > 0 && reportCount > 0) {
                    const alsCol = currentAmbientLightCollection()
                    const decodedExp = decodeHidUnitExponent(unitExponent)
                    for (let i = 0; i < reportCount; i++) {
                        const fieldUsage = resolveFieldUsage(i)
                        if (!fieldUsage || fieldUsage.page !== HID_USAGE_PAGE_SENSORS) continue

                        const fieldBitOffset = startBit + (i * reportSize)
                        const fieldInfo = {
                            bitOffset: fieldBitOffset,
                            bitSize: reportSize,
                            unitExponent: decodedExp
                        }

                        if (fieldUsage.usage === HID_USAGE_SENSOR_DATA_ILLUMINANCE) {
                            getOrCreateReportSpec(reportId, alsCol?.positionHint || null).illuminance = fieldInfo
                        } else if (fieldUsage.usage === HID_USAGE_SENSOR_DATA_COLOR_TEMP) {
                            getOrCreateReportSpec(reportId, alsCol?.positionHint || null).colorTemp = fieldInfo
                        } else if (fieldUsage.usage === HID_USAGE_SENSOR_DATA_CHROMA_X) {
                            getOrCreateReportSpec(reportId, alsCol?.positionHint || null).chromaX = fieldInfo
                        } else if (fieldUsage.usage === HID_USAGE_SENSOR_DATA_CHROMA_Y) {
                            getOrCreateReportSpec(reportId, alsCol?.positionHint || null).chromaY = fieldInfo
                        }
                    }
                }

                inputBitOffsets.set(reportId, startBit + totalBits)
            }

            clearLocals()
        }

        offset += 1 + dataSize
    }

    const results = []
    for (const [id, spec] of reportSpecs.entries()) {
        if (!spec.illuminance) continue
        const totalBits = inputBitOffsets.get(id) || (spec.illuminance.bitOffset + spec.illuminance.bitSize)
        spec.reportByteLength = Math.ceil(totalBits / 8)
        results.push(spec)
    }

    // If multiple ALS collections share one interface (e.g. Studio Display XDR MI_08
    // with Report ID 1 = front and Report ID 2 = rear) and lack vendor hints, infer them.
    if (results.length >= 2) {
        results.forEach((spec, idx) => {
            if (!spec.positionHint) {
                spec.positionHint = idx === 0 ? "front" : idx === 1 ? "rear" : null
            }
        })
    }

    return results
}

function parseAmbientLightReport(buffer, spec) {
    if (!Buffer.isBuffer(buffer) || !spec?.illuminance) {
        throw new Error("Invalid Apple ambient light input report")
    }

    const rawIlluminance = readUnsignedBitsLE(buffer, spec.illuminance.bitOffset, spec.illuminance.bitSize)
    const lux = rawIlluminance * Math.pow(10, spec.illuminance.unitExponent)

    let colorTemp = null
    let chromaX = null
    let chromaY = null

    if (spec.colorTemp) {
        const endByte = Math.ceil((spec.colorTemp.bitOffset + spec.colorTemp.bitSize) / 8)
        if (buffer.length >= endByte) {
            const rawTemp = readUnsignedBitsLE(buffer, spec.colorTemp.bitOffset, spec.colorTemp.bitSize)
            if (rawTemp > 0) colorTemp = rawTemp * Math.pow(10, spec.colorTemp.unitExponent)
        }
    }
    if (spec.chromaX) {
        const endByte = Math.ceil((spec.chromaX.bitOffset + spec.chromaX.bitSize) / 8)
        if (buffer.length >= endByte) {
            const rawX = readUnsignedBitsLE(buffer, spec.chromaX.bitOffset, spec.chromaX.bitSize)
            if (rawX > 0) chromaX = rawX * Math.pow(10, spec.chromaX.unitExponent)
        }
    }
    if (spec.chromaY) {
        const endByte = Math.ceil((spec.chromaY.bitOffset + spec.chromaY.bitSize) / 8)
        if (buffer.length >= endByte) {
            const rawY = readUnsignedBitsLE(buffer, spec.chromaY.bitOffset, spec.chromaY.bitSize)
            if (rawY > 0) chromaY = rawY * Math.pow(10, spec.chromaY.unitExponent)
        }
    }

    return {
        rawIlluminance,
        lux,
        colorTemp,
        chromaX,
        chromaY,
        hasColor: Boolean(colorTemp || chromaX || chromaY)
    }
}

function selectAmbientLightLux(sensors, mode = "max") {
    const valid = Array.isArray(sensors)
        ? sensors.filter(s => typeof s?.lux === "number" && Number.isFinite(s.lux) && s.lux >= 0)
        : []
    if (valid.length === 0) return null

    if (mode === "front" || mode === "rear") {
        const matching = valid.filter(s => s.position === mode)
        if (matching.length > 0) {
            return Math.max(...matching.map(s => s.lux))
        }
        return valid[0].lux
    }

    if (mode === "average") {
        const total = valid.reduce((sum, s) => sum + s.lux, 0)
        return total / valid.length
    }

    // Default ("max"): matches Apple Boot Camp behavior where the brighter of
    // front/rear sensors represents the unshadowed room illumination.
    return Math.max(...valid.map(s => s.lux))
}

async function discoverAlsInterfaceSpecs(dev, log = console.log) {
    if (isDeviceInTimeoutCooldown(dev)) {
        return []
    }

    const interfaces = Array.isArray(dev.interfaces) ? dev.interfaces : []
    const hidInterfaces = interfaces.filter(iface => iface?.descriptor?.bInterfaceClass === USB_CLASS_HID)
    const discovered = []
    let consecutiveTimeouts = 0

    for (const candidate of hidInterfaces) {
        const ifaceNumber = typeof candidate.interfaceNumber === "number"
            ? candidate.interfaceNumber
            : candidate.descriptor?.bInterfaceNumber
        if (typeof ifaceNumber !== "number") continue

        let claimed = false
        try {
            candidate.claim()
            claimed = true

            const reportDescLength = getHidReportDescriptorLength(candidate.descriptor?.extra)
            const reportDesc = await controlTransferAsync(
                dev,
                0x81,
                USB_REQUEST_GET_DESCRIPTOR,
                (USB_DESCRIPTOR_TYPE_REPORT << 8),
                ifaceNumber,
                reportDescLength
            )
            consecutiveTimeouts = 0

            const specs = parseAmbientLightHidDescriptor(reportDesc)
            for (const spec of specs) {
                discovered.push({
                    interfaceNumber: ifaceNumber,
                    ...spec
                })
            }
        } catch (e) {
            log(`Apple ALS HID probe failed on interface ${ifaceNumber}`, e)
            if (isLibusbTimeoutError(e)) {
                consecutiveTimeouts++
                if (consecutiveTimeouts >= CONSECUTIVE_HID_TIMEOUT_ABORT) {
                    markDeviceTimeoutCooldown(dev)
                    log("Apple ALS USB HID control pipe timed out repeatedly; aborting remaining interface probes.")
                    break
                }
            } else {
                consecutiveTimeouts = 0
            }
        } finally {
            if (claimed) {
                try {
                    await releaseInterfaceAsync(candidate)
                } catch (e) {
                    log(`Apple ALS interface ${ifaceNumber} release failed`, e)
                }
            }
        }
    }

    // Assign default front/rear positions when a device exposes multiple ALS
    // interfaces without vendor position hints.
    if (discovered.length >= 2) {
        discovered.forEach((entry, idx) => {
            if (!entry.positionHint) {
                entry.positionHint = idx === 0 ? "front" : idx === 1 ? "rear" : null
            }
        })
    } else if (discovered.length === 1 && !discovered[0].positionHint) {
        discovered[0].positionHint = "front"
    }

    return discovered
}

async function readDeviceAmbientLightSensors(dev, options = {}) {
    const log = options.log || console.log
    const runExclusive = options.mutex || getDeviceMutex(dev)
    const desc = dev.deviceDescriptor
    const productId = desc.idProduct
    const modelName = APPLE_ALS_MODEL_NAMES[productId] || "Apple Display"

    if (isDeviceInTimeoutCooldown(dev)) {
        return []
    }

    return runExclusive(async () => {
        let opened = false
        try {
            dev.open()
            opened = true

            let specs = options.skipCache ? null : getCachedAlsSpecs(dev)
            if (!specs) {
                specs = await discoverAlsInterfaceSpecs(dev, log)
                if (!options.skipCache && !isDeviceInTimeoutCooldown(dev)) {
                    setCachedAlsSpecs(dev, specs)
                }
            }

            const readings = []
            for (const spec of specs) {
                let iface = null
                try {
                    iface = dev.interface(spec.interfaceNumber)
                    iface.claim()

                    const report = await controlTransferAsync(
                        dev,
                        0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
                        HID_GET_REPORT,
                        HID_REPORT_TYPE_INPUT | spec.reportId,
                        spec.interfaceNumber,
                        spec.reportByteLength
                    )
                    const parsed = parseAmbientLightReport(report, spec)
                    readings.push({
                        id: `${productId.toString(16)}:${dev.busNumber ?? 0}:${dev.deviceAddress ?? 0}:if${spec.interfaceNumber}:r${spec.reportId}`,
                        modelName,
                        productId,
                        interfaceNumber: spec.interfaceNumber,
                        reportId: spec.reportId,
                        position: spec.positionHint || "front",
                        lux: parsed.lux,
                        colorTemp: parsed.colorTemp,
                        chromaX: parsed.chromaX,
                        chromaY: parsed.chromaY,
                        hasColor: parsed.hasColor
                    })
                } catch (e) {
                    clearCachedAlsSpecs(dev)
                    log(`Apple ALS read failed on PID 0x${productId.toString(16)} interface ${spec.interfaceNumber}`, e)
                } finally {
                    if (iface) {
                        try {
                            await releaseInterfaceAsync(iface)
                        } catch (e) {
                            log(`Apple ALS interface ${spec.interfaceNumber} release failed`, e)
                        }
                    }
                }
            }
            return readings
        } catch (e) {
            clearCachedAlsSpecs(dev)
            log(`Apple ALS access failed on PID 0x${productId.toString(16)}`, e)
            return []
        } finally {
            if (opened) {
                try {
                    dev.close()
                } catch (e) {}
            }
        }
    })
}

async function readAppleAmbientLightSensors(options = {}) {
    const log = options.log || console.log
    try {
        const usb = options.usb || require("usb")
        const allDevices = usb.getDeviceList()
        pruneStaleDeviceCaches(allDevices)
        const devices = allDevices.filter(dev => isSupportedAlsAppleDisplay(dev?.deviceDescriptor))
        const allReadings = []
        for (const dev of devices) {
            const deviceReadings = await readDeviceAmbientLightSensors(dev, options)
            allReadings.push(...deviceReadings)
        }
        return allReadings
    } catch (e) {
        log("Apple ALS enumeration failed", e)
        return []
    }
}

function parseOrientationHidDescriptor(descriptor) {
    if (!Buffer.isBuffer(descriptor) || descriptor.length === 0) return null

    let offset = 0
    let usagePage = 0
    let reportSize = 0
    let reportCount = 0
    let reportId = 0
    let logicalMin = 0
    let logicalMax = 0
    let physicalMin = 0
    let physicalMax = 0
    let unit = 0
    let unitExponent = 0
    const globalStack = []

    let localUsages = []
    let usageMin = null
    let usageMax = null
    let usageMinPage = null
    let usageMaxPage = null

    const collectionStack = []
    const inputBitOffsets = new Map()
    const reportSpecs = new Map()

    const clearLocals = () => {
        localUsages = []
        usageMin = null
        usageMax = null
        usageMinPage = null
        usageMaxPage = null
    }

    const isInsideOrientationCollection = () =>
        collectionStack.some(c => c.page === HID_USAGE_PAGE_SENSORS && c.usage === HID_USAGE_SENSOR_ORIENTATION)

    const getOrCreateReportSpec = (id) => {
        let spec = reportSpecs.get(id)
        if (!spec) {
            spec = {
                reportId: id,
                reportByteLength: 0,
                tiltX: null,
                tiltY: null,
                tiltZ: null
            }
            reportSpecs.set(id, spec)
        }
        return spec
    }

    const resolveFieldUsage = (index) => {
        if (localUsages.length > 0) {
            return localUsages[Math.min(index, localUsages.length - 1)]
        }
        if (usageMin !== null && usageMax !== null) {
            const page = usageMinPage ?? usageMaxPage ?? usagePage
            const usage = Math.min(usageMin + index, usageMax)
            return { page, usage }
        }
        return null
    }

    while (offset < descriptor.length) {
        const prefix = descriptor[offset]
        if (prefix === 0xfe) {
            if (offset + 3 > descriptor.length) break
            const dataSize = descriptor[offset + 1]
            if (offset + 3 + dataSize > descriptor.length) break
            offset += 3 + dataSize
            continue
        }

        const sizeCode = prefix & 0x03
        const dataSize = sizeCode === 3 ? 4 : sizeCode
        const type = (prefix >> 2) & 0x03
        const tag = (prefix >> 4) & 0x0f
        if (offset + 1 + dataSize > descriptor.length) break

        let value = 0
        if (dataSize === 1) value = descriptor[offset + 1]
        else if (dataSize === 2) value = descriptor.readUInt16LE(offset + 1)
        else if (dataSize === 4) value = descriptor.readUInt32LE(offset + 1)

        if (type === 1) {
            // Global items
            if (tag === 0x00) usagePage = value
            else if (tag === 0x01) logicalMin = decodeHidSignedItemValue(value, dataSize)
            else if (tag === 0x02) logicalMax = decodeHidSignedItemValue(value, dataSize)
            else if (tag === 0x03) physicalMin = decodeHidSignedItemValue(value, dataSize)
            else if (tag === 0x04) physicalMax = decodeHidSignedItemValue(value, dataSize)
            else if (tag === 0x05) unitExponent = value
            else if (tag === 0x06) unit = value
            else if (tag === 0x07) reportSize = value
            else if (tag === 0x08) reportId = value
            else if (tag === 0x09) reportCount = value
            else if (tag === 0x0a) {
                globalStack.push({
                    usagePage, reportSize, reportCount, reportId,
                    logicalMin, logicalMax, physicalMin, physicalMax, unit, unitExponent
                })
            } else if (tag === 0x0b && globalStack.length > 0) {
                const popped = globalStack.pop()
                usagePage = popped.usagePage
                reportSize = popped.reportSize
                reportCount = popped.reportCount
                reportId = popped.reportId
                logicalMin = popped.logicalMin
                logicalMax = popped.logicalMax
                physicalMin = popped.physicalMin
                physicalMax = popped.physicalMax
                unit = popped.unit
                unitExponent = popped.unitExponent
            }
        } else if (type === 2) {
            // Local items
            if (tag === 0x00) {
                const page = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                const usage = dataSize === 4 ? (value & 0xffff) : value
                localUsages.push({ page, usage })
            } else if (tag === 0x01) {
                usageMinPage = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                usageMin = dataSize === 4 ? (value & 0xffff) : value
            } else if (tag === 0x02) {
                usageMaxPage = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                usageMax = dataSize === 4 ? (value & 0xffff) : value
            }
        } else if (type === 0) {
            // Main items
            if (tag === 0x0a) {
                const colUsage = localUsages[0] || { page: usagePage, usage: 0 }
                collectionStack.push({ page: colUsage.page, usage: colUsage.usage })
            } else if (tag === 0x0c) {
                if (collectionStack.length > 0) collectionStack.pop()
            } else if (tag === 0x08) {
                // Input item
                const totalBits = reportSize * reportCount
                const startBit = inputBitOffsets.has(reportId)
                    ? inputBitOffsets.get(reportId)
                    : (reportId > 0 ? 8 : 0)

                const isData = (value & 0x01) === 0
                if (isData && isInsideOrientationCollection() && reportSize > 0 && reportCount > 0) {
                    const decodedExp = decodeHidUnitExponent(unitExponent)
                    for (let i = 0; i < reportCount; i++) {
                        const fieldUsage = resolveFieldUsage(i)
                        if (!fieldUsage || fieldUsage.page !== HID_USAGE_PAGE_SENSORS) continue

                        const fieldInfo = {
                            bitOffset: startBit + (i * reportSize),
                            bitSize: reportSize,
                            logicalMin,
                            logicalMax,
                            physicalMin,
                            physicalMax,
                            unit,
                            unitExponent: decodedExp
                        }

                        if (fieldUsage.usage === HID_USAGE_SENSOR_DATA_TILT_X) {
                            getOrCreateReportSpec(reportId).tiltX = fieldInfo
                        } else if (fieldUsage.usage === HID_USAGE_SENSOR_DATA_TILT_Y) {
                            getOrCreateReportSpec(reportId).tiltY = fieldInfo
                        } else if (fieldUsage.usage === HID_USAGE_SENSOR_DATA_TILT_Z) {
                            getOrCreateReportSpec(reportId).tiltZ = fieldInfo
                        }
                    }
                }

                inputBitOffsets.set(reportId, startBit + totalBits)
            }
            clearLocals()
        }

        offset += 1 + dataSize
    }

    for (const [id, spec] of reportSpecs.entries()) {
        if (!spec.tiltX && !spec.tiltY && !spec.tiltZ) continue
        const lastBit = Math.max(
            inputBitOffsets.get(id) || 0,
            spec.tiltX ? (spec.tiltX.bitOffset + spec.tiltX.bitSize) : 0,
            spec.tiltY ? (spec.tiltY.bitOffset + spec.tiltY.bitSize) : 0,
            spec.tiltZ ? (spec.tiltZ.bitOffset + spec.tiltZ.bitSize) : 0
        )
        spec.reportByteLength = Math.ceil(lastBit / 8)
        return spec
    }

    return null
}

function readOrientationField(buffer, fieldSpec) {
    if (!fieldSpec) return null
    const rawUnsigned = readUnsignedBitsLE(buffer, fieldSpec.bitOffset, fieldSpec.bitSize)
    const raw = fieldSpec.logicalMin < 0
        ? signExtendBits(rawUnsigned, fieldSpec.bitSize)
        : rawUnsigned
    const scale = fieldSpec.unitExponent ? Math.pow(10, fieldSpec.unitExponent) : 1
    return raw * scale
}

function parseOrientationReport(buffer, spec) {
    if (!Buffer.isBuffer(buffer) || !spec || (!spec.tiltX && !spec.tiltY && !spec.tiltZ)) {
        throw new Error("Invalid Apple display orientation input report")
    }
    if (spec.reportId > 0 && buffer.length > 0 && buffer[0] !== spec.reportId) {
        throw new Error(`Unexpected Apple orientation report ID (expected ${spec.reportId}, got ${buffer[0]})`)
    }
    if (spec.reportByteLength > 0 && buffer.length < spec.reportByteLength) {
        throw new RangeError(`Apple orientation report too short (need ${spec.reportByteLength} bytes, got ${buffer.length})`)
    }

    return {
        reportId: spec.reportId,
        tiltX: readOrientationField(buffer, spec.tiltX),
        tiltY: readOrientationField(buffer, spec.tiltY),
        tiltZ: readOrientationField(buffer, spec.tiltZ),
        rawHex: buffer.toString("hex")
    }
}

async function discoverOrientationSpec(dev, log = console.log) {
    if (isDeviceInTimeoutCooldown(dev)) return null

    const interfaces = Array.isArray(dev.interfaces) ? dev.interfaces : []
    const hidInterfaces = interfaces.filter(iface => iface?.descriptor?.bInterfaceClass === USB_CLASS_HID)
    let consecutiveTimeouts = 0

    for (const candidate of hidInterfaces) {
        const ifaceNumber = typeof candidate.interfaceNumber === "number"
            ? candidate.interfaceNumber
            : candidate.descriptor?.bInterfaceNumber
        if (typeof ifaceNumber !== "number") continue

        let claimed = false
        try {
            candidate.claim()
            claimed = true

            const reportDescLength = getHidReportDescriptorLength(candidate.descriptor?.extra)
            const reportDesc = await controlTransferAsync(
                dev,
                0x81,
                USB_REQUEST_GET_DESCRIPTOR,
                (USB_DESCRIPTOR_TYPE_REPORT << 8),
                ifaceNumber,
                reportDescLength
            )
            consecutiveTimeouts = 0

            const parsed = parseOrientationHidDescriptor(reportDesc)
            if (parsed) {
                clearDeviceTimeoutCooldown(dev)
                return { interfaceNumber: ifaceNumber, ...parsed }
            }
        } catch (e) {
            log(`Apple Orientation HID probe failed on interface ${ifaceNumber}`, e)
            if (isLibusbTimeoutError(e)) {
                consecutiveTimeouts++
                if (consecutiveTimeouts >= CONSECUTIVE_HID_TIMEOUT_ABORT) {
                    markDeviceTimeoutCooldown(dev)
                    log("Apple Orientation USB HID control pipe timed out repeatedly; aborting remaining interface probes.")
                    break
                }
            } else {
                consecutiveTimeouts = 0
            }
        } finally {
            if (claimed) {
                try {
                    await releaseInterfaceAsync(candidate)
                } catch (e) {
                    log(`Apple Orientation interface ${ifaceNumber} release failed`, e)
                }
            }
        }
    }

    return null
}

async function readDeviceOrientation(dev, options = {}) {
    const log = options.log || console.log
    const runExclusive = options.mutex || getDeviceMutex(dev)
    const desc = dev.deviceDescriptor
    const productId = desc?.idProduct ?? 0
    const modelName = APPLE_ALS_MODEL_NAMES[productId] || "Apple Display"

    if (isDeviceInTimeoutCooldown(dev)) {
        return null
    }

    return runExclusive(async () => {
        let opened = false
        let iface = null
        try {
            dev.open()
            opened = true

            let spec = options.skipCache ? undefined : getCachedOrientationSpec(dev)
            if (spec === undefined) {
                spec = await discoverOrientationSpec(dev, log)
                if (!options.skipCache && !isDeviceInTimeoutCooldown(dev)) {
                    setCachedOrientationSpec(dev, spec)
                }
            }
            if (!spec) return null

            iface = dev.interface(spec.interfaceNumber)
            iface.claim()

            const report = await controlTransferAsync(
                dev,
                0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
                HID_GET_REPORT,
                HID_REPORT_TYPE_INPUT | spec.reportId,
                spec.interfaceNumber,
                spec.reportByteLength
            )
            const parsed = parseOrientationReport(report, spec)
            return {
                supported: true,
                productId,
                modelName,
                interfaceNumber: spec.interfaceNumber,
                ...parsed
            }
        } catch (e) {
            clearCachedOrientationSpec(dev)
            log(`Apple Orientation read failed on PID 0x${productId.toString(16)}`, e)
            return null
        } finally {
            if (iface) {
                try {
                    await releaseInterfaceAsync(iface)
                } catch (e) {
                    log("Apple Orientation interface release failed", e)
                }
            }
            if (opened) {
                try {
                    dev.close()
                } catch (e) {}
            }
        }
    })
}

async function readAppleOrientationBySerial(serial, options = {}) {
    const dev = await findAppleUsbDeviceBySerial(serial, options)
    if (!dev) return null
    if (!isSupportedOrientationAppleDisplay(dev.deviceDescriptor)) return null
    return readDeviceOrientation(dev, options)
}

async function readAppleDisplayOrientations(options = {}) {
    const log = options.log || console.log
    try {
        const usb = options.usb || require("usb")
        const allDevices = usb.getDeviceList()
        pruneStaleDeviceCaches(allDevices)
        const devices = allDevices.filter(dev => isSupportedOrientationAppleDisplay(dev?.deviceDescriptor))
        const readings = []
        for (const dev of devices) {
            const reading = await readDeviceOrientation(dev, options)
            if (reading) readings.push(reading)
        }
        return readings
    } catch (e) {
        log("Apple Orientation enumeration failed", e)
        return []
    }
}

function isSupportedReferenceModeAppleDisplay(deviceDescriptor) {
    return isSupportedAlsAppleDisplay(deviceDescriptor)
}

function roundTo(value, decimals = 4) {
    if (!Number.isFinite(value)) return null
    const factor = Math.pow(10, decimals)
    return Math.round(value * factor) / factor
}

function approxEq(a, b, tol = 0.006) {
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol
}

function classifyGamutLabel(primaries, eotfType = 0) {
    if (!primaries) return null
    const { rx, ry, gx, gy, bx, by } = primaries
    if (approxEq(rx, 0.68) && approxEq(ry, 0.32) && approxEq(gx, 0.265) && approxEq(gy, 0.69) && approxEq(bx, 0.15) && approxEq(by, 0.06)) {
        return "P3"
    }
    if (approxEq(rx, 0.64) && approxEq(ry, 0.33) && approxEq(gx, 0.30) && approxEq(gy, 0.60) && approxEq(bx, 0.15) && approxEq(by, 0.06)) {
        return eotfType === 1 ? "sRGB" : "BT.709"
    }
    if (approxEq(rx, 0.63) && approxEq(ry, 0.34) && approxEq(gx, 0.31) && approxEq(gy, 0.595) && approxEq(bx, 0.155) && approxEq(by, 0.07)) {
        return "BT.601 SMPTE-C"
    }
    if (approxEq(rx, 0.64) && approxEq(ry, 0.33) && approxEq(gx, 0.29) && approxEq(gy, 0.60) && approxEq(bx, 0.15) && approxEq(by, 0.06)) {
        return "BT.601 EBU"
    }
    return null
}

function classifyWhitePointLabel(whitePoint) {
    if (!whitePoint) return null
    const { x, y } = whitePoint
    if (approxEq(x, 0.3127) && approxEq(y, 0.3290)) return "D65"
    if (approxEq(x, 0.3457) && approxEq(y, 0.3585)) return "D50"
    if (approxEq(x, 0.3140) && approxEq(y, 0.3510)) return "DCI"
    return null
}

function classifyTransferLabel(gamma, eotfType, hdrEnabled, name = "") {
    if (hdrEnabled && /2084|PQ/i.test(name)) return "ST 2084 (PQ)"
    if (eotfType === 2) return "BT.1886"
    if (eotfType === 1) return "sRGB"
    if (Number.isFinite(gamma) && gamma > 0) {
        return hdrEnabled ? `Gamma ${gamma} / HDR` : `Gamma ${gamma}`
    }
    return hdrEnabled ? "HDR" : null
}

function formatUuidBytes(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 16) return null
    const hex = buf.subarray(0, 16).toString("hex")
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function parseReferenceModesHidDescriptor(descriptor) {
    if (!Buffer.isBuffer(descriptor) || descriptor.length === 0) return null

    let offset = 0
    let usagePage = 0
    let reportSize = 0
    let reportCount = 0
    let reportId = 0
    let logicalMax = 0
    const globalStack = []
    let localUsages = []

    const featureBitOffsets = new Map()
    const inputBitOffsets = new Map()

    const spec = {
        activeReportId: null,
        activeReportByteLength: 0,
        defaultIndexByteOffset: 1,
        activeIndexByteOffset: 5,
        maxIndex: REFERENCE_MODE_MAX_SLOTS,
        queryReportId: null,
        queryReportByteLength: 0,
        queryIndexByteOffset: 1,
        presetReportId: null,
        presetReportByteLength: 0,
        fields: {},
        capabilitiesReportId: null,
        capabilitiesReportByteLength: 0
    }

    while (offset < descriptor.length) {
        const prefix = descriptor[offset]
        if (prefix === 0xfe) {
            if (offset + 3 > descriptor.length) break
            const dataSize = descriptor[offset + 1]
            if (offset + 3 + dataSize > descriptor.length) break
            offset += 3 + dataSize
            continue
        }

        const sizeCode = prefix & 0x03
        const dataSize = sizeCode === 3 ? 4 : sizeCode
        const type = (prefix >> 2) & 0x03
        const tag = (prefix >> 4) & 0x0f
        if (offset + 1 + dataSize > descriptor.length) break

        let value = 0
        if (dataSize === 1) value = descriptor[offset + 1]
        else if (dataSize === 2) value = descriptor.readUInt16LE(offset + 1)
        else if (dataSize === 4) value = descriptor.readUInt32LE(offset + 1)

        if (type === 1) {
            if (tag === 0x00) usagePage = value
            else if (tag === 0x02) logicalMax = value
            else if (tag === 0x07) reportSize = value
            else if (tag === 0x08) reportId = value
            else if (tag === 0x09) reportCount = value
            else if (tag === 0x0a) globalStack.push({ usagePage, reportSize, reportCount, reportId, logicalMax })
            else if (tag === 0x0b && globalStack.length > 0) {
                const popped = globalStack.pop()
                usagePage = popped.usagePage
                reportSize = popped.reportSize
                reportCount = popped.reportCount
                reportId = popped.reportId
                logicalMax = popped.logicalMax
            }
        } else if (type === 2) {
            if (tag === 0x00) {
                const page = dataSize === 4 ? ((value >>> 16) & 0xffff) : usagePage
                const usage = dataSize === 4 ? (value & 0xffff) : value
                localUsages.push({ page, usage })
            }
        } else if (type === 0) {
            if (tag === 0x0b) {
                // Feature item
                const totalBits = reportSize * reportCount
                const startBit = featureBitOffsets.has(reportId)
                    ? featureBitOffsets.get(reportId)
                    : (reportId > 0 ? 8 : 0)

                if (reportSize > 0 && reportCount > 0 && localUsages.length > 0) {
                    const u = localUsages[0]
                    if (u.page === HID_USAGE_PAGE_APPLE_REFERENCE_MODES) {
                        const byteOffset = startBit >> 3
                        const byteLength = totalBits >> 3
                        if (u.usage === HID_USAGE_APPLE_REF_DEFAULT_INDEX) {
                            spec.activeReportId = reportId
                            spec.defaultIndexByteOffset = byteOffset
                            if (logicalMax > 0) spec.maxIndex = logicalMax
                        } else if (u.usage === HID_USAGE_APPLE_REF_ACTIVE_INDEX) {
                            spec.activeReportId = reportId
                            spec.activeIndexByteOffset = byteOffset
                            if (logicalMax > 0) spec.maxIndex = logicalMax
                        } else if (u.usage === HID_USAGE_APPLE_REF_QUERY_INDEX) {
                            spec.queryReportId = reportId
                            spec.queryIndexByteOffset = byteOffset
                            if (logicalMax > 0) spec.maxIndex = logicalMax
                        } else if (
                            u.usage === HID_USAGE_APPLE_REF_WRITABLE ||
                            u.usage === HID_USAGE_APPLE_REF_VALID ||
                            u.usage === HID_USAGE_APPLE_REF_NAME ||
                            u.usage === HID_USAGE_APPLE_REF_DESCRIPTION ||
                            u.usage === HID_USAGE_APPLE_REF_LUMINANCE_LEN ||
                            u.usage === HID_USAGE_APPLE_REF_LUMINANCE_BLOB ||
                            u.usage === HID_USAGE_APPLE_REF_COLORIMETRY_LEN ||
                            u.usage === HID_USAGE_APPLE_REF_COLORIMETRY_BLOB ||
                            u.usage === HID_USAGE_APPLE_REF_UUID
                        ) {
                            spec.presetReportId = reportId
                            spec.fields[u.usage] = { byteOffset, byteLength }
                        }
                    }
                }
                featureBitOffsets.set(reportId, startBit + totalBits)
            } else if (tag === 0x08) {
                // Input item
                const totalBits = reportSize * reportCount
                const startBit = inputBitOffsets.has(reportId)
                    ? inputBitOffsets.get(reportId)
                    : (reportId > 0 ? 8 : 0)

                if (reportSize === 64 && reportCount === 1 && localUsages.length > 0) {
                    const u = localUsages[0]
                    if (u.page === HID_USAGE_PAGE_APPLE_SENSOR_VENDOR && u.usage === HID_USAGE_APPLE_CAPABILITIES_NITS) {
                        spec.capabilitiesReportId = reportId
                    }
                }
                inputBitOffsets.set(reportId, startBit + totalBits)
            }
            localUsages = []
        }

        offset += 1 + dataSize
    }

    if (!spec.activeReportId || !spec.queryReportId || !spec.presetReportId) {
        return null
    }

    spec.activeReportByteLength = Math.ceil((featureBitOffsets.get(spec.activeReportId) || 72) / 8)
    spec.queryReportByteLength = Math.ceil((featureBitOffsets.get(spec.queryReportId) || 40) / 8)
    spec.presetReportByteLength = Math.ceil((featureBitOffsets.get(spec.presetReportId) || 10392) / 8)
    if (spec.capabilitiesReportId) {
        spec.capabilitiesReportByteLength = Math.ceil((inputBitOffsets.get(spec.capabilitiesReportId) || 72) / 8)
    }

    return spec
}

function parseReferenceModeCapabilitiesReport(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 9) return null
    const peakNits = buffer.readUInt32LE(1)
    const sustainedNits = buffer.readUInt32LE(5)
    if (!Number.isFinite(peakNits) || peakNits <= 0) return null
    return { peakNits, sustainedNits }
}

function buildActiveReferenceModeReport(currentReport, targetIndex, spec = null) {
    const reportId = spec?.activeReportId ?? 0x03
    const reportLength = spec?.activeReportByteLength || 9
    const activeOffset = spec?.activeIndexByteOffset ?? 5
    const maxIndex = spec?.maxIndex ?? REFERENCE_MODE_MAX_SLOTS

    const numericIndex = Number(targetIndex)
    if (!Number.isInteger(numericIndex) || numericIndex < 0 || numericIndex > maxIndex) {
        throw new RangeError(`Invalid Apple Reference Mode index ${targetIndex} (expected integer 0..${maxIndex})`)
    }

    const bytes = Buffer.alloc(reportLength)
    if (Buffer.isBuffer(currentReport) && currentReport.length > 0) {
        currentReport.copy(bytes, 0, 0, Math.min(reportLength, currentReport.length))
    }
    bytes[0] = reportId
    bytes.writeUInt32LE(numericIndex, activeOffset)
    return bytes
}

function buildQueryReferenceModeReport(queryIndex, spec = null) {
    const reportId = spec?.queryReportId ?? 0x04
    const reportLength = spec?.queryReportByteLength || 5
    const queryOffset = spec?.queryIndexByteOffset ?? 1
    const maxIndex = spec?.maxIndex ?? REFERENCE_MODE_MAX_SLOTS

    const numericIndex = Number(queryIndex)
    if (!Number.isInteger(numericIndex) || numericIndex < 0 || numericIndex > maxIndex) {
        throw new RangeError(`Invalid Apple Reference Mode query index ${queryIndex} (expected integer 0..${maxIndex})`)
    }

    const bytes = Buffer.alloc(reportLength)
    bytes[0] = reportId
    bytes.writeUInt32LE(numericIndex, queryOffset)
    return bytes
}

function parseReferenceModeReport5(buffer, index, spec = null) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
        throw new Error(`Invalid Apple Reference Mode preset report (length ${buffer?.length ?? 0})`)
    }

    const fields = spec?.fields || {}
    const writableOff = fields[HID_USAGE_APPLE_REF_WRITABLE]?.byteOffset ?? 1
    const validOff = fields[HID_USAGE_APPLE_REF_VALID]?.byteOffset ?? 2
    const nameField = fields[HID_USAGE_APPLE_REF_NAME] || { byteOffset: 3, byteLength: 256 }
    const descField = fields[HID_USAGE_APPLE_REF_DESCRIPTION] || { byteOffset: 259, byteLength: 764 }
    const lumField = fields[HID_USAGE_APPLE_REF_LUMINANCE_BLOB] || { byteOffset: 1025, byteLength: 64 }
    const colField = fields[HID_USAGE_APPLE_REF_COLORIMETRY_BLOB] || { byteOffset: 1091, byteLength: 192 }
    const uuidField = fields[HID_USAGE_APPLE_REF_UUID] || { byteOffset: 1283, byteLength: 16 }

    const writable = buffer[writableOff] === 1
    const valid = buffer[validOff] === 1
    const name = buffer.length >= nameField.byteOffset + nameField.byteLength
        ? buffer.subarray(nameField.byteOffset, nameField.byteOffset + nameField.byteLength).toString("utf16le").replace(/\0+$/, "").trim()
        : ""
    const description = buffer.length >= descField.byteOffset + descField.byteLength
        ? buffer.subarray(descField.byteOffset, descField.byteOffset + descField.byteLength).toString("utf16le").replace(/\0+$/, "").trim()
        : ""
    const uuid = buffer.length >= uuidField.byteOffset + uuidField.byteLength
        ? formatUuidBytes(buffer.subarray(uuidField.byteOffset, uuidField.byteOffset + uuidField.byteLength))
        : null

    let minNits = null
    let maxNits = null
    let defaultNits = null
    let sustainedRefNits = null
    let recommendedLux = null
    let brightnessLocked = false

    if (buffer.length >= lumField.byteOffset + lumField.byteLength) {
        const blobB = buffer.subarray(lumField.byteOffset, lumField.byteOffset + lumField.byteLength)
        const isPopulatedBlobB = blobB[0] !== 0xff && blobB[0] !== 0x00
        if (isPopulatedBlobB && blobB.length >= 42) {
            const luxRaw = blobB.readFloatBE(8)
            const minRaw = blobB.readFloatBE(16)
            const maxRaw = blobB.readFloatBE(20)
            const defRaw = blobB.readFloatBE(24)
            const refRaw = blobB.readFloatBE(38)

            if (Number.isFinite(luxRaw) && luxRaw > 0) recommendedLux = roundTo(luxRaw, 2)
            if (Number.isFinite(minRaw) && minRaw >= 0) minNits = roundTo(minRaw, 1)
            if (Number.isFinite(maxRaw) && maxRaw >= 0) maxNits = roundTo(maxRaw, 1)
            if (Number.isFinite(defRaw) && defRaw >= 0) defaultNits = roundTo(defRaw, 1)
            if (Number.isFinite(refRaw) && refRaw >= 0) sustainedRefNits = roundTo(refRaw, 1)

            const lockFlags = blobB[4] === 1 || blobB[37] === 1
            const fixedRange = minNits !== null && maxNits !== null && minNits === maxNits
            brightnessLocked = Boolean(lockFlags || fixedRange)
        }
    }

    let primaries = null
    let whitePoint = null
    let gamma = null
    let eotfType = 0
    let peakNits = null
    let sdrNits = null
    let minLuminanceNits = null
    let hdrEnabled = false

    if (buffer.length >= colField.byteOffset + colField.byteLength) {
        const blobD = buffer.subarray(colField.byteOffset, colField.byteOffset + colField.byteLength)
        const isPopulatedBlobD = blobD[0] !== 0xff && blobD[0] !== 0x00
        if (isPopulatedBlobD && blobD.length >= 137) {
            const rx = roundTo(blobD.readFloatBE(4), 4)
            const ry = roundTo(blobD.readFloatBE(8), 4)
            const gx = roundTo(blobD.readFloatBE(12), 4)
            const gy = roundTo(blobD.readFloatBE(16), 4)
            const bx = roundTo(blobD.readFloatBE(20), 4)
            const by = roundTo(blobD.readFloatBE(24), 4)
            const wx = roundTo(blobD.readFloatBE(28), 4)
            const wy = roundTo(blobD.readFloatBE(32), 4)

            if (rx !== null && ry !== null && gx !== null && gy !== null && bx !== null && by !== null) {
                primaries = { rx, ry, gx, gy, bx, by }
            }
            if (wx !== null && wy !== null) {
                whitePoint = { x: wx, y: wy }
            }

            const gammaRaw = blobD.readFloatBE(40)
            if (Number.isFinite(gammaRaw) && gammaRaw > 0 && gammaRaw < 10) {
                gamma = roundTo(gammaRaw, 2)
            }
            eotfType = blobD[100]

            const peakRaw = blobD.readFloatBE(112)
            const sdrRaw = blobD.readFloatBE(120)
            const minLumRaw = blobD.readFloatBE(128)
            if (Number.isFinite(peakRaw) && peakRaw > 0) peakNits = roundTo(peakRaw, 1)
            if (Number.isFinite(sdrRaw) && sdrRaw > 0) sdrNits = roundTo(sdrRaw, 1)
            if (Number.isFinite(minLumRaw) && minLumRaw >= 0) minLuminanceNits = roundTo(minLumRaw, 6)
            hdrEnabled = blobD[136] === 1
        }
    }

    const gamutLabel = classifyGamutLabel(primaries, eotfType)
    const whitePointLabel = classifyWhitePointLabel(whitePoint)
    const transferLabel = classifyTransferLabel(gamma, eotfType, hdrEnabled, name)

    return {
        index,
        writable,
        valid,
        factory: !writable && valid,
        name,
        description,
        uuid,
        brightnessLocked,
        minNits,
        maxNits,
        defaultNits,
        sustainedRefNits,
        recommendedLux,
        primaries,
        whitePoint,
        gamma,
        eotfType,
        peakNits,
        sdrNits,
        minLuminanceNits,
        hdrEnabled,
        gamutLabel,
        whitePointLabel,
        transferLabel
    }
}

function isEmptyUnallocatedReferenceSlot(parsed) {
    return Boolean(parsed && !parsed.valid && !parsed.writable && !parsed.name)
}

function resolveReferenceModePreset(presets, target) {
    if (!Array.isArray(presets) || presets.length === 0) return null
    if (target === null || target === undefined || target === "") return null

    if (typeof target === "object") {
        if (target.uuid) {
            const byUuid = resolveReferenceModePreset(presets, target.uuid)
            if (byUuid) return byUuid
        }
        if (target.index !== undefined && target.index !== null) {
            return resolveReferenceModePreset(presets, target.index)
        }
        return null
    }

    const str = String(target).trim()
    if (!str) return null
    const lower = str.toLowerCase()
    const uuidMatch = presets.find(p => typeof p?.uuid === "string" && p.uuid.toLowerCase() === lower)
    if (uuidMatch) return uuidMatch

    if (/^\d+$/.test(str)) {
        const numeric = parseInt(str, 10)
        return presets.find(p => p?.index === numeric) || null
    }

    const nameMatch = presets.find(p => typeof p?.name === "string" && p.name.toLowerCase() === lower)
    return nameMatch || null
}

async function discoverReferenceModeSpec(dev, log = console.log) {
    if (isDeviceInTimeoutCooldown(dev)) return null

    const interfaces = Array.isArray(dev.interfaces) ? dev.interfaces : []
    const hidInterfaces = interfaces.filter(iface => iface?.descriptor?.bInterfaceClass === USB_CLASS_HID)
    let consecutiveTimeouts = 0

    for (const candidate of hidInterfaces) {
        const ifaceNumber = typeof candidate.interfaceNumber === "number"
            ? candidate.interfaceNumber
            : candidate.descriptor?.bInterfaceNumber
        if (typeof ifaceNumber !== "number") continue

        let claimed = false
        try {
            candidate.claim()
            claimed = true

            const reportDescLength = getHidReportDescriptorLength(candidate.descriptor?.extra)
            const reportDesc = await controlTransferAsync(
                dev,
                0x81,
                USB_REQUEST_GET_DESCRIPTOR,
                (USB_DESCRIPTOR_TYPE_REPORT << 8),
                ifaceNumber,
                reportDescLength
            )
            consecutiveTimeouts = 0

            const parsed = parseReferenceModesHidDescriptor(reportDesc)
            if (parsed) {
                clearDeviceTimeoutCooldown(dev)
                return { interfaceNumber: ifaceNumber, ...parsed }
            }
        } catch (e) {
            log(`Apple Reference Mode HID probe failed on interface ${ifaceNumber}`, e)
            if (isLibusbTimeoutError(e)) {
                consecutiveTimeouts++
                if (consecutiveTimeouts >= CONSECUTIVE_HID_TIMEOUT_ABORT) {
                    markDeviceTimeoutCooldown(dev)
                    log("Apple Reference Mode USB HID control pipe timed out repeatedly; aborting remaining interface probes.")
                    break
                }
            } else {
                consecutiveTimeouts = 0
            }
        } finally {
            if (claimed) {
                try {
                    await releaseInterfaceAsync(candidate)
                } catch (e) {
                    log(`Apple Reference Mode interface ${ifaceNumber} release failed`, e)
                }
            }
        }
    }

    return null
}

async function withReferenceModeInterface(dev, options, callback) {
    const log = options.log || console.log
    const runExclusive = options.mutex || getDeviceMutex(dev)

    if (isDeviceInTimeoutCooldown(dev)) {
        return null
    }

    return runExclusive(async () => {
        let opened = false
        let iface = null
        try {
            dev.open()
            opened = true

            let spec = options.skipCache ? undefined : getCachedRefModeSpec(dev)
            if (spec === undefined) {
                spec = await discoverReferenceModeSpec(dev, log)
                if (!options.skipCache && !isDeviceInTimeoutCooldown(dev)) {
                    setCachedRefModeSpec(dev, spec)
                }
            }
            if (!spec) return null

            iface = dev.interface(spec.interfaceNumber)
            iface.claim()
            return await callback(dev, spec)
        } catch (e) {
            clearCachedRefModeSpec(dev)
            throw e
        } finally {
            if (iface) {
                try {
                    await releaseInterfaceAsync(iface)
                } catch (e) {
                    log("Apple Reference Mode interface release failed", e)
                }
            }
            if (opened) {
                try {
                    dev.close()
                } catch (e) {}
            }
        }
    })
}

async function readReferenceModeSlotOnInterface(dev, spec, slotIndex) {
    const queryBuf = buildQueryReferenceModeReport(slotIndex, spec)
    await controlTransferAsync(
        dev,
        HID_REQUEST_TYPE_CLASS_INTERFACE,
        HID_SET_REPORT,
        HID_REPORT_TYPE_FEATURE | spec.queryReportId,
        spec.interfaceNumber,
        queryBuf
    )
    const rawPreset = await controlTransferAsync(
        dev,
        0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
        HID_GET_REPORT,
        HID_REPORT_TYPE_FEATURE | spec.presetReportId,
        spec.interfaceNumber,
        spec.presetReportByteLength
    )
    return parseReferenceModeReport5(rawPreset, slotIndex, spec)
}

async function readDeviceReferenceModes(dev, options = {}) {
    const log = options.log || console.log
    const serial = options.serial || null
    const enumerateAll = Boolean(options.enumerateAll)
    const shouldAbort = typeof options.shouldAbort === "function" ? options.shouldAbort : null

    if (isDeviceInTimeoutCooldown(dev)) return null

    // Step 1: Read active index (R3), current query selector (R4), optional capabilities (R6),
    // and active preset (R5) if not already cached for this serial.
    let activeState = null
    try {
        activeState = await withReferenceModeInterface(dev, options, async (display, spec) => {
            const r3 = await controlTransferAsync(
                display,
                0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
                HID_GET_REPORT,
                HID_REPORT_TYPE_FEATURE | spec.activeReportId,
                spec.interfaceNumber,
                spec.activeReportByteLength
            )
            const defaultIndex = r3.readUInt32LE(spec.defaultIndexByteOffset)
            const activeIndex = r3.readUInt32LE(spec.activeIndexByteOffset)

            let capabilities = null
            if (spec.capabilitiesReportId) {
                try {
                    const r6 = await controlTransferAsync(
                        display,
                        0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
                        HID_GET_REPORT,
                        HID_REPORT_TYPE_INPUT | spec.capabilitiesReportId,
                        spec.interfaceNumber,
                        spec.capabilitiesReportByteLength
                    )
                    capabilities = parseReferenceModeCapabilitiesReport(r6)
                } catch (e) {
                    // Capabilities Input Report 0x06 is optional
                }
            }

            let initialR4 = null
            try {
                initialR4 = await controlTransferAsync(
                    display,
                    0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
                    HID_GET_REPORT,
                    HID_REPORT_TYPE_FEATURE | spec.queryReportId,
                    spec.interfaceNumber,
                    spec.queryReportByteLength
                )
            } catch (e) {}

            const cachedPresets = (!enumerateAll && !options.skipCatalogCache) ? getCachedRefModeCatalog(serial) : null
            let activePreset = cachedPresets ? cachedPresets.find(p => p.index === activeIndex) || null : null

            if (!activePreset) {
                activePreset = await readReferenceModeSlotOnInterface(display, spec, activeIndex)
                if (initialR4 && !enumerateAll) {
                    try {
                        await controlTransferAsync(
                            display,
                            HID_REQUEST_TYPE_CLASS_INTERFACE,
                            HID_SET_REPORT,
                            HID_REPORT_TYPE_FEATURE | spec.queryReportId,
                            spec.interfaceNumber,
                            initialR4
                        )
                    } catch (e) {}
                }
            }

            return {
                spec,
                defaultIndex,
                activeIndex,
                activePreset,
                cachedPresets,
                capabilities,
                initialR4
            }
        })
    } catch (e) {
        log("Apple Reference Mode read failed", e)
        return null
    }

    if (!activeState) return null

    if (!enumerateAll) {
        const presets = Array.isArray(activeState.cachedPresets) && activeState.cachedPresets.length > 0
            ? activeState.cachedPresets
            : (activeState.activePreset && activeState.activePreset.valid ? [activeState.activePreset] : [])
        return {
            supported: true,
            defaultIndex: activeState.defaultIndex,
            activeIndex: activeState.activeIndex,
            activePreset: activeState.activePreset,
            presets,
            catalogComplete: Boolean(activeState.cachedPresets && activeState.cachedPresets.length > 0),
            capabilities: activeState.capabilities
        }
    }

    // Step 2: Full preset catalog enumeration (slots 0..maxIndex, stopping at first unallocated slot).
    // Yield between slots when requested so brightness sliders or ALS aren't starved during the ~10s scan.
    const maxSlots = activeState.spec.maxIndex ?? REFERENCE_MODE_MAX_SLOTS
    const presets = []
    let completed = true

    const readOneSlot = async (slotIndex) => {
        if (options.yieldBetweenSlots === false) {
            return null // handled in single-session mode below
        }
        return withReferenceModeInterface(dev, options, async (display, spec) => {
            return readReferenceModeSlotOnInterface(display, spec, slotIndex)
        })
    }

    if (options.yieldBetweenSlots === false) {
        try {
            await withReferenceModeInterface(dev, options, async (display, spec) => {
                for (let idx = 0; idx <= maxSlots; idx++) {
                    if (shouldAbort && shouldAbort()) {
                        completed = false
                        break
                    }
                    const parsed = await readReferenceModeSlotOnInterface(display, spec, idx)
                    if (isEmptyUnallocatedReferenceSlot(parsed)) break
                    if (parsed.valid && parsed.name) {
                        presets.push(parsed)
                    }
                }
                if (activeState.initialR4) {
                    try {
                        await controlTransferAsync(
                            display,
                            HID_REQUEST_TYPE_CLASS_INTERFACE,
                            HID_SET_REPORT,
                            HID_REPORT_TYPE_FEATURE | spec.queryReportId,
                            spec.interfaceNumber,
                            activeState.initialR4
                        )
                    } catch (e) {}
                }
            })
        } catch (e) {
            log("Apple Reference Mode catalog scan failed", e)
            completed = false
        }
    } else {
        for (let idx = 0; idx <= maxSlots; idx++) {
            if (shouldAbort && shouldAbort()) {
                completed = false
                break
            }
            let parsed = null
            try {
                parsed = await readOneSlot(idx)
            } catch (e) {
                log(`Apple Reference Mode slot ${idx} read failed`, e)
                completed = false
                break
            }
            if (!parsed || isEmptyUnallocatedReferenceSlot(parsed)) break
            if (parsed.valid && parsed.name) {
                presets.push(parsed)
            }
        }
        if (activeState.initialR4 && (!shouldAbort || !shouldAbort())) {
            try {
                await withReferenceModeInterface(dev, options, async (display, spec) => {
                    await controlTransferAsync(
                        display,
                        HID_REQUEST_TYPE_CLASS_INTERFACE,
                        HID_SET_REPORT,
                        HID_REPORT_TYPE_FEATURE | spec.queryReportId,
                        spec.interfaceNumber,
                        activeState.initialR4
                    )
                })
            } catch (e) {}
        }
    }

    if (completed && presets.length > 0 && serial) {
        setCachedRefModeCatalog(serial, presets)
    }

    const activePreset = presets.find(p => p.index === activeState.activeIndex) || activeState.activePreset
    return {
        supported: true,
        defaultIndex: activeState.defaultIndex,
        activeIndex: activeState.activeIndex,
        activePreset,
        presets: presets.length > 0 ? presets : (activePreset ? [activePreset] : []),
        catalogComplete: completed && presets.length > 0,
        capabilities: activeState.capabilities
    }
}

async function setDeviceReferenceMode(dev, targetIndex, options = {}) {
    const result = await withReferenceModeInterface(dev, options, async (display, spec) => {
        const currentReport = await controlTransferAsync(
            display,
            0x80 | HID_REQUEST_TYPE_CLASS_INTERFACE,
            HID_GET_REPORT,
            HID_REPORT_TYPE_FEATURE | spec.activeReportId,
            spec.interfaceNumber,
            spec.activeReportByteLength
        )
        const previousIndex = currentReport.readUInt32LE(spec.activeIndexByteOffset)
        const updatedReport = buildActiveReferenceModeReport(currentReport, targetIndex, spec)
        await controlTransferAsync(
            display,
            HID_REQUEST_TYPE_CLASS_INTERFACE,
            HID_SET_REPORT,
            HID_REPORT_TYPE_FEATURE | spec.activeReportId,
            spec.interfaceNumber,
            updatedReport
        )
        return { previousIndex, targetIndex: Number(targetIndex) }
    })

    if (!result) {
        throw new Error("Apple display does not expose a Reference Mode HID interface (Usage Page 0xFF20)")
    }

    // Clear cached interface specs since Pro Display XDR re-enumerates USB after switching modes.
    clearCachedBrightnessSpec(dev)
    clearCachedRefModeSpec(dev)
    clearCachedAlsSpecs(dev)
    clearCachedOrientationSpec(dev)
    return result
}

async function findAppleUsbDeviceBySerial(serial, options = {}) {
    const log = options.log || console.log
    try {
        const usb = options.usb || require("usb")
        const allDevices = usb.getDeviceList()
        pruneStaleDeviceCaches(allDevices)
        const candidates = allDevices.filter(dev => isSupportedReferenceModeAppleDisplay(dev?.deviceDescriptor))
        if (!serial) return candidates[0] || null

        for (const dev of candidates) {
            const runExclusive = options.mutex || getDeviceMutex(dev)
            const devSerial = await runExclusive(async () => {
                let opened = false
                try {
                    dev.open()
                    opened = true
                    const raw = await getStringDescriptorAsync(dev, dev.deviceDescriptor.iSerialNumber)
                    return typeof raw === "string" ? raw.replace(/\0/g, "").trim() : ""
                } catch (e) {
                    return ""
                } finally {
                    if (opened) {
                        try { dev.close() } catch (e) {}
                    }
                }
            })
            if (devSerial === serial) return dev
        }
    } catch (e) {
        log("findAppleUsbDeviceBySerial failed", e)
    }
    return null
}

async function readAppleReferenceModesBySerial(serial, options = {}) {
    const dev = await findAppleUsbDeviceBySerial(serial, options)
    if (!dev) return null
    return readDeviceReferenceModes(dev, { ...options, serial })
}

async function setAppleReferenceModeBySerial(serial, targetIndex, options = {}) {
    const dev = await findAppleUsbDeviceBySerial(serial, options)
    if (!dev) {
        throw new Error(`Apple display with serial ${serial || "(unknown)"} not found on USB bus`)
    }
    return setDeviceReferenceMode(dev, targetIndex, options)
}

function getFallbackAppleDisplays(existingSerials = [], options = {}) {
    const log = options.log || console.log
    try {
        const usb = options.usb || require("usb")
        const allDevices = usb.getDeviceList()
        pruneStaleDeviceCaches(allDevices)
        return allDevices
            .filter(dev => isSupportedFallbackAppleDisplay(dev?.deviceDescriptor))
            .map(dev => {
                const profile = getAppleDisplayProfile(dev.deviceDescriptor.idProduct)
                return createFallbackAppleDisplay(dev, profile, existingSerials, options)
            })
    } catch (e) {
        log("Fallback Apple display detection failed", e)
    }
    return []
}

function normalizeDisplayName(name) {
    return typeof name === "string" ? name.replace(/\s+/g, "").toLowerCase() : ""
}

function getMonitorPnpId(monitor) {
    return typeof monitor?.hwid?.[1] === "string" ? monitor.hwid[1].toUpperCase() : ""
}

function isProDisplayXDRAlias(monitor) {
    const pnpId = getMonitorPnpId(monitor)
    const normalizedName = normalizeDisplayName(monitor?.name)
    return pnpId === "APPAE2D" || normalizedName.includes("prodisplayxdr")
}

function isStudioDisplayAlias(monitor) {
    const pnpId = getMonitorPnpId(monitor)
    const normalizedName = normalizeDisplayName(monitor?.name)
    return pnpId.startsWith("APPAE") || normalizedName.includes("studiodisplay") || normalizedName.includes("prodisplayxdr")
}

function matchesExpectedAppleModel(monitor, displayInfo = {}) {
    const productId = displayInfo?.productId
    const normalizedModel = normalizeDisplayName(displayInfo?.modelName)
    const isProXDR = productId === PRO_DISPLAY_XDR_PRODUCT_ID || normalizedModel.includes("prodisplayxdr")

    if (isProXDR) {
        return isProDisplayXDRAlias(monitor)
    }

    const pnpId = getMonitorPnpId(monitor)
    const normalizedName = normalizeDisplayName(monitor?.name)
    const isStudioXDR = productId === STUDIO_DISPLAY_XDR_2026_PRODUCT_ID || normalizedModel.includes("studiodisplayxdr")
    if (isStudioXDR && normalizedName.includes("studiodisplayxdr")) {
        return true
    }
    return normalizedName.includes("studiodisplay") || (pnpId.startsWith("APPAE") && pnpId !== "APPAE2D")
}

function getAppleDisplayAliasKey(monitors, usedKeys = [], serial = "", displayInfo = {}) {
    if (!monitors || typeof monitors !== "object") return undefined
    const keys = Object.keys(monitors)

    if (serial) {
        const existingStudioKey = keys.find(key => {
            const monitor = monitors[key]
            return usedKeys.indexOf(key) === -1 && monitor?.type === "studio-display" && monitor?.serial === serial
        })
        if (existingStudioKey) return existingStudioKey

        // DDC/CI runs between Apple display passes and may reset type to "none"
        // while keeping the paired serial on the monitor entry.
        const existingPairedAliasKey = keys.find(key => {
            const monitor = monitors[key]
            return usedKeys.indexOf(key) === -1 && monitor?.serial === serial && isStudioDisplayAlias(monitor)
        })
        if (existingPairedAliasKey) return existingPairedAliasKey
    }

    const preferredModelKey = keys.find(key => {
        const monitor = monitors[key]
        return usedKeys.indexOf(key) === -1 && monitor?.type !== "studio-display" && matchesExpectedAppleModel(monitor, displayInfo)
    })
    if (preferredModelKey) return preferredModelKey

    return keys.find(key => {
        const monitor = monitors[key]
        return usedKeys.indexOf(key) === -1 && isStudioDisplayAlias(monitor) && monitor?.type !== "studio-display"
    })
}

module.exports = {
    APPLE_VENDOR_ID,
    STUDIO_DISPLAY_2022_PRODUCT_ID,
    STUDIO_DISPLAY_XDR_2026_PRODUCT_ID,
    STUDIO_DISPLAY_2026_PRODUCT_ID,
    PRO_DISPLAY_XDR_PRODUCT_ID,
    APPLE_ALS_MODEL_NAMES,
    USB_CLASS_HID,
    USB_DESCRIPTOR_TYPE_HID,
    USB_DESCRIPTOR_TYPE_REPORT,
    HID_REPORT_TYPE_INPUT,
    HID_USAGE_PAGE_SENSORS,
    HID_USAGE_SENSOR_AMBIENT_LIGHT,
    HID_USAGE_SENSOR_ORIENTATION,
    HID_USAGE_SENSOR_DATA_TILT_X,
    HID_USAGE_SENSOR_DATA_TILT_Y,
    HID_USAGE_SENSOR_DATA_TILT_Z,
    HID_USAGE_SENSOR_DATA_ILLUMINANCE,
    HID_USAGE_SENSOR_DATA_COLOR_TEMP,
    HID_USAGE_SENSOR_DATA_CHROMA_X,
    HID_USAGE_SENSOR_DATA_CHROMA_Y,
    HID_USAGE_PAGE_VESA_VIRTUAL_CONTROLS,
    HID_USAGE_BRIGHTNESS,
    HID_USAGE_PAGE_PHYSICAL_INTERFACE,
    HID_USAGE_DURATION,
    APPLE_SDR_PERCEPTUAL_GAMMA,
    HID_USAGE_PAGE_APPLE_REFERENCE_MODES,
    HID_USAGE_APPLE_REF_COLLECTION,
    HID_USAGE_APPLE_REF_DEFAULT_INDEX,
    HID_USAGE_APPLE_REF_ACTIVE_INDEX,
    HID_USAGE_APPLE_REF_QUERY_INDEX,
    HID_USAGE_APPLE_REF_WRITABLE,
    HID_USAGE_APPLE_REF_VALID,
    HID_USAGE_APPLE_REF_NAME,
    HID_USAGE_APPLE_REF_DESCRIPTION,
    HID_USAGE_APPLE_REF_LUMINANCE_LEN,
    HID_USAGE_APPLE_REF_LUMINANCE_BLOB,
    HID_USAGE_APPLE_REF_COLORIMETRY_LEN,
    HID_USAGE_APPLE_REF_COLORIMETRY_BLOB,
    HID_USAGE_APPLE_REF_UUID,
    HID_USAGE_APPLE_CAPABILITIES_NITS,
    REFERENCE_MODE_MAX_SLOTS,
    REFERENCE_MODE_SWITCH_SETTLE_MS,
    BRIGHTNESS_REPORT_ID,
    BRIGHTNESS_REPORT_LENGTH,
    APPLE_DISPLAY_PROFILES,
    createAsyncMutex,
    getDeviceCacheKey,
    pruneStaleDeviceCaches,
    isWinUsbDriverMissingError,
    isLibusbTimeoutError,
    isDeviceInTimeoutCooldown,
    clearDeviceTimeoutCooldown,
    getCachedRefModeCatalog,
    setCachedRefModeCatalog,
    clearCachedRefModeCatalog,
    getAppleDisplayProfile,
    isSupportedFallbackAppleDisplay,
    isSupportedAlsAppleDisplay,
    isSupportedOrientationAppleDisplay,
    isSupportedReferenceModeAppleDisplay,
    percentToRawBrightness,
    rawBrightnessToPercent,
    isValidBrightnessRange,
    resolveEffectiveBrightnessProfile,
    buildBrightnessReport,
    parseBrightnessReport,
    hasHidClassReportDescriptor,
    getHidReportDescriptorLength,
    parseBrightnessHidDescriptor,
    hidDescriptorHasBrightnessUsage,
    decodeHidUnitExponent,
    readUnsignedBitsLE,
    parseAmbientLightHidDescriptor,
    parseAmbientLightReport,
    selectAmbientLightLux,
    parseOrientationHidDescriptor,
    parseOrientationReport,
    discoverOrientationSpec,
    readDeviceOrientation,
    readAppleOrientationBySerial,
    readAppleDisplayOrientations,
    parseReferenceModesHidDescriptor,
    parseReferenceModeCapabilitiesReport,
    buildActiveReferenceModeReport,
    buildQueryReferenceModeReport,
    parseReferenceModeReport5,
    isEmptyUnallocatedReferenceSlot,
    resolveReferenceModePreset,
    discoverReferenceModeSpec,
    readDeviceReferenceModes,
    setDeviceReferenceMode,
    findAppleUsbDeviceBySerial,
    readAppleReferenceModesBySerial,
    setAppleReferenceModeBySerial,
    discoverAndClaimBrightnessInterface,
    createFallbackAppleDisplay,
    getFallbackAppleDisplays,
    readAppleAmbientLightSensors,
    isProDisplayXDRAlias,
    isStudioDisplayAlias,
    getAppleDisplayAliasKey
}
