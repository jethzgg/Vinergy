import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const envDir = fileURLToPath(new URL('../', import.meta.url))

function precacheProductionShell() {
  return {
    name: 'vinergy-precache-shell',
    apply: 'build',
    async generateBundle(_options, bundle) {
      const source = await readFile(new URL('./public/sw.js', import.meta.url), 'utf8')
      const assets = Object.keys(bundle)
        .filter(fileName => /\.(?:js|css)$/.test(fileName))
        .sort()
        .map(fileName => '/' + fileName)
      const iconDirectory = new URL('./public/icons/', import.meta.url)
      const icons = await readdir(iconDirectory, { withFileTypes: true })
      const fixedShellFiles = [
        new URL('./index.html', import.meta.url),
        new URL('./public/manifest.webmanifest', import.meta.url),
        new URL('./public/favicon.svg', import.meta.url),
        ...icons.filter(icon => icon.isFile()).map(icon => icon.name).sort().map(name => new URL(name, iconDirectory)),
      ]
      const contents = await Promise.all(fixedShellFiles.map(file => readFile(file)))
      const digest = createHash('sha256').update(source).update(JSON.stringify(assets))
      for (const content of contents) digest.update(content)
      const version = digest.digest('hex').slice(0, 12)
      const buildConfig = "const BUILD = { version: 'dev', assets: [] }"
      if (!source.includes(buildConfig)) throw new Error('Missing build configuration in sw.js')
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source.replace(buildConfig, () => 'const BUILD = ' + JSON.stringify({ version, assets })),
      })
    },
  }
}

export default defineConfig({
  envDir,
  plugins: [react(), tailwindcss(), precacheProductionShell()],
  server: { port: 5173 },
})
