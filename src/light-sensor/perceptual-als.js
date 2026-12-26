"use strict";

// Perceptual Ambient Light Sensor (ALS) pipeline inspired by macOS CoreBrightness:
//   1. Weber-Fechner logarithmic lux compression (stable near 0 lux via dark-floor offset)
//   2. Asymmetric continuous-time EMA in log-lux space (faster up, slower down)
//   3. Asymmetric perceptual hysteresis deadband + multi-sample confirmation
//   4. User-agency manual bias offset (shifts the curve around manual tweaks and
//      gracefully attenuates across major ambient lighting changes)

const DEFAULT_LOG_LUX_OFFSET = 5;
const DEFAULT_TAU_UP_SEC = 5;
const DEFAULT_TAU_DOWN_SEC = 18;
const DEFAULT_DEADBAND_UP_PERCENT = 2.0;
const DEFAULT_DEADBAND_DOWN_PERCENT = 2.8;
const DEFAULT_IMMEDIATE_STEP_PERCENT = 8.0;
const DEFAULT_CONFIRM_SAMPLES = 2;
const DEFAULT_MAX_MANUAL_BIAS_PERCENT = 40;
const DEFAULT_BIAS_HOLD_LOG_LUX = 0.5;
const DEFAULT_BIAS_DECAY_SPAN_LOG_LUX = 1.0;

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function toLogLux(lux, offset = DEFAULT_LOG_LUX_OFFSET) {
    const safeLux = Number.isFinite(Number(lux)) ? Math.max(0, Number(lux)) : 0;
    return Math.log(safeLux + offset);
}

function fromLogLux(logLux, offset = DEFAULT_LOG_LUX_OFFSET) {
    return Math.max(0, Math.exp(logLux) - offset);
}

/**
 * Compresses ambient lux logarithmically onto [0, 100] perceptual percent.
 */
function luxToPerceptualPercent(lux, minLux = 5, maxLux = 250, offset = DEFAULT_LOG_LUX_OFFSET) {
    const lo = Math.max(0, Number(minLux) || 0);
    const hi = Math.max(0, Number(maxLux) || 0);
    if (hi <= lo) return 0;

    const minLog = Math.log(lo + offset);
    const maxLog = Math.log(hi + offset);
    const span = maxLog - minLog;
    if (span <= 0) return 0;

    const currentLog = toLogLux(lux, offset);
    const normalized = clamp((currentLog - minLog) / span, 0, 1);
    return normalized * 100;
}

/**
 * Stateful perceptual ALS filter & per-monitor hysteresis/bias controller.
 */
class PerceptualAlsController {
    constructor(options = {}) {
        this.logLuxOffset = options.logLuxOffset ?? DEFAULT_LOG_LUX_OFFSET;
        this.tauUpSec = options.tauUpSec ?? DEFAULT_TAU_UP_SEC;
        this.tauDownSec = options.tauDownSec ?? DEFAULT_TAU_DOWN_SEC;
        this.deadbandUpPercent = options.deadbandUpPercent ?? DEFAULT_DEADBAND_UP_PERCENT;
        this.deadbandDownPercent = options.deadbandDownPercent ?? DEFAULT_DEADBAND_DOWN_PERCENT;
        this.immediateStepPercent = options.immediateStepPercent ?? DEFAULT_IMMEDIATE_STEP_PERCENT;
        this.confirmSamples = options.confirmSamples ?? DEFAULT_CONFIRM_SAMPLES;
        this.maxManualBiasPercent = options.maxManualBiasPercent ?? DEFAULT_MAX_MANUAL_BIAS_PERCENT;
        this.biasHoldLogLux = options.biasHoldLogLux ?? DEFAULT_BIAS_HOLD_LOG_LUX;
        this.biasDecaySpanLogLux = options.biasDecaySpanLogLux ?? DEFAULT_BIAS_DECAY_SPAN_LOG_LUX;

        this.filteredLogLux = null;
        this.lastSampleMs = null;
        this.monitorStates = new Map();
    }

    reset() {
        this.filteredLogLux = null;
        this.lastSampleMs = null;
        this.monitorStates.clear();
    }

    resetMonitor(monitorKey) {
        this.monitorStates.delete(monitorKey);
    }

    getFilteredLux() {
        if (this.filteredLogLux === null) return null;
        return fromLogLux(this.filteredLogLux, this.logLuxOffset);
    }

    /**
     * Feeds a raw ambient lux reading through the asymmetric log-lux EMA.
     * Returns the filtered lux value.
     */
    updateAmbientLux(rawLux, nowMs = Date.now()) {
        const numeric = Number(rawLux);
        if (!Number.isFinite(numeric) || numeric < 0) {
            return this.getFilteredLux();
        }

        const sampleLog = toLogLux(numeric, this.logLuxOffset);
        if (this.filteredLogLux === null || this.lastSampleMs === null) {
            this.filteredLogLux = sampleLog;
            this.lastSampleMs = nowMs;
            return fromLogLux(this.filteredLogLux, this.logLuxOffset);
        }

        const dtSec = clamp((nowMs - this.lastSampleMs) / 1000, 0.25, 60);
        this.lastSampleMs = nowMs;

        const rising = sampleLog > this.filteredLogLux;
        const tau = rising ? this.tauUpSec : this.tauDownSec;
        const alpha = 1 - Math.exp(-dtSec / Math.max(0.1, tau));
        this.filteredLogLux = this.filteredLogLux + alpha * (sampleLog - this.filteredLogLux);
        return fromLogLux(this.filteredLogLux, this.logLuxOffset);
    }

    _getOrCreateMonitorState(monitorKey) {
        let state = this.monitorStates.get(monitorKey);
        if (!state) {
            state = {
                lastCommittedTarget: null,
                pendingDirection: 0,
                pendingCount: 0,
                manualBias: 0,
                biasAnchorLogLux: null
            };
            this.monitorStates.set(monitorKey, state);
        }
        return state;
    }

    /**
     * Computes the effective manual bias at the current filtered ambient light,
     * keeping full preference near the anchor lux and decaying smoothly across
     * large ambient lighting shifts (e.g., daytime to night).
     */
    getEffectiveManualBias(monitorKey) {
        const state = this.monitorStates.get(monitorKey);
        if (!state || !state.manualBias || state.biasAnchorLogLux === null || this.filteredLogLux === null) {
            return 0;
        }
        const drift = Math.abs(this.filteredLogLux - state.biasAnchorLogLux);
        if (drift <= this.biasHoldLogLux) {
            return state.manualBias;
        }
        const decayProgress = clamp((drift - this.biasHoldLogLux) / Math.max(0.01, this.biasDecaySpanLogLux), 0, 1);
        return state.manualBias * (1 - decayProgress);
    }

    /**
     * Records a manual user adjustment (hotkey, knob, or slider) so ALS biases
     * its curve around the user's preference instead of overwriting it on the next poll.
     */
    recordManualAdjustment(monitorKey, userTarget, baselineTarget, maxAllowedTarget = 100) {
        if (!monitorKey || !Number.isFinite(Number(userTarget)) || !Number.isFinite(Number(baselineTarget))) {
            return;
        }
        const state = this._getOrCreateMonitorState(monitorKey);
        const clampedUser = clamp(Number(userTarget), 0, maxAllowedTarget);
        const rawBias = clampedUser - Number(baselineTarget);
        state.manualBias = clamp(rawBias, -this.maxManualBiasPercent, this.maxManualBiasPercent);
        state.biasAnchorLogLux = this.filteredLogLux;
        state.lastCommittedTarget = clampedUser;
        state.pendingDirection = 0;
        state.pendingCount = 0;
    }

    /**
     * Evaluates whether a monitor should transition to a new brightness target.
     * Returns an integer target level (0..maxAllowedTarget) or null if inside deadband.
     */
    evaluateMonitorTarget(monitorKey, baselineTarget, maxAllowedTarget = 100, options = {}) {
        if (!Number.isFinite(Number(baselineTarget))) {
            this.monitorStates.delete(monitorKey);
            return null;
        }

        const state = this._getOrCreateMonitorState(monitorKey);
        const bias = this.getEffectiveManualBias(monitorKey);
        const desired = clamp(Number(baselineTarget) + bias, 0, maxAllowedTarget);

        // Scale deadband proportionally when the monitor's ALS ceiling is < 100 (e.g., 0..60% XDR slider)
        const scale = Math.max(0.2, maxAllowedTarget / 100);
        const deadbandUp = this.deadbandUpPercent * scale;
        const deadbandDown = this.deadbandDownPercent * scale;
        const immediateStep = this.immediateStepPercent * scale;

        if (options.forceImmediate || state.lastCommittedTarget === null) {
            const committed = Math.round(desired);
            state.lastCommittedTarget = committed;
            state.pendingDirection = 0;
            state.pendingCount = 0;
            return committed;
        }

        const delta = desired - state.lastCommittedTarget;
        const direction = delta > 0 ? 1 : (delta < 0 ? -1 : 0);
        const threshold = direction > 0 ? deadbandUp : deadbandDown;

        if (direction === 0 || Math.abs(delta) < threshold) {
            state.pendingDirection = 0;
            state.pendingCount = 0;
            return null;
        }

        if (Math.abs(delta) >= immediateStep) {
            const committed = Math.round(desired);
            state.lastCommittedTarget = committed;
            state.pendingDirection = 0;
            state.pendingCount = 0;
            return committed;
        }

        if (state.pendingDirection === direction) {
            state.pendingCount++;
        } else {
            state.pendingDirection = direction;
            state.pendingCount = 1;
        }

        if (state.pendingCount < this.confirmSamples) {
            return null;
        }

        const committed = Math.round(desired);
        state.lastCommittedTarget = committed;
        state.pendingDirection = 0;
        state.pendingCount = 0;
        return committed;
    }
}

module.exports = {
    DEFAULT_LOG_LUX_OFFSET,
    DEFAULT_TAU_UP_SEC,
    DEFAULT_TAU_DOWN_SEC,
    DEFAULT_DEADBAND_UP_PERCENT,
    DEFAULT_DEADBAND_DOWN_PERCENT,
    DEFAULT_IMMEDIATE_STEP_PERCENT,
    DEFAULT_CONFIRM_SAMPLES,
    DEFAULT_MAX_MANUAL_BIAS_PERCENT,
    DEFAULT_BIAS_HOLD_LOG_LUX,
    DEFAULT_BIAS_DECAY_SPAN_LOG_LUX,
    toLogLux,
    fromLogLux,
    luxToPerceptualPercent,
    PerceptualAlsController
};
