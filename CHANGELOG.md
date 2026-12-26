# Changelog — Twinkle Tray (Apple Display / Pro Display XDR Fork)

All notable changes in this fork relative to upstream `xanderfrangos/twinkle-tray` (`master` @ `4498f92`, `v1.18.0-beta2` base).

---

## [1.18.0-beta2+pro-xdr] — 2026-12-26

### Why
Running an **Apple Pro Display XDR** (or **Apple Studio Display**) on Windows 11 with a modern desktop shell (**Native Windows 11** or **Muelle UI**) previously lacked native USB HID brightness for `PID 0x9243`, dynamic HID brightness range parsing, perceptual auto-brightness smoothing, hardware Reference Mode switching, built-in dual ambient light sensor support, automatic landscape/portrait rotation via the built-in orientation sensor, safe sustained HDR XDR brightness above Windows' `480-nit` cap, and reliable top-bar tray/theme sync. In addition, upstream's `v1.18.0-beta2` lockfile carried stale Electron `43.4.0` CVEs, enabled upstream GA4 telemetry by default, and pointed auto-updates at upstream releases (which would overwrite fork installs).

### What Changed

#### Apple Display & Pro Display XDR Capabilities
- **Dynamic HID Brightness Range (`0x0082`/`0x0010` Descriptor Parsing):** Parses `Logical Minimum`, `Logical Maximum`, `Unit Exponent`, `Report ID`, field byte offset, bit width, total `Feature` report length, and optional TCON `Duration` (`0x000F`/`0x0050`, `0–20,000 ms`) directly from each Apple display's HID report descriptor. Caches parsed specs per device (pruned via `pruneStaleDeviceCaches`), applies valid bounds over static profile defaults (including single-shot descriptor probing on static-interface Studio Display 2026 `0x1118`), falls back gracefully on malformed descriptors, and exposes hardware SDR nit bounds (`appleBrightnessRange` with `minNits`/`maxNits`) for upcoming Monitor Details telemetry.
- **Perceptual Adaptive Auto-Brightness & Smooth Transitions:**
  - **Perceptual Adaptive Smoothing (`lightSensor.perceptualSmoothing`, enabled by default):** Logarithmic ambient lux compression, asymmetric continuous-time EMA in log-lux space (`5 s` brighten / `18 s` dim), asymmetric hysteresis deadband with multi-sample confirmation, and macOS-style manual nudge bias (preserving user hotkey/knob/slider tweaks around ambient shifts and attenuating gently across major day/night changes).
  - **Perceptual Brightness Curve & Smooth Transitions (`perceptualBrightnessCurve`, enabled by default):** Weber-Fechner equal-ratio perceptual scaling across Windows HDR (`80–480 nits` and XDR Boost) and Stevens' power-law (`gamma = 2.2`) scaling for Apple SDR USB HID, paired with silky event-driven DWM slewing across `80–480 nits` (`~2.2 s` organic glide for ALS, `~220 ms` responsive ease for hotkeys/knobs, instant for live slider drags) and native TCON `Duration` fade encoding for Apple SDR.
- **Pro Display XDR (`PID 0x9243`) USB HID Brightness:** Dynamic HID report descriptor discovery (`Usage Page 0x0082 / Usage 0x0010`), per-device async mutex, preserved control report bytes, max brightness reporting, WinUSB missing-driver warning banner/toast, and 15-second automatic backoff on wedged USB HID endpoints.
- **Pro Stand / VESA Auto-Rotation (`iface 3`, Usage `0x0020`/`0x008A`):** Strictly opt-in per-display automatic Windows orientation switching (`DMDO_DEFAULT` / `DMDO_90` / `DMDO_270` via `ChangeDisplaySettingsExW`, with `CDS_TEST` pre-validation and automatic width/height parity swap preserving resolution, refresh rate, and bit depth). Includes angular deadband hysteresis (`±20°` enter / `±35°` exit), `1.5 s` sustained-hold debounce (`≥ 2` confirming samples) with `3 s` post-switch cooldown, optional Portrait 90° ↔ 270° inversion, zero polling when disabled or asleep/locked, safe XDR Boost (`> 480 nits`) ramp-down + `3 s` USB settle window before mode changes, and immediate post-rotation panel/overlay repositioning on both Muelle UI and native Windows 11.
- **Hardware Reference Modes / Presets:** Read and switch Apple Display hardware Reference Modes from **Display Features** or an in-panel flyout picker, with optional automatic Ambient Light Sensor pause when a luminance-locked Reference Mode is active.
- **Dual Ambient Light Sensors (Front & Rear):** Native USB HID ALS reader supporting `Max` (default), `Front`, `Rear`, and `Average` modes, live lux/Kelvin telemetry in Settings, and automatic polling pause while displays sleep.
- **Windows 11 HDR XDR Brightness (`> 480 nits`):**
  - Safe **`750-nit` default ceiling** (configurable `520–1,000 nits` with inline stability warning above `750 nits`).
  - Continuous 30 Hz bidirectional slew-rate protection (`+150 nits/s` up, `-100 nits/s` down) + `180 ms` direction-reversal damper to prevent Pro Display XDR controller resets (`Event 1010`).
  - Automatic pause of all Apple USB HID polling while `> 480 nits` (+ `2.5 s` settle window), ALS capped to `≤ 480 nits`, safe `≤ 480 nit` startup/wake/reconnect cap, and graceful slew-down on `before-quit`.

#### Dual-Shell Windows 11 & Muelle UI Polish
- **Muelle Top-Bar & Dock Integration:** Accurate flyout and overlay anchoring against top AppBar insets and bottom dock clearance, plus cursor-edge fallback when auto-hidden.
- **Hotkey Overlay Reliability:** Fixed a `ReferenceError` in `hotkeyOverlayShow()` (`getTaskbarEnvSafe` → `getSafeTaskbarEnvironment`) that left the Windows 11 brightness hotkey overlay stuck at `0×0` / `opacity: 0`, and added async rejection and window-state guards around overlay reveal.
- **High-DPI & Live Theme Sync:** Unpacked `@2x.png` tray icons outside ASAR (eliminating ASAR offset shift), direct `HKCU\...\Themes\Personalize` native registry watcher, and post-transition `IconSnapshot` settle sync.
- **Stock Windows 11 Parity:** Clean fallback across bottom/left/right/auto-hide Windows 11 taskbars.

#### Performance, Security, Privacy & Release Hygiene
- **Electron 45 & Zero Production CVEs:** Upgraded runtime to `electron@45.7.0` (supported through April 2027, 0 Electron CVEs), `electron-builder@26.18.0`, `node-gyp@13.2.0`, `node-addon-api@8.9.2`, `sass@1.109.0`, and `ws@6.2.8` override (`npm audit --omit=dev`: **0 vulnerabilities**).
- **Upstream Telemetry Removed:** Removed `ga4-mp` dependency, disabled `pingAnalytics()`, and removed the upstream GA4 Settings toggle.
- **Hardened Fork Auto-Updater:** Driven by `updateRepo` in `package.json` (`blarblarblar/twinkle-tray`, overridable via `settings.updateRepo` or `TWINKLE_TRAY_UPDATE_REPO`, empty string disables). Defaults to **`checkForUpdates: false` (opt-in)**, selects the `.exe` installer explicitly, and verifies downloaded installers against `SHA256SUMS.txt` using constant-time SHA-256 comparison before launching.
- **Atomic Settings Persistence:** `writeSettings()` now writes via sibling `.tmp` + atomic rename and flushes synchronously on `before-quit` and before running updates.
- **Footprint & Startup Optimizations:** Lazy-loaded `acrylic`, `@paymoapp/active-window`, `yoctolib`, and `windows-ambient-sensor`; guarded 1s idle polling and Mica wallpaper work; demand-armed `BrightnessPanel` sync intervals; `SkiaGraphite` and GPU shader disk cache disabled.
- **Diagnostics & CI Gates:** Added `--Diag` CLI flag (works both against a running instance and offline), added `npm test` across all unit test suites, switched CI to deterministic `npm ci` + `npm test`, and added `SHA256SUMS.txt` artifact generation.

#### Pinned / Upstream-Constrained Dependency Exceptions
- `parcel-bundler@1.12.5` (dev/build-time only; EOL upstream since 2021 — drives remaining build-only dev audit advisories; never shipped in the runtime app; tracked for future Vite/esbuild migration).
- `usb@2.12.1` (constrained by `studio-display-control@0.2.1`, latest upstream; 0 CVEs).
- `color@4.2.3`, `markdown-to-jsx@7.7.17`, `stackblur-canvas@2.7.0`, `suncalc@1.9.0`, `yoctolib-es2017@1.11.12413` (held on Parcel v1 / CJS-compatible major lines; 0 prod CVEs).

### How (Install, Operate, Upgrade, Rollback)

1. **Verify & Install:**
   ```powershell
   Get-FileHash .\Twinkle.Tray.v1.18.0-beta2.exe -Algorithm SHA256
   # Compare against SHA256SUMS.txt, then run the installer
   ```
2. **Apple Pro Display XDR Driver Setup:**
   - Install **WinUSB** on `USB\VID_05AC&PID_9243` (e.g., via Zadig) and restart Twinkle Tray.
   - Follow [docs/PRO_DISPLAY_XDR_GUIDE.md](docs/PRO_DISPLAY_XDR_GUIDE.md) for recommended HDR/XDR, Reference Mode, ALS, and Keychron knob settings.
3. **Verify Health (`--Diag`):**
   ```powershell
   & "$env:LocalAppData\Programs\twinkle-tray\Twinkle Tray.exe" --Diag
   ```
4. **Upgrade from Stock Twinkle Tray:**
   - Quit stock Twinkle Tray and run this fork's installer EXE. Existing settings in `%AppData%\twinkle-tray\settings.json` carry over automatically; `checkForUpdates` is opt-in and scoped to this fork.
5. **Rollback:**
   - Quit Twinkle Tray (active XDR boost slews down safely to `≤ 480 nits` automatically), back up `%AppData%\twinkle-tray\settings.json`, and run any prior fork or upstream installer EXE.
