const {
  getLightSensorBrightnessForMonitor,
  getLightSensorMaxTargetForMonitor
} = require('../light-sensor.utilts');
const { PerceptualAlsController } = require('../perceptual-als');
const { selectAmbientLightLux } = require('../../apple-display-utils');

const VALID_SENSOR_MODES = ['max', 'front', 'rear', 'average'];

class AppleDisplayLightSensor {
  constructor() {
    this.name = 'apple';
    this.settings = null;
    this.monitors = null;
    this.sendToAllWindows = null;
    this.updateBrightnessThrottle = null;
    this.readSensorsFn = null;
    this.getAppSettings = null;
    this.interval = null;
    this.activePollingSeconds = null;
    this.paused = false;
    this.isPolling = false;
    this.pollGeneration = 0;
    this.sensorsAvailable = [];
    this.currentLux = null;
    this.filteredLux = null;
    this.lastAppliedByMonitor = new Map();
    this.perceptualController = new PerceptualAlsController();
  }

  initialize(settings, monitors, sendToAllWindows, updateBrightnessThrottle) {
    this.settings = settings;
    this.monitors = monitors;
    this.sendToAllWindows = sendToAllWindows;
    this.updateBrightnessThrottle = updateBrightnessThrottle;
  }

  setReader(readSensorsFn) {
    this.readSensorsFn = readSensorsFn;
  }

  setAppSettingsGetter(getterFn) {
    this.getAppSettings = typeof getterFn === 'function' ? getterFn : null;
  }

  getSensorMode() {
    const mode = this.settings?.sensors?.apple?.sensorMode;
    return VALID_SENSOR_MODES.includes(mode) ? mode : 'max';
  }

  isPerceptualSmoothingEnabled() {
    return this.settings?.perceptualSmoothing === true;
  }

  recordManualBrightness(monitor, userLevel) {
    if (!monitor?.key || !this.settings?.enabled || !this.isPerceptualSmoothingEnabled()) return;
    const monitorSetting = this.settings?.monitorSettings?.[monitor.key];
    if (!monitorSetting?.enabled) return;

    const effectiveLux = this.filteredLux !== null ? this.filteredLux : this.currentLux;
    if (effectiveLux === null) return;

    const appSettings = this.getAppSettings ? this.getAppSettings() : null;
    const maxTarget = getLightSensorMaxTargetForMonitor(monitor, appSettings);
    const numericLevel = Number(userLevel);
    if (!Number.isFinite(numericLevel)) return;

    // Above the ALS ceiling (e.g., manual XDR Boost > 60%), let existing XDR pause handle it
    if (numericLevel > maxTarget) {
      return;
    }

    const baseline = getLightSensorBrightnessForMonitor(
      effectiveLux,
      monitor,
      monitorSetting,
      appSettings,
      { perceptual: true, continuous: true, ignoreXdrBoostPause: true }
    );
    if (baseline === null) return;

    this.perceptualController.recordManualAdjustment(monitor.key, numericLevel, baseline, maxTarget);
    this.lastAppliedByMonitor.set(monitor.key, Math.round(numericLevel));
  }

  async reconnect() {
    this.paused = false;
    await this.disconnect();
    await this.connect();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.pollGeneration++;
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.isPolling = false;
    this.perceptualController.reset();
    this.filteredLux = null;
    this.lastAppliedByMonitor.clear();
  }

  async resume() {
    if (!this.paused) return;
    this.paused = false;
    if (this.settings?.enabled) {
      await this.connect();
    }
  }

  async changeSettings(settings) {
    this.settings = settings;
    this.lastAppliedByMonitor.clear();
    this.perceptualController.reset();
    this.filteredLux = null;

    const nextPollingSeconds = Math.max(1, Number(this.settings?.sensorPollingInterval) || 5);
    if (!this.interval || this.activePollingSeconds !== nextPollingSeconds) {
      await this.disconnect();
      await this.connect();
      return;
    }

    // Already connected at the same polling interval: avoid tearing down the timer
    // or double-polling USB. Recompute immediately from the latest readings if present.
    if (this.sensorsAvailable.length > 0) {
      const lux = selectAmbientLightLux(this.sensorsAvailable, this.getSensorMode());
      if (typeof lux === 'number' && Number.isFinite(lux) && lux >= 0) {
        this.currentLux = lux;
        this.filteredLux = this.isPerceptualSmoothingEnabled()
          ? this.perceptualController.updateAmbientLux(lux)
          : lux;
        this._applyBrightness({ forceImmediate: true });
      } else {
        this.currentLux = null;
        this.filteredLux = null;
      }
      this._sendStatus();
    } else {
      await this._pollSensors();
    }
  }

  async connect() {
    if (this.paused) return;
    console.log('Apple Display Ambient Light Sensor: Starting...');
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.pollGeneration++;
    this.isPolling = false;
    const pollingSeconds = Math.max(1, Number(this.settings?.sensorPollingInterval) || 5);
    this.activePollingSeconds = pollingSeconds;
    this._pollSensors();
    this.interval = setInterval(() => {
      this._pollSensors();
    }, 1000 * pollingSeconds);
  }

  async disconnect() {
    this.paused = false;
    this.pollGeneration++;
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.activePollingSeconds = null;
    this.isPolling = false;
    this.sensorsAvailable = [];
    this.currentLux = null;
    this.filteredLux = null;
    this.lastAppliedByMonitor.clear();
    this.perceptualController.reset();
    this._sendStatus();
    console.log('Apple Display Ambient Light Sensor: Stopped');
  }

  sendStatus() {
    this._sendStatus();
  }

  _sendStatus() {
    if (this.sendToAllWindows) {
      this.sendToAllWindows('light-sensor--apple', {
        sensorsAvailable: this.sensorsAvailable,
        sensorCount: this.sensorsAvailable.length,
        currentLux: this.currentLux,
        filteredLux: this.filteredLux,
        sensorMode: this.getSensorMode(),
        perceptualSmoothing: this.isPerceptualSmoothingEnabled()
      });
    }
  }

  async _pollSensors(nowMs = Date.now()) {
    if (this.isPolling) return;
    if (typeof this.readSensorsFn !== 'function') {
      this.sensorsAvailable = [];
      this.currentLux = null;
      this.filteredLux = null;
      this._sendStatus();
      return;
    }

    const generation = this.pollGeneration;
    this.isPolling = true;
    try {
      const sensors = await this.readSensorsFn();
      if (generation !== this.pollGeneration) return;

      this.sensorsAvailable = Array.isArray(sensors) ? sensors : [];
      const mode = this.getSensorMode();
      const lux = selectAmbientLightLux(this.sensorsAvailable, mode);

      if (typeof lux === 'number' && Number.isFinite(lux) && lux >= 0) {
        this.currentLux = lux;
        this.filteredLux = this.isPerceptualSmoothingEnabled()
          ? this.perceptualController.updateAmbientLux(lux, nowMs)
          : lux;
        this._applyBrightness();
      } else {
        this.currentLux = null;
        this.filteredLux = null;
      }

      this._sendStatus();
    } catch (error) {
      if (generation !== this.pollGeneration) return;
      console.error('Apple Display Ambient Light Sensor error:', error);
      this.sensorsAvailable = [];
      this.currentLux = null;
      this.filteredLux = null;
      this._sendStatus();
    } finally {
      if (generation === this.pollGeneration) {
        this.isPolling = false;
      }
    }
  }

  _applyBrightness(options = {}) {
    if (
      this.currentLux === null ||
      !this.monitors ||
      !this.updateBrightnessThrottle ||
      !this.settings ||
      !this.settings.enabled
    ) {
      return;
    }

    const appSettings = this.getAppSettings ? this.getAppSettings() : null;
    const monitorSettingsMap = this.settings.monitorSettings || {};
    const perceptual = this.isPerceptualSmoothingEnabled();
    const effectiveLux = perceptual && this.filteredLux !== null ? this.filteredLux : this.currentLux;

    for (const [key, monitor] of Object.entries(this.monitors)) {
      const monitorSetting = monitorSettingsMap[key];
      if (!monitorSetting?.enabled) {
        this.lastAppliedByMonitor.delete(key);
        this.perceptualController.resetMonitor(key);
        continue;
      }

      if (perceptual) {
        const baseline = getLightSensorBrightnessForMonitor(
          effectiveLux,
          monitor,
          monitorSetting,
          appSettings,
          { perceptual: true, continuous: true }
        );
        if (baseline === null) {
          this.lastAppliedByMonitor.delete(key);
          continue;
        }
        const maxTarget = getLightSensorMaxTargetForMonitor(monitor, appSettings);
        const committed = this.perceptualController.evaluateMonitorTarget(key, baseline, maxTarget, options);
        if (committed === null || this.lastAppliedByMonitor.get(key) === committed) {
          continue;
        }
        this.lastAppliedByMonitor.set(key, committed);
        this.updateBrightnessThrottle(monitor.id, committed, true, false, "brightness", false, "als");
      } else {
        const brightness = getLightSensorBrightnessForMonitor(effectiveLux, monitor, monitorSetting, appSettings);
        if (brightness === null) {
          this.lastAppliedByMonitor.delete(key);
          continue;
        }
        if (this.lastAppliedByMonitor.get(key) === brightness) {
          continue;
        }

        this.lastAppliedByMonitor.set(key, brightness);
        this.updateBrightnessThrottle(monitor.id, brightness, true, false, "brightness", false, "als");
      }
    }
  }
}

module.exports = { AppleDisplayLightSensor, VALID_SENSOR_MODES };
