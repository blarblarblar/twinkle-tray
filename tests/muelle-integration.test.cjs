const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const {
  MUELLE_DOCK_OVERLAY_CLEARANCE,
  getWorkAreaInsets,
  isRestrictedTrayHostEnvironment,
  resolveTaskbarLayout,
  computePanelBounds,
  computeOverlayBounds,
  resolveTrayIconDescriptor
} = require(path.join(root, 'src/muelle-utils'))

test('Muelle top menu bar overrides StuckRects3 auto-hide BOTTOM registry state', () => {
  const bounds = { x: 0, y: 0, width: 3008, height: 1692 }
  const workArea = { x: 0, y: 28, width: 3008, height: 1664 }
  const taskbarEnv = {
    nativeTaskbarVisible: false,
    nativeEdge: null,
    nativeRect: null,
    detectedHostName: 'Muelle',
    isRestrictedTrayHost: true
  }

  assert.equal(isRestrictedTrayHostEnvironment({ taskbarEnv, bounds, workArea }), true)

  const layout = resolveTaskbarLayout({
    bounds,
    workArea,
    detectedTaskbarPos: 'BOTTOM',
    detectedTaskbarHeight: 64,
    detectedTaskbarHide: true,
    taskbarEnv
  })

  assert.equal(layout.position, 'TOP')
  assert.equal(layout.gap, 28)
  assert.equal(layout.taskbarActuallyHidden, false)

  // Hotkey / non-click open docks flush top-right directly beneath Muelle's top bar
  const hotkeyBounds = computePanelBounds({
    bounds,
    workArea,
    panelWidth: 380,
    panelHeight: 260,
    taskbar: layout,
    anchoredToTrayClick: false
  })
  assert.deepEqual(hotkeyBounds, {
    width: 380,
    height: 260,
    x: 2628,
    y: 28
  })

  // Tray click near far top-right clamps cleanly flush right
  const rightClickBounds = computePanelBounds({
    bounds,
    workArea,
    panelWidth: 380,
    panelHeight: 260,
    taskbar: layout,
    cursorPoint: { x: 2900, y: 14 },
    anchoredToTrayClick: true
  })
  assert.deepEqual(rightClickBounds, {
    width: 380,
    height: 260,
    x: 2628,
    y: 28
  })

  // Tray click further left in Muelle's menu bar centers directly beneath the clicked icon
  const midRightClickBounds = computePanelBounds({
    bounds,
    workArea,
    panelWidth: 380,
    panelHeight: 260,
    taskbar: layout,
    cursorPoint: { x: 2500, y: 14 },
    anchoredToTrayClick: true
  })
  assert.deepEqual(midRightClickBounds, {
    width: 380,
    height: 260,
    x: 2310,
    y: 28
  })
})

test('Muelle top bar + non-autohide bottom dock still resolves TOP with top inset only', () => {
  const bounds = { x: 0, y: 0, width: 2560, height: 1440 }
  const workArea = { x: 0, y: 32, width: 2560, height: 1336 } // 32px top + 72px bottom dock
  const taskbarEnv = {
    nativeTaskbarVisible: false,
    nativeEdge: null,
    detectedHostName: 'Muelle',
    isRestrictedTrayHost: true
  }

  assert.deepEqual(getWorkAreaInsets(bounds, workArea), {
    top: 32,
    bottom: 72,
    left: 0,
    right: 0
  })

  const layout = resolveTaskbarLayout({
    bounds,
    workArea,
    detectedTaskbarPos: 'BOTTOM',
    detectedTaskbarHeight: 48,
    detectedTaskbarHide: true,
    taskbarEnv,
    cursorPoint: { x: 2300, y: 16 }
  })

  assert.equal(layout.position, 'TOP')
  assert.equal(layout.gap, 32)
})

test('Auto-hidden top menu bar resolves TOP from tray-click cursor proximity', () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
  const workArea = { x: 0, y: 0, width: 1920, height: 1080 }
  const taskbarEnv = {
    nativeTaskbarVisible: false,
    nativeEdge: null,
    detectedHostName: 'Muelle',
    isRestrictedTrayHost: true
  }

  const layout = resolveTaskbarLayout({
    bounds,
    workArea,
    detectedTaskbarPos: 'BOTTOM',
    detectedTaskbarHeight: 48,
    detectedTaskbarHide: true,
    taskbarEnv,
    cursorPoint: { x: 1760, y: 12 }
  })

  assert.equal(layout.position, 'TOP')
  assert.equal(layout.taskbarActuallyHidden, true)
})

test('Native Windows bottom, left, right, and auto-hide taskbars behave as expected', () => {
  const nativeEnv = {
    nativeTaskbarVisible: true,
    nativeEdge: 'BOTTOM',
    detectedHostName: null,
    isRestrictedTrayHost: false
  }

  // Standard visible bottom taskbar (48px)
  const bottomBounds = { x: 0, y: 0, width: 1920, height: 1080 }
  const bottomWork = { x: 0, y: 0, width: 1920, height: 1032 }
  assert.equal(isRestrictedTrayHostEnvironment({ taskbarEnv: nativeEnv, bounds: bottomBounds, workArea: bottomWork }), false)
  const bottomLayout = resolveTaskbarLayout({
    bounds: bottomBounds,
    workArea: bottomWork,
    detectedTaskbarPos: 'BOTTOM',
    detectedTaskbarHeight: 48,
    detectedTaskbarHide: false,
    taskbarEnv: nativeEnv
  })
  assert.equal(bottomLayout.position, 'BOTTOM')
  assert.equal(bottomLayout.gap, 48)
  assert.deepEqual(computePanelBounds({
    bounds: bottomBounds,
    workArea: bottomWork,
    panelWidth: 380,
    panelHeight: 300,
    taskbar: bottomLayout
  }), { width: 380, height: 300, x: 1540, y: 732 })

  // Native auto-hide bottom taskbar (no workArea inset) uses StuckRects3 height
  const hiddenLayout = resolveTaskbarLayout({
    bounds: bottomBounds,
    workArea: bottomBounds,
    detectedTaskbarPos: 'BOTTOM',
    detectedTaskbarHeight: 48,
    detectedTaskbarHide: true,
    taskbarEnv: nativeEnv
  })
  assert.equal(hiddenLayout.position, 'BOTTOM')
  assert.equal(hiddenLayout.gap, 48)
  assert.equal(hiddenLayout.taskbarActuallyHidden, true)
  assert.deepEqual(computePanelBounds({
    bounds: bottomBounds,
    workArea: bottomBounds,
    panelWidth: 380,
    panelHeight: 300,
    taskbar: hiddenLayout
  }), { width: 380, height: 300, x: 1540, y: 732 })

  // Left taskbar (62px)
  const leftWork = { x: 62, y: 0, width: 1858, height: 1080 }
  const leftLayout = resolveTaskbarLayout({
    bounds: bottomBounds,
    workArea: leftWork,
    taskbarEnv: { ...nativeEnv, nativeEdge: 'LEFT' }
  })
  assert.equal(leftLayout.position, 'LEFT')
  assert.equal(leftLayout.gap, 62)
  assert.deepEqual(computePanelBounds({
    bounds: bottomBounds,
    workArea: leftWork,
    panelWidth: 380,
    panelHeight: 300,
    taskbar: leftLayout
  }), { width: 380, height: 300, x: 62, y: 780 })

  // Right taskbar (62px)
  const rightWork = { x: 0, y: 0, width: 1858, height: 1080 }
  const rightLayout = resolveTaskbarLayout({
    bounds: bottomBounds,
    workArea: rightWork,
    taskbarEnv: { ...nativeEnv, nativeEdge: 'RIGHT' }
  })
  assert.equal(rightLayout.position, 'RIGHT')
  assert.equal(rightLayout.gap, 62)
  assert.deepEqual(computePanelBounds({
    bounds: bottomBounds,
    workArea: rightWork,
    panelWidth: 380,
    panelHeight: 300,
    taskbar: rightLayout
  }), { width: 380, height: 300, x: 1478, y: 780 })
})

test('Explicit overrideTaskbarPosition and overrideTaskbarGap take precedence', () => {
  const bounds = { x: 0, y: 0, width: 3008, height: 1692 }
  const workArea = { x: 0, y: 28, width: 3008, height: 1664 }
  const layout = resolveTaskbarLayout({
    bounds,
    workArea,
    overrideTaskbarPosition: 'bottom',
    overrideTaskbarGap: 40
  })

  assert.equal(layout.position, 'BOTTOM')
  assert.equal(layout.gap, 40)
  assert.equal(layout.hasExplicitGapOverride, true)
})

test('Structural fallback detects restricted tray host when Shell_TrayWnd is hidden with top bar', () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
  const workArea = { x: 0, y: 28, width: 1920, height: 1052 }
  assert.equal(isRestrictedTrayHostEnvironment({
    taskbarEnv: { nativeTaskbarVisible: false, isRestrictedTrayHost: false },
    bounds,
    workArea
  }), true)
})

test('Tray icon descriptor resolves dark/light themes and all 3 icon styles with real PNG/ICO assets', () => {
  for (const style of ['icon', 'mdl2', 'fluent']) {
    for (const [systemUsesLightTheme, expectedDir] of [[0, 'dark'], [1, 'light']]) {
      const desc = resolveTrayIconDescriptor({
        settingsIcon: style,
        systemUsesLightTheme
      })
      assert.equal(desc.themeDir, expectedDir)
      assert.equal(desc.iconName, style)
      assert.equal(desc.icoRelativePath, `assets/tray-icons/${expectedDir}/${style}.ico`)
      assert.equal(desc.pngRelativePath, `assets/tray-icons/${expectedDir}/${style}@2x.png`)

      const icoPath = path.join(root, 'src', desc.icoRelativePath)
      const pngPath = path.join(root, 'src', desc.pngRelativePath)
      assert.ok(fs.existsSync(icoPath), `Missing ICO asset: ${icoPath}`)
      assert.ok(fs.existsSync(pngPath), `Missing 32x32 PNG asset: ${pngPath}`)

      // Verify PNG magic signature (89 50 4E 47 0D 0A 1A 0A)
      const bytes = fs.readFileSync(pngPath)
      assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
    }
  }

  // Fallback to nativeTheme.shouldUseDarkColors when registry value is unavailable
  assert.equal(resolveTrayIconDescriptor({ settingsIcon: 'unknown', systemUsesLightTheme: undefined, shouldUseDarkColors: true }).themeDir, 'dark')
  assert.equal(resolveTrayIconDescriptor({ settingsIcon: 'unknown', systemUsesLightTheme: undefined, shouldUseDarkColors: false }).themeDir, 'light')
  assert.equal(resolveTrayIconDescriptor({ settingsIcon: 'unknown', systemUsesLightTheme: undefined, shouldUseDarkColors: false }).iconName, 'icon')
})

test('package.json unpacks every tray-icons asset included in build.files (prevents ASAR offset shift)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const normalize = p => p.replace(/\\/g, '/')
  const trayFiles = (pkg.build?.files || []).map(normalize).filter(p => p.startsWith('src/assets/tray-icons/'))
  const unpacked = new Set((pkg.build?.asarUnpack || []).map(normalize))

  assert.ok(trayFiles.includes('src/assets/tray-icons/dark/*@2x.png'))
  assert.ok(trayFiles.includes('src/assets/tray-icons/light/*@2x.png'))
  for (const pattern of trayFiles) {
    assert.ok(
      unpacked.has(pattern),
      `build.files entry "${pattern}" must also be in build.asarUnpack to avoid electron-builder ASAR corruption`
    )
  }
})

test('computeOverlayBounds lifts bottom OSD above Muelle floating dock while keeping native Win11 placement unchanged', () => {
  const muelleBounds = { x: 0, y: 0, width: 3008, height: 1692 }
  const muelleWorkArea = { x: 0, y: 28, width: 3008, height: 1664 }
  const muelleOverlay = computeOverlayBounds({
    bounds: muelleBounds,
    workArea: muelleWorkArea,
    panelWidth: 324,
    panelHeight: 68,
    taskbarEnv: { nativeTaskbarVisible: false, isRestrictedTrayHost: true },
    taskbarPosition: 'TOP'
  })
  assert.equal(muelleOverlay.width, 324)
  assert.equal(muelleOverlay.height, 68)
  assert.equal(muelleOverlay.x, Math.round((3008 - 324) / 2))
  assert.equal(muelleOverlay.y, 1692 - 68 - MUELLE_DOCK_OVERLAY_CLEARANCE)

  // Native Windows 11 with visible bottom taskbar (48 DIPs reserved in workArea)
  const win11Bounds = { x: 0, y: 0, width: 2560, height: 1440 }
  const win11WorkArea = { x: 0, y: 0, width: 2560, height: 1392 }
  const win11Overlay = computeOverlayBounds({
    bounds: win11Bounds,
    workArea: win11WorkArea,
    panelWidth: 324,
    panelHeight: 68,
    taskbarEnv: { nativeTaskbarVisible: true, isRestrictedTrayHost: false },
    taskbarPosition: 'BOTTOM'
  })
  assert.equal(win11Overlay.y, 1392 - 68)

  // Explicit overrideTaskbarGap still wins on both shells
  const customOverlay = computeOverlayBounds({
    bounds: muelleBounds,
    workArea: muelleWorkArea,
    panelWidth: 324,
    panelHeight: 68,
    taskbarEnv: { nativeTaskbarVisible: false, isRestrictedTrayHost: true },
    overrideTaskbarGap: 140
  })
  assert.equal(customOverlay.y, 1692 - 68 - 140)
})

test('hotkeyOverlayShow uses defined getSafeTaskbarEnvironment helper and hotkeyOverlayStart guards rejections', () => {
  const electronSource = fs.readFileSync(path.join(root, 'src/electron.js'), 'utf8')
  assert.match(electronSource, /function\s+getSafeTaskbarEnvironment\s*\(\)/)
  assert.doesNotMatch(electronSource, /\bgetTaskbarEnvSafe\b/)

  const overlayShowMatch = electronSource.match(/async function hotkeyOverlayShow\(\)\s*\{[\s\S]*?\n\}/)
  assert.ok(overlayShowMatch, 'hotkeyOverlayShow() definition should exist in src/electron.js')
  assert.match(overlayShowMatch[0], /\bgetSafeTaskbarEnvironment\(\)/)

  const overlayStartMatch = electronSource.match(/function hotkeyOverlayStart\([^)]*\)\s*\{[\s\S]*?\n\}/)
  assert.ok(overlayStartMatch, 'hotkeyOverlayStart() definition should exist in src/electron.js')
  assert.match(overlayStartMatch[0], /\.catch\s*\(/)
})
