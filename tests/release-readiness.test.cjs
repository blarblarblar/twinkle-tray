const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const {
    resolveUpdateRepo,
    getReleasesApiUrl,
    selectReleaseAssets,
    parseSha256Sums,
    verifyFileSha256,
    writeJsonAtomicSync,
    buildDiagReport
} = require(path.join(root, 'src/release-utils'))
const Utils = require(path.join(root, 'src/Utils'))

test('resolveUpdateRepo honors precedence, empty-string disable, and rejects unsafe slugs', () => {
    assert.equal(resolveUpdateRepo({ updateRepo: 'blarblarblar/twinkle-tray' }, {}, {}), 'blarblarblar/twinkle-tray')
    assert.equal(
        resolveUpdateRepo({ updateRepo: 'blarblarblar/twinkle-tray' }, { updateRepo: 'custom/fork' }, {}),
        'custom/fork'
    )
    assert.equal(
        resolveUpdateRepo({ updateRepo: 'blarblarblar/twinkle-tray' }, { updateRepo: 'custom/fork' }, { TWINKLE_TRAY_UPDATE_REPO: 'env/override' }),
        'env/override'
    )
    // Explicit empty string disables update checks cleanly
    assert.equal(resolveUpdateRepo({ updateRepo: 'blarblarblar/twinkle-tray' }, { updateRepo: '' }, {}), null)
    assert.equal(resolveUpdateRepo({ updateRepo: 'blarblarblar/twinkle-tray' }, {}, { TWINKLE_TRAY_UPDATE_REPO: '' }), null)
    // Unsafe / malformed slugs rejected
    assert.equal(resolveUpdateRepo({ updateRepo: 'https://evil.example/a/b' }, {}, {}), null)
    assert.equal(getReleasesApiUrl('blarblarblar/twinkle-tray'), 'https://api.github.com/repos/blarblarblar/twinkle-tray/releases')
    assert.equal(getReleasesApiUrl('bad slug'), null)
})

test('selectReleaseAssets picks installer .exe and SHA256SUMS.txt regardless of asset order', () => {
    const release = {
        assets: [
            { name: 'SHA256SUMS.txt', browser_download_url: 'https://example.invalid/SHA256SUMS.txt', size: 120 },
            { name: 'Twinkle.Tray.v1.18.0-beta2.exe.blockmap', browser_download_url: 'https://example.invalid/blockmap', size: 1000 },
            { name: 'Twinkle.Tray.v1.18.0-beta2-arm64.exe', browser_download_url: 'https://example.invalid/arm64.exe', size: 90000 },
            { name: 'Twinkle.Tray.v1.18.0-beta2.exe', browser_download_url: 'https://example.invalid/x64.exe', size: 88000 }
        ]
    }

    const x64 = selectReleaseAssets(release, 'x64')
    assert.equal(x64.installer?.name, 'Twinkle.Tray.v1.18.0-beta2.exe')
    assert.equal(x64.checksumAsset?.name, 'SHA256SUMS.txt')

    const arm64 = selectReleaseAssets(release, 'arm64')
    assert.equal(arm64.installer?.name, 'Twinkle.Tray.v1.18.0-beta2-arm64.exe')
    assert.equal(arm64.checksumAsset?.name, 'SHA256SUMS.txt')
})

test('parseSha256Sums and verifyFileSha256 validate authentic files and reject tampered ones', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-release-test-'))
    try {
        const sampleFile = path.join(tmpDir, 'Twinkle.Tray.v1.18.0-beta2.exe')
        const payload = Buffer.from('twinkle-tray-signed-payload-test')
        fs.writeFileSync(sampleFile, payload)
        const expectedHash = crypto.createHash('sha256').update(payload).digest('hex')

        const sumsText = [
            '# Release checksums',
            `${'0'.repeat(64)}  other-file.zip`,
            `${expectedHash.toUpperCase()}  *Twinkle.Tray.v1.18.0-beta2.exe`
        ].join('\n')

        assert.equal(parseSha256Sums(sumsText, 'Twinkle.Tray.v1.18.0-beta2.exe'), expectedHash)
        assert.equal(parseSha256Sums(sumsText, 'missing.exe'), null)

        const okRes = await verifyFileSha256(sampleFile, expectedHash)
        assert.equal(okRes.ok, true)
        assert.equal(okRes.actual, expectedHash)

        const badRes = await verifyFileSha256(sampleFile, 'f'.repeat(64))
        assert.equal(badRes.ok, false)
        assert.equal(badRes.reason, 'mismatch')

        const invalidRes = await verifyFileSha256(sampleFile, 'not-a-hash')
        assert.equal(invalidRes.ok, false)
        assert.equal(invalidRes.reason, 'invalid-expected-sha256')
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
    }
})

test('writeJsonAtomicSync writes valid JSON cleanly without leaving .tmp files behind', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-atomic-test-'))
    try {
        const target = path.join(tmpDir, 'settings.json')
        writeJsonAtomicSync(target, { checkForUpdates: false, xdrMax: 750 })
        writeJsonAtomicSync(target, { checkForUpdates: false, xdrMax: 750, updated: true })

        const parsed = JSON.parse(fs.readFileSync(target, 'utf8'))
        assert.deepEqual(parsed, { checkForUpdates: false, xdrMax: 750, updated: true })
        const leftovers = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'))
        assert.deepEqual(leftovers, [])
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
    }
})

test('buildDiagReport and Utils.processArgs support --diag without leaking absolute local paths', () => {
    assert.equal(Utils.processArgs(['node', 'electron.js', '--diag']).Diag, true)
    assert.equal(Utils.processArgs(['node', 'electron.js', '--Diag']).Diag, true)

    const report = buildDiagReport({
        appVersion: '1.18.0-beta2',
        appBuild: 'abc1234',
        updateRepo: 'blarblarblar/twinkle-tray',
        checkForUpdates: false,
        monitors: {
            APPAE2D: {
                num: 1,
                key: 'APPAE2D',
                name: 'Apple Pro Display XDR',
                type: 'studio-display',
                brightness: 55,
                hdr: 'active',
                sdrNits: 420,
                appleDisplayModel: 'Pro Display XDR',
                appleMaxNits: 500,
                appleReferenceMode: { activePresetName: 'Apple Display (P3-1600 nits)' }
            }
        },
        taskbarLayout: { position: 'TOP', gap: 36 },
        restrictedTrayHost: true,
        loggingEnabled: true,
        sessionLogPath: 'C:\\Users\\SecretUser\\AppData\\Roaming\\twinkle-tray\\logs\\session.log',
        settingsPath: 'C:\\Users\\SecretUser\\AppData\\Roaming\\twinkle-tray\\settings.json'
    })

    const json = JSON.stringify(report)
    assert.doesNotMatch(json, /SecretUser/i)
    assert.equal(report.app.telemetry, 'disabled')
    assert.equal(report.shell.restrictedTrayHost, true)
    assert.equal(report.monitors[0].appleReferenceMode, 'Apple Display (P3-1600 nits)')
    assert.equal(report.diagnostics.settingsFile, 'settings.json')
    assert.equal(report.diagnostics.sessionLogPath, 'session.log')
})

test('fork release hygiene: no ga4-mp, no upstream auto-update URL, opt-in updates, atomic quit flush', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    const electronSrc = fs.readFileSync(path.join(root, 'src/electron.js'), 'utf8')

    assert.equal(pkg.dependencies['ga4-mp'], undefined)
    assert.equal(pkg.updateRepo, 'blarblarblar/twinkle-tray')
    assert.ok(pkg.build.files.includes('src/release-utils.js'))
    assert.ok(pkg.scripts.test, 'package.json must define a test script')

    assert.doesNotMatch(electronSrc, /require\(['"]ga4-mp['"]\)/)
    assert.doesNotMatch(electronSrc, /api\.github\.com\/repos\/xanderfrangos\/twinkle-tray\/releases/)
    assert.match(electronSrc, /checkForUpdates:\s*false/)
    assert.match(electronSrc, /analytics:\s*false/)
    assert.match(electronSrc, /flushPendingSettingsSync\(\)/)
})
