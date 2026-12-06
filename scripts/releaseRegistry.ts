import { createHash } from 'node:crypto'
import { z } from 'zod'

const registrySchema = z.object({ dist: z.object({ integrity: z.string() }) })

export async function publishedIntegrity(name: string, version: string): Promise<string | undefined> {
  const encodedName = encodeURIComponent(name)
  const url = `https://registry.npmjs.org/${encodedName}/${version}`
  const response = await fetch(url)
  if (response.status === 404) return undefined
  if (response.ok === false) throw new Error(`Registry lookup failed for ${name}: HTTP ${response.status}`)
  const contents: unknown = await response.json()
  const manifest = registrySchema.parse(contents)
  return manifest.dist.integrity
}

export async function archiveIntegrity(path: string): Promise<string> {
  const bytes = await Bun.file(path).arrayBuffer()
  const buffer = Buffer.from(bytes)
  const hash = createHash('sha512')
  hash.update(buffer)
  const digest = hash.digest('base64')
  return `sha512-${digest}`
}
