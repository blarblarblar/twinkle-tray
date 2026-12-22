const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const SHA256_HEX_RE = /^[a-f0-9]{64}$/

/**
 * Resolves the GitHub "owner/repo" slug used for update checks.
 * Precedence: TWINKLE_TRAY_UPDATE_REPO env var -> settings.updateRepo -> pkg.updateRepo.
 * Returns null if updates are disabled (empty string) or invalid.
 */
function resolveUpdateRepo(pkg = {}, settings = {}, env = process.env) {
    const candidates = [
        env && typeof env.TWINKLE_TRAY_UPDATE_REPO === 'string' ? env.TWINKLE_TRAY_UPDATE_REPO : undefined,
        settings && typeof settings.updateRepo === 'string' ? settings.updateRepo : undefined,
        pkg && typeof pkg.updateRepo === 'string' ? pkg.updateRepo : undefined
    ]

    for (const candidate of candidates) {
        if (candidate === undefined) continue
        const trimmed = candidate.trim()
        if (trimmed === '') return null
        if (GITHUB_REPO_RE.test(trimmed)) return trimmed
        return null
    }

    return null
}

function getReleasesApiUrl(repo) {
    if (!repo || !GITHUB_REPO_RE.test(repo)) return null
    return `https://api.github.com/repos/${repo}/releases`
}

/**
 * Selects the Windows installer (.exe) asset and optional SHA256SUMS asset from a GitHub Release.
 * Avoids blindly picking assets[0] (which can break when SHA256SUMS.txt or .blockmap is uploaded).
 */
function selectReleaseAssets(release, arch = process.arch) {
    const assets = Array.isArray(release?.assets) ? release.assets : []
    const isArm64 = arch === 'arm64'

    const exeAssets = assets.filter((a) => {
        const name = String(a?.name || '').toLowerCase()
        return name.endsWith('.exe') && !name.endsWith('.blockmap')
    })

    let installer = null
    if (isArm64) {
        installer = exeAssets.find((a) => /arm64/i.test(a.name)) || null
    } else {
        installer = exeAssets.find((a) => !/arm64|portable/i.test(a.name)) || exeAssets[0] || null
    }

    const checksumAsset = assets.find((a) => {
        const name = String(a?.name || '').toLowerCase()
        return name === 'sha256sums.txt' || name === 'sha256sums' || (installer && name === `${installer.name.toLowerCase()}.sha256`)
    }) || null

    return { installer, checksumAsset }
}

/**
 * Parses a SHA256SUMS.txt file and returns the lowercase 64-hex SHA-256 digest for assetName.
 */
function parseSha256Sums(content, assetName) {
    if (typeof content !== 'string' || !assetName) return null
    const targetBase = path.basename(assetName).toLowerCase()
    const lines = content.split(/\r?\n/)

    for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line || line.startsWith('#')) continue

        // Standard sha256sum: "<64-hex>  <filename>" or "<64-hex> *<filename>"
        const match = line.match(/^([A-Fa-f0-9]{64})\s+\*?(.+)$/)
        if (match) {
            const hash = match[1].toLowerCase()
            const file = path.basename(match[2].trim().replace(/^["']|["']$/g, '')).toLowerCase()
            if (file === targetBase) return hash
            continue
        }

        // Single-hash file (e.g. "<installer>.exe.sha256" containing only the digest)
        if (SHA256_HEX_RE.test(line.toLowerCase()) && lines.filter((l) => l.trim()).length === 1) {
            return line.toLowerCase()
        }
    }

    return null
}

/**
 * Computes the SHA-256 digest of a file and compares it in constant time against expectedSha256.
 */
function verifyFileSha256(filePath, expectedSha256) {
    return new Promise((resolve, reject) => {
        const normalizedExpected = typeof expectedSha256 === 'string' ? expectedSha256.trim().toLowerCase() : ''
        if (!SHA256_HEX_RE.test(normalizedExpected)) {
            resolve({ ok: false, actual: null, expected: normalizedExpected, reason: 'invalid-expected-sha256' })
            return
        }

        const hash = crypto.createHash('sha256')
        const stream = fs.createReadStream(filePath)
        stream.on('error', reject)
        stream.on('data', (chunk) => hash.update(chunk))
        stream.on('end', () => {
            const actual = hash.digest('hex').toLowerCase()
            const ok = crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(normalizedExpected, 'hex'))
            resolve({ ok, actual, expected: normalizedExpected, reason: ok ? 'ok' : 'mismatch' })
        })
    })
}

/**
 * Atomically writes JSON to disk using a unique sibling temporary file and rename.
 */
function writeJsonAtomicSync(filePath, data, spaces = '\t') {
    const dir = path.dirname(filePath)
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true })
    }
    const serialized = typeof data === 'string' ? data : JSON.stringify(data, null, spaces)
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
    try {
        fs.writeFileSync(tmpPath, serialized, 'utf8')
        try {
            fs.renameSync(tmpPath, filePath)
        } catch (renameErr) {
            // Windows AV/indexers can briefly lock destination files; retry once via copy+unlink fallback
            if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY' || renameErr.code === 'EACCES')) {
                fs.copyFileSync(tmpPath, filePath)
                try { fs.unlinkSync(tmpPath) } catch (_) { }
            } else {
                throw renameErr
            }
        }
    } catch (err) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath) } catch (_) { }
        throw err
    }
}

/**
 * Builds a concise, privacy-safe diagnostics summary for --diag.
 */
function buildDiagReport({
    appVersion = 'unknown',
    appBuild = '',
    updateRepo = null,
    checkForUpdates = false,
    monitors = {},
    appleDisplayWinUsbMissing = [],
    taskbarLayout = null,
    restrictedTrayHost = false,
    loggingEnabled = false,
    sessionLogPath = null,
    settingsPath = null,
    isRunningInstance = true
} = {}) {
    const monitorSummaries = Object.values(monitors || {}).map((m) => ({
        num: m.num ?? null,
        id: m.key || m.id || null,
        name: m.name || 'Unknown',
        type: m.type || 'none',
        brightness: m.brightness ?? null,
        hdr: m.hdr || 'unsupported',
        sdrNits: m.sdrNits ?? null,
        appleDisplayModel: m.appleDisplayModel || null,
        appleMaxNits: m.appleMaxNits ?? null,
        appleReferenceMode: m.appleReferenceMode?.activePresetName || null,
        appleOrientationSupported: Boolean(m.orientationSupported),
        appleOrientation: m.appleOrientation
            ? {
                tiltX: m.appleOrientation.tiltX ?? null,
                tiltY: m.appleOrientation.tiltY ?? null,
                tiltZ: m.appleOrientation.tiltZ ?? null,
                displayOrientation: m.displayOrientation ?? null
            }
            : null
    }))

    return {
        app: {
            version: appVersion,
            build: appBuild || null,
            isRunningInstance,
            updateRepo,
            checkForUpdates: Boolean(checkForUpdates),
            telemetry: 'disabled'
        },
        runtime: {
            electron: process.versions?.electron || null,
            chrome: process.versions?.chrome || null,
            node: process.versions?.node || null,
            platform: process.platform,
            arch: process.arch
        },
        shell: {
            restrictedTrayHost: Boolean(restrictedTrayHost),
            taskbarPosition: taskbarLayout?.position || null,
            taskbarGap: taskbarLayout?.gap ?? null
        },
        monitors: monitorSummaries,
        appleWinUsbMissing: (appleDisplayWinUsbMissing || []).map((d) => ({
            modelName: d?.modelName || 'Apple Display',
            deviceId: d?.deviceId || null
        })),
        diagnostics: {
            loggingEnabled: Boolean(loggingEnabled),
            sessionLogPath: sessionLogPath ? path.basename(sessionLogPath) : null,
            settingsFile: settingsPath ? path.basename(settingsPath) : null
        }
    }
}

module.exports = {
    resolveUpdateRepo,
    getReleasesApiUrl,
    selectReleaseAssets,
    parseSha256Sums,
    verifyFileSha256,
    writeJsonAtomicSync,
    buildDiagReport
}
