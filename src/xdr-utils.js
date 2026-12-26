"use strict";

// Shared XDR Brightness constants and slider <-> nits conversion helpers.
// Used by Monitors.js (worker), electron.js (main), and React components (UI).

const XDR_MIN_NITS = 80
const XDR_SDR_MAX_NITS = 480
const XDR_CONFIG_MIN_NITS = 520
const XDR_CONFIG_MAX_NITS = 1000
const XDR_RECOMMENDED_MAX_NITS = 750
const XDR_DEFAULT_MAX_NITS = XDR_RECOMMENDED_MAX_NITS

// Piecewise linear slider mapping when XDR Brightness is enabled:
//   0% .. 60%  ->  80 .. 480 nits (standard Windows HDR SDR range)
//  60% .. 100% -> 480 .. maxNits  (XDR Boost range via DwmpSDRToHDRBoost)
const XDR_SDR_BREAKPOINT_PERCENT = 60

// Empirically verified on Apple Pro Display XDR (Windows 11, Light & Dark Mode):
//   - Fast drops >= -233 nits/s, rapid upward bursts (+400 nits/s via rotary knob),
//     and rapid multi-reversal scrubbing in bright Light Mode can trigger a
//     Pro Display XDR TCON/USB surprise removal (Kernel-PnP Event 1010).
//   - Conservative bidirectional rates (+90 nits/s up, -65 nits/s down) with a
//     400 ms direction-reversal hold enforce a wide safety margin even under rapid
//     back-and-forth hotkey/knob oscillation on bright full-screen Light Mode content.
const XDR_SAFE_DOWN_SLEW_NITS_PER_SEC = 65
const XDR_UP_SLEW_NITS_PER_SEC = 90
const XDR_SLEW_TICK_MS = 33
// Hold when reversing direction while > 480 nits so rapidly scrubbing a slider
// or hotkeys back and forth cannot oscillate the Pro Display XDR backlight power rail.
const XDR_REVERSAL_HOLD_MS = 400
// Guard window after XDR activity during which Apple USB HID polling (ALS / brightness)
// is paused so USB control transfers never collide with high-power backlight transitions.
const XDR_USB_SETTLE_MS = 2500

// Smooth DWM slewing parameters for standard Windows HDR SDR range (80..480 nits):
//   - "als": gentle organic glide (~2.2 s nominal, asymmetric up/down bounds)
//   - "manual": crisp, responsive ease (~220 ms for hotkey/knob steps)
const HDR_ALS_TARGET_DURATION_SEC = 2.2
const HDR_ALS_MIN_SLEW_NITS_PER_SEC = 24
const HDR_ALS_MAX_UP_SLEW_NITS_PER_SEC = 80
const HDR_ALS_MAX_DOWN_SLEW_NITS_PER_SEC = 55
const HDR_MANUAL_TARGET_DURATION_SEC = 0.22
const HDR_MANUAL_MIN_SLEW_NITS_PER_SEC = 140
const HDR_MANUAL_MAX_SLEW_NITS_PER_SEC = 1200

function isPerceptualCurveEnabled(settings) {
    if (!settings || typeof settings !== "object") return false
    return settings.perceptualBrightnessCurve !== false
}

function clampXdrMaxNits(value) {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return XDR_DEFAULT_MAX_NITS
    return Math.min(XDR_CONFIG_MAX_NITS, Math.max(XDR_CONFIG_MIN_NITS, Math.round(parsed)))
}

function getXdrMaxNitsForMonitor(monitor, settings) {
    const configured = settings?.xdrBrightnessMaxNits?.[monitor?.key]
    if (configured !== undefined && configured !== null && configured !== "") {
        return clampXdrMaxNits(configured)
    }
    return XDR_DEFAULT_MAX_NITS
}

function isXdrEnabledForMonitor(monitor, settings) {
    if (!monitor || !settings) return false
    if (settings.disableHDR) return false
    if (!settings.xdrBrightnessDisplays?.[monitor.key]) return false
    if (monitor.hdr !== "active") return false
    if (monitor.xdrBoostSupported === false) return false
    return true
}

function sdrLevelToNits(level, xdrEnabled = false, maxNits = XDR_DEFAULT_MAX_NITS, perceptual = false) {
    const clampedLevel = Math.min(100, Math.max(0, Number(level) || 0))
    if (!xdrEnabled) {
        const t = clampedLevel * 0.01
        if (perceptual) {
            return XDR_MIN_NITS * Math.pow(XDR_SDR_MAX_NITS / XDR_MIN_NITS, t)
        }
        return XDR_MIN_NITS + (t * (XDR_SDR_MAX_NITS - XDR_MIN_NITS))
    }

    const effectiveMax = clampXdrMaxNits(maxNits)
    if (clampedLevel <= XDR_SDR_BREAKPOINT_PERCENT) {
        const t = clampedLevel / XDR_SDR_BREAKPOINT_PERCENT
        if (perceptual) {
            return XDR_MIN_NITS * Math.pow(XDR_SDR_MAX_NITS / XDR_MIN_NITS, t)
        }
        return XDR_MIN_NITS + t * (XDR_SDR_MAX_NITS - XDR_MIN_NITS)
    }

    const xdrFraction = (clampedLevel - XDR_SDR_BREAKPOINT_PERCENT) / (100 - XDR_SDR_BREAKPOINT_PERCENT)
    if (perceptual) {
        return XDR_SDR_MAX_NITS * Math.pow(effectiveMax / XDR_SDR_MAX_NITS, xdrFraction)
    }
    return XDR_SDR_MAX_NITS + xdrFraction * (effectiveMax - XDR_SDR_MAX_NITS)
}

function nitsToSdrLevel(nits, xdrEnabled = false, maxNits = XDR_DEFAULT_MAX_NITS, perceptual = false) {
    const parsed = Number(nits)
    if (!Number.isFinite(parsed)) return 0

    if (!xdrEnabled) {
        const clamped = Math.min(XDR_SDR_MAX_NITS, Math.max(XDR_MIN_NITS, parsed))
        if (perceptual) {
            return Math.round((Math.log(clamped / XDR_MIN_NITS) / Math.log(XDR_SDR_MAX_NITS / XDR_MIN_NITS)) * 100)
        }
        return Math.round(((clamped - XDR_MIN_NITS) / (XDR_SDR_MAX_NITS - XDR_MIN_NITS)) * 100)
    }

    const effectiveMax = clampXdrMaxNits(maxNits)
    const clamped = Math.min(effectiveMax, Math.max(XDR_MIN_NITS, parsed))
    if (clamped <= XDR_SDR_MAX_NITS) {
        if (perceptual) {
            return Math.round((Math.log(clamped / XDR_MIN_NITS) / Math.log(XDR_SDR_MAX_NITS / XDR_MIN_NITS)) * XDR_SDR_BREAKPOINT_PERCENT)
        }
        return Math.round(((clamped - XDR_MIN_NITS) / (XDR_SDR_MAX_NITS - XDR_MIN_NITS)) * XDR_SDR_BREAKPOINT_PERCENT)
    }

    if (perceptual) {
        const xdrFraction = Math.log(clamped / XDR_SDR_MAX_NITS) / Math.log(effectiveMax / XDR_SDR_MAX_NITS)
        return Math.round(XDR_SDR_BREAKPOINT_PERCENT + xdrFraction * (100 - XDR_SDR_BREAKPOINT_PERCENT))
    }
    const xdrFraction = (clamped - XDR_SDR_MAX_NITS) / (effectiveMax - XDR_SDR_MAX_NITS)
    return Math.round(XDR_SDR_BREAKPOINT_PERCENT + xdrFraction * (100 - XDR_SDR_BREAKPOINT_PERCENT))
}

module.exports = {
    XDR_MIN_NITS,
    XDR_SDR_MAX_NITS,
    XDR_CONFIG_MIN_NITS,
    XDR_CONFIG_MAX_NITS,
    XDR_RECOMMENDED_MAX_NITS,
    XDR_DEFAULT_MAX_NITS,
    XDR_SDR_BREAKPOINT_PERCENT,
    XDR_SAFE_DOWN_SLEW_NITS_PER_SEC,
    XDR_UP_SLEW_NITS_PER_SEC,
    XDR_SLEW_TICK_MS,
    XDR_REVERSAL_HOLD_MS,
    XDR_USB_SETTLE_MS,
    HDR_ALS_TARGET_DURATION_SEC,
    HDR_ALS_MIN_SLEW_NITS_PER_SEC,
    HDR_ALS_MAX_UP_SLEW_NITS_PER_SEC,
    HDR_ALS_MAX_DOWN_SLEW_NITS_PER_SEC,
    HDR_MANUAL_TARGET_DURATION_SEC,
    HDR_MANUAL_MIN_SLEW_NITS_PER_SEC,
    HDR_MANUAL_MAX_SLEW_NITS_PER_SEC,
    isPerceptualCurveEnabled,
    clampXdrMaxNits,
    getXdrMaxNitsForMonitor,
    isXdrEnabledForMonitor,
    sdrLevelToNits,
    nitsToSdrLevel
}
