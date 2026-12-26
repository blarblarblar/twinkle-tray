const {
    XDR_SDR_BREAKPOINT_PERCENT,
    XDR_SDR_MAX_NITS,
    isXdrEnabledForMonitor
} = require('../xdr-utils');
const { luxToPerceptualPercent } = require('./perceptual-als');

function getBrightnessFromLux(lux, minLux = 5, maxLux = 250, options = {}) {
    const span = maxLux - minLux;
    if (span <= 0) {
        return 0;
    }
    const raw = options?.perceptual
        ? luxToPerceptualPercent(lux, minLux, maxLux)
        : Math.max(0, Math.min(100, ((lux - minLux) / span) * 100));
    return options?.continuous ? raw : Math.round(raw);
}

function getLightSensorMaxTargetForMonitor(monitor, appSettings = null) {
    const xdrPrimary = Boolean(
        monitor?.hdr === "active" &&
        appSettings?.sdrAsMainSliderDisplays?.[monitor?.key] &&
        isXdrEnabledForMonitor(monitor, appSettings)
    );
    return xdrPrimary ? XDR_SDR_BREAKPOINT_PERCENT : 100;
}

// Compute the target slider level for a monitor from ambient lux.
// When XDR Brightness (>480 nits) is enabled on a display's primary HDR/SDR slider,
// ambient light maps across the safe 0..60% (80..480 nit) SDR ceiling—matching macOS
// Auto-Brightness—and skips auto-adjusting while the user has manually boosted >480 nits.
function getLightSensorBrightnessForMonitor(lux, monitor, monitorSetting, appSettings = null, options = {}) {
    const { minLux = 5, maxLux = 250 } = monitorSetting || {};
    if (maxLux - minLux <= 0) {
        return null;
    }

    // Pause automatic brightness adjustments when an Apple Reference Mode locks
    // hardware luminance in SDR mode (unless explicitly disabled in settings).
    if (
        monitor?.type === "studio-display" &&
        monitor?.hdr !== "active" &&
        monitor?.referenceModes?.activePreset?.brightnessLocked &&
        appSettings?.pauseLightSensorInLockedReferenceMode !== false
    ) {
        return null;
    }

    const rawPercent = getBrightnessFromLux(lux, minLux, maxLux, {
        perceptual: Boolean(options?.perceptual),
        continuous: true
    });
    const xdrPrimary = Boolean(
        monitor?.hdr === "active" &&
        appSettings?.sdrAsMainSliderDisplays?.[monitor?.key] &&
        isXdrEnabledForMonitor(monitor, appSettings)
    );

    if (xdrPrimary) {
        if (
            !options?.ignoreXdrBoostPause &&
            (Number(monitor?.sdrNits) > XDR_SDR_MAX_NITS ||
            Number(monitor?.sdrLevel) > XDR_SDR_BREAKPOINT_PERCENT)
        ) {
            return null;
        }
        const scaled = (rawPercent / 100) * XDR_SDR_BREAKPOINT_PERCENT;
        return options?.continuous ? scaled : Math.round(scaled);
    }

    return options?.continuous ? rawPercent : Math.round(rawPercent);
}

function applyMonitorBrightnessFromLux(lux, monitors, monitorSettings, updateBrightnessThrottle, appSettings = null, options = {}) {
    for (const [key, monitor] of Object.entries(monitors ?? {})) {
        const monitorSetting = monitorSettings[key];

        if (!monitorSetting?.enabled) {
            continue;
        }

        const brightness = getLightSensorBrightnessForMonitor(lux, monitor, monitorSetting, appSettings, options);
        if (brightness === null) {
            continue;
        }

        updateBrightnessThrottle(monitor.id, brightness, true, false, "brightness", false, "als");
    }
}

module.exports = {
    applyMonitorBrightnessFromLux,
    getBrightnessFromLux,
    getLightSensorMaxTargetForMonitor,
    getLightSensorBrightnessForMonitor
};