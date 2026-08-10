// Rasterises assets/*.svg into the PNG sizes the web app manifest and iOS need.
// Run with `npm run icons` after editing either SVG.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'public')

const targets = [
  { svg: 'icon.svg', out: 'icon-192.png', size: 192 },
  { svg: 'icon.svg', out: 'icon-512.png', size: 512 },
  { svg: 'icon.svg', out: 'apple-touch-icon.png', size: 180 },
  { svg: 'icon-maskable.svg', out: 'icon-512-maskable.png', size: 512 },
]

await mkdir(outDir, { recursive: true })

for (const { svg, out, size } of targets) {
  const source = await readFile(join(root, 'assets', svg))
  await sharp(source, { density: 384 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(join(outDir, out))
  console.log(`  ${out}  ${size}x${size}`)
}

// The favicon is the same mark, served as SVG so it stays crisp at any size.
await writeFile(
  join(outDir, 'favicon.svg'),
  await readFile(join(root, 'assets', 'icon.svg')),
)
console.log('  favicon.svg')
