import { spawnSync as runProcessSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const repoRoot = path.resolve(import.meta.dirname, '../../..')
const extensionDir = path.join(repoRoot, 'native/chrome-bridge-extension')
const mcpDir = path.join(repoRoot, 'native/chrome-bridge-mcp')
const rustDir = path.join(repoRoot, 'native/chrome-bridge-host')
const defaultOutput = path.join(repoRoot, 'resources/chrome-bridge')

async function buildExtension(output) {
  await mkdir(output, { recursive: true })
  await Promise.all([
    ...[
      'background',
      'page-agent',
      'foreign-frame-monitor',
      'overlay-cursor',
      'offscreen',
      'popup'
    ].map((entry) =>
      build({
        entryPoints: [path.join(extensionDir, 'src', `${entry}.ts`)],
        outfile: path.join(output, `${entry}.js`),
        bundle: true,
        format: 'iife',
        target: 'chrome120'
      })
    ),
    ...['manifest.json', 'offscreen.html', 'popup.html'].map((file) =>
      copyFile(path.join(extensionDir, file), path.join(output, file))
    )
  ])
}

async function buildNodeEntries(output) {
  await Promise.all(
    ['repl-mcp', 'host-fallback'].map((entry) =>
      build({
        entryPoints: [path.join(mcpDir, 'src', `${entry}.ts`)],
        outfile: path.join(output, `${entry}.mjs`),
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node20'
      })
    )
  )
}

async function buildRustHost(output) {
  const cargo = runProcessSync('cargo', ['--version'], { stdio: 'ignore' })
  if (cargo.error?.code === 'ENOENT') {
    console.log('[chrome-bridge] Cargo not found; using the Node fallback host.')
    return
  }
  if (cargo.error || cargo.status !== 0) {
    throw cargo.error ?? new Error('Could not check the Cargo version')
  }
  const built = runProcessSync('cargo', ['build', '--locked', '--release'], {
    cwd: rustDir,
    stdio: 'inherit'
  })
  if (built.error || built.status !== 0) {
    throw built.error ?? new Error('Chrome Bridge Rust host build failed')
  }
  await mkdir(output, { recursive: true })
  const temp = await mkdtemp(path.join(output, '.chrome-bridge-'))
  const name = 'orca-chrome-bridge-host'
  const binary = path.join(temp, name)
  try {
    // Ship a new inode so macOS never reuses the old process's signature cache.
    await copyFile(path.join(rustDir, 'target', 'release', name), binary)
    if (process.platform === 'darwin') {
      const signed = runProcessSync('codesign', ['--force', '--sign', '-', binary], {
        stdio: 'inherit'
      })
      if (signed.error || signed.status !== 0) {
        throw signed.error ?? new Error('Chrome Bridge host signing failed')
      }
    }
    await rename(binary, path.join(output, name))
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function buildChromeBridge({
  output = defaultOutput,
  rust = process.platform !== 'win32'
} = {}) {
  await mkdir(output, { recursive: true })
  await Promise.all([buildExtension(path.join(output, 'extension')), buildNodeEntries(output)])
  if (rust) {
    await buildRustHost(path.join(output, 'bin'))
  }
  console.log(`[chrome-bridge] Built Chrome Bridge -> ${output}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildChromeBridge()
}
