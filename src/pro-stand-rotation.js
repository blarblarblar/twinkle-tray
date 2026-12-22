"use strict";

// Shared Pro Stand Auto-Rotation constants, orientation classification,
// hysteresis/debounce state machine, and Win32 mode swap helpers.
// Used by Monitors.js (worker), electron.js (main), and React components (UI).

const DMDO_DEFAULT = 0; // Landscape (0° natural)
const DMDO_90 = 1;      // Portrait (clockwise mount / inverted portrait)
const DMDO_180 = 2;     // Landscape (flipped, 180°)
const DMDO_270 = 3;     // Portrait (flipped in Win32 — upright for 90° CCW Apple Pro Stand & standard VESA mounts)

const VALID_ORIENTATIONS = new Set([DMDO_DEFAULT, DMDO_90, DMDO_180, DMDO_270]);

// Empirically verified on Apple Pro Display XDR (PID 0x9243, HID iface 3, Usage 0x008A, Windows 11):
//   - Landscape upright:            hex 0100000000 -> tiltX=0°, tiltY=0°,  tiltZ=0° -> DMDO_DEFAULT (0)
//   - Portrait (90° CCW Pro Stand): hex 0100b40000 -> tiltX=0°, tiltY=90°, tiltZ=0° -> DMDO_270 (3) upright
//   - Portrait (90° CW VESA arm):   hex 0100b40000 -> tiltY=90° (firmware reports unsigned 0°/90°) -> DMDO_90 (1) via invertPortrait
// Firmware quantizes tiltY into discrete 0°/90° steps, and we still enforce angular deadband
// hysteresis + sustained hold debounce so desk bumps or mid-rotation jitter never
// cause accidental flips.
const DEFAULT_ORIENTATION_AXIS = "tiltY";
const DEFAULT_ENTER_TOLERANCE_DEG = 20;
const DEFAULT_EXIT_TOLERANCE_DEG = 35;
const DEFAULT_HOLD_DURATION_MS = 1500;
const DEFAULT_MIN_CONFIRMING_SAMPLES = 2;
const DEFAULT_COOLDOWN_MS = 3000;
const DEFAULT_IDLE_POLL_MS = 1000;
const DEFAULT_PENDING_POLL_MS = 350;
const DEFAULT_POST_ROTATE_USB_SETTLE_MS = 3000;

function normalizeAngleDegrees(angle) {
    const numeric = Number(angle);
    if (!Number.isFinite(numeric)) return null;
    const mod = ((numeric % 360) + 360) % 360;
    return mod === 360 ? 0 : mod;
}

function angularDistanceDegrees(a, b) {
    const na = normalizeAngleDegrees(a);
    const nb = normalizeAngleDegrees(b);
    if (na === null || nb === null) return Infinity;
    const diff = Math.abs(na - nb);
    return diff > 180 ? 360 - diff : diff;
}

function extractRollAngle(reading, axis = DEFAULT_ORIENTATION_AXIS) {
    if (!reading || typeof reading !== "object") return null;
    if (typeof reading[axis] === "number" && Number.isFinite(reading[axis])) {
        return normalizeAngleDegrees(reading[axis]);
    }
    // Graceful fallback if only another tilt axis is populated in a synthetic/future descriptor
    for (const fallback of ["tiltY", "tiltZ", "tiltX"]) {
        if (typeof reading[fallback] === "number" && Number.isFinite(reading[fallback])) {
            return normalizeAngleDegrees(reading[fallback]);
        }
    }
    return null;
}

function orientationToCenterAngle(orientation, invertPortrait = false) {
    switch (orientation) {
        case DMDO_DEFAULT: return 0;
        case DMDO_270: return invertPortrait ? 270 : 90;
        case DMDO_180: return 180;
        case DMDO_90: return invertPortrait ? 90 : 270;
        default: return null;
    }
}

function getOrientationLabel(orientation) {
    switch (orientation) {
        case DMDO_DEFAULT: return "Landscape";
        case DMDO_90: return "Portrait";
        case DMDO_180: return "Landscape (Flipped)";
        case DMDO_270: return "Portrait (Flipped)";
        default: return "Unknown";
    }
}

function isPortraitOrientation(orientation) {
    return orientation === DMDO_90 || orientation === DMDO_270;
}

function orientationSwapRequired(fromOrientation, toOrientation) {
    if (!VALID_ORIENTATIONS.has(fromOrientation) || !VALID_ORIENTATIONS.has(toOrientation)) {
        return false;
    }
    return (fromOrientation % 2) !== (toOrientation % 2);
}

function computeRotatedDisplayMode(currentMode, targetOrientation) {
    if (!currentMode || !VALID_ORIENTATIONS.has(targetOrientation)) {
        return null;
    }
    const currentOrientation = VALID_ORIENTATIONS.has(currentMode.orientation)
        ? currentMode.orientation
        : DMDO_DEFAULT;
    const width = Number(currentMode.width);
    const height = Number(currentMode.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return null;
    }
    if (currentOrientation === targetOrientation) {
        return {
            unchanged: true,
            orientation: currentOrientation,
            width,
            height,
            frequency: currentMode.frequency,
            bitsPerPel: currentMode.bitsPerPel
        };
    }
    const swap = orientationSwapRequired(currentOrientation, targetOrientation);
    return {
        unchanged: false,
        orientation: targetOrientation,
        width: swap ? height : width,
        height: swap ? width : height,
        frequency: currentMode.frequency,
        bitsPerPel: currentMode.bitsPerPel
    };
}

function classifyOrientationAngle(angle, currentOrientation = DMDO_DEFAULT, options = {}) {
    const normalized = normalizeAngleDegrees(angle);
    if (normalized === null) return null;

    const enterTol = Number.isFinite(options.enterToleranceDeg)
        ? options.enterToleranceDeg
        : DEFAULT_ENTER_TOLERANCE_DEG;
    const exitTol = Number.isFinite(options.exitToleranceDeg)
        ? Math.max(enterTol, options.exitToleranceDeg)
        : DEFAULT_EXIT_TOLERANCE_DEG;
    const allowUpsideDown = Boolean(options.allowUpsideDown);
    const invertPortrait = Boolean(options.invertPortrait);

    // Stay latched in the current orientation until the angle exits the wider hysteresis band.
    if (VALID_ORIENTATIONS.has(currentOrientation)) {
        const currentCenter = orientationToCenterAngle(currentOrientation, invertPortrait);
        if (currentCenter !== null && angularDistanceDegrees(normalized, currentCenter) <= exitTol) {
            return currentOrientation;
        }
    }

    const candidates = [
        { orientation: DMDO_DEFAULT, center: 0 },
        { orientation: invertPortrait ? DMDO_90 : DMDO_270, center: 90 },
        { orientation: invertPortrait ? DMDO_270 : DMDO_90, center: 270 }
    ];
    if (allowUpsideDown) {
        candidates.push({ orientation: DMDO_180, center: 180 });
    }

    let best = null;
    let bestDist = Infinity;
    for (const candidate of candidates) {
        const dist = angularDistanceDegrees(normalized, candidate.center);
        if (dist <= enterTol && dist < bestDist) {
            best = candidate.orientation;
            bestDist = dist;
        }
    }

    if (best !== null) return best;

    // Inside deadband (e.g. mid-rotation 45°): hold current orientation steady.
    return VALID_ORIENTATIONS.has(currentOrientation) ? currentOrientation : null;
}

function isAutoRotateEnabledForMonitor(monitor, settings) {
    if (!monitor || !settings) return false;
    if (monitor.type !== "studio-display") return false;
    if (!monitor.orientationSupported) return false;
    return Boolean(settings.appleAutoRotateDisplays?.[monitor.key]);
}

function hasAnyAutoRotateEnabled(monitors, settings) {
    if (!monitors || !settings?.appleAutoRotateDisplays) return false;
    for (const key in monitors) {
        if (isAutoRotateEnabledForMonitor(monitors[key], settings)) {
            return true;
        }
    }
    return false;
}

function createProStandRotationController(options = {}) {
    const axis = options.axis || DEFAULT_ORIENTATION_AXIS;
    const enterToleranceDeg = Number.isFinite(options.enterToleranceDeg)
        ? options.enterToleranceDeg
        : DEFAULT_ENTER_TOLERANCE_DEG;
    const exitToleranceDeg = Number.isFinite(options.exitToleranceDeg)
        ? options.exitToleranceDeg
        : DEFAULT_EXIT_TOLERANCE_DEG;
    const holdDurationMs = Number.isFinite(options.holdDurationMs)
        ? Math.max(0, options.holdDurationMs)
        : DEFAULT_HOLD_DURATION_MS;
    const minConfirmingSamples = Number.isInteger(options.minConfirmingSamples) && options.minConfirmingSamples >= 1
        ? options.minConfirmingSamples
        : DEFAULT_MIN_CONFIRMING_SAMPLES;
    const cooldownMs = Number.isFinite(options.cooldownMs)
        ? Math.max(0, options.cooldownMs)
        : DEFAULT_COOLDOWN_MS;
    const allowUpsideDown = Boolean(options.allowUpsideDown);
    let invertPortrait = Boolean(options.invertPortrait);

    let currentOrientation = VALID_ORIENTATIONS.has(options.initialOrientation)
        ? options.initialOrientation
        : null;
    let pendingTarget = null;
    let pendingSinceMs = 0;
    let pendingSamples = 0;
    let cooldownUntilMs = 0;
    let lastAngle = null;

    function clearPending() {
        pendingTarget = null;
        pendingSinceMs = 0;
        pendingSamples = 0;
    }

    function update(reading, osOrientation = null, now = Date.now()) {
        if (VALID_ORIENTATIONS.has(osOrientation)) {
            currentOrientation = osOrientation;
        }

        const angle = extractRollAngle(reading, axis);
        if (angle === null) {
            return {
                action: "ignore",
                reason: "invalid-reading",
                angle: null,
                currentOrientation
            };
        }
        lastAngle = angle;

        const referenceOrientation = VALID_ORIENTATIONS.has(currentOrientation)
            ? currentOrientation
            : DMDO_DEFAULT;
        const classified = classifyOrientationAngle(angle, referenceOrientation, {
            enterToleranceDeg,
            exitToleranceDeg,
            allowUpsideDown,
            invertPortrait
        });

        if (classified === null) {
            return {
                action: "hold",
                reason: "deadband",
                angle,
                currentOrientation: referenceOrientation
            };
        }

        if (currentOrientation === null) {
            currentOrientation = classified;
            clearPending();
            return {
                action: "initialized",
                angle,
                currentOrientation
            };
        }

        if (classified === currentOrientation) {
            clearPending();
            return {
                action: "steady",
                angle,
                currentOrientation
            };
        }

        if (now < cooldownUntilMs) {
            clearPending();
            return {
                action: "cooldown",
                angle,
                currentOrientation,
                targetOrientation: classified,
                cooldownRemainingMs: cooldownUntilMs - now
            };
        }

        if (pendingTarget !== classified) {
            pendingTarget = classified;
            pendingSinceMs = now;
            pendingSamples = 1;
        } else {
            pendingSamples++;
        }

        const heldMs = now - pendingSinceMs;
        if (pendingSamples >= minConfirmingSamples && heldMs >= holdDurationMs) {
            const fromOrientation = currentOrientation;
            const targetOrientation = pendingTarget;
            clearPending();
            cooldownUntilMs = now + cooldownMs;
            return {
                action: "rotate",
                angle,
                fromOrientation,
                targetOrientation,
                heldMs
            };
        }

        return {
            action: "pending",
            angle,
            currentOrientation,
            targetOrientation: pendingTarget,
            pendingSamples,
            heldMs,
            remainingMs: Math.max(0, holdDurationMs - heldMs)
        };
    }

    function markRotationApplied(orientation, now = Date.now()) {
        if (VALID_ORIENTATIONS.has(orientation)) {
            currentOrientation = orientation;
        }
        clearPending();
        cooldownUntilMs = Math.max(cooldownUntilMs, now + cooldownMs);
    }

    function markRotationFailed(now = Date.now()) {
        clearPending();
        cooldownUntilMs = Math.max(cooldownUntilMs, now + cooldownMs);
    }

    function setInvertPortrait(nextInvert) {
        const next = Boolean(nextInvert);
        if (next !== invertPortrait) {
            invertPortrait = next;
            clearPending();
        }
    }

    function reset(orientation = null) {
        currentOrientation = VALID_ORIENTATIONS.has(orientation) ? orientation : null;
        clearPending();
        cooldownUntilMs = 0;
        lastAngle = null;
    }

    function getState() {
        return {
            currentOrientation,
            pendingTarget,
            pendingSinceMs,
            pendingSamples,
            cooldownUntilMs,
            lastAngle,
            invertPortrait
        };
    }

    function hasPendingCandidate() {
        return pendingTarget !== null;
    }

    return {
        update,
        markRotationApplied,
        markRotationFailed,
        setInvertPortrait,
        reset,
        getState,
        hasPendingCandidate
    };
}

module.exports = {
    DMDO_DEFAULT,
    DMDO_90,
    DMDO_180,
    DMDO_270,
    DEFAULT_ORIENTATION_AXIS,
    DEFAULT_ENTER_TOLERANCE_DEG,
    DEFAULT_EXIT_TOLERANCE_DEG,
    DEFAULT_HOLD_DURATION_MS,
    DEFAULT_MIN_CONFIRMING_SAMPLES,
    DEFAULT_COOLDOWN_MS,
    DEFAULT_IDLE_POLL_MS,
    DEFAULT_PENDING_POLL_MS,
    DEFAULT_POST_ROTATE_USB_SETTLE_MS,
    normalizeAngleDegrees,
    angularDistanceDegrees,
    extractRollAngle,
    orientationToCenterAngle,
    getOrientationLabel,
    isPortraitOrientation,
    orientationSwapRequired,
    computeRotatedDisplayMode,
    classifyOrientationAngle,
    isAutoRotateEnabledForMonitor,
    hasAnyAutoRotateEnabled,
    createProStandRotationController
};
