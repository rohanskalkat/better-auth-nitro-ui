import { existsSync } from 'node:fs'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { archiveIntegrity, publishedIntegrity } from './releaseRegistry'
import { run } from './run'

const dependencySchema = z.record(z.string(), z.string())
const manifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  private: z.boolean().optional(),
  dependencies: dependencySchema.optional(),
  devDependencies: dependencySchema.optional(),
  optionalDependencies: dependencySchema.optional(),
  peerDependencies: dependencySchema.optional(),
  scripts: z.record(z.string(), z.string()).optional(),
  files: z.array(z.string()).optional(),
  publishConfig: z.object({ tag: z.string().default('latest') }).passthrough().optional(),
}).passthrough()
const versionSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
const root = resolve(import.meta.dir, '..')
const outputDirectory = join(root, '.release')
const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    version: { type: 'string' },
    publish: { type: 'boolean', default: false },
    verify: { type: 'boolean', default: false },
  },
})
if (values.publish && values.version !== undefined) {
  throw new Error('Prepare the version with --version, land the release commit, then run with --publish.')
}
const requestedVersion = versionSchema.optional().parse(values.version)

type Manifest = z.infer<typeof manifestSchema>

const manifestPath = join(root, 'package.json')
const manifestContents: unknown = await Bun.file(manifestPath).json()
const manifest = manifestSchema.parse(manifestContents)
if (manifest.private === true) {
  throw new Error('The package manifest is still private.')
}

if (requestedVersion !== undefined) {
  manifest.version = requestedVersion
  await writeFile(manifestPath, `${JSON.stringify(manifest, undefined, 2)}\n`)
  await run(['bun', 'install', '--ignore-scripts'], root)
}

function pathExists(path: string): boolean {
  return existsSync(path)
}

await rm(outputDirectory, { recursive: true, force: true })
const destination = join(outputDirectory, manifest.name)
await mkdir(destination, { recursive: true })
const files = new Set(manifest.files?.slice() ?? ['dist'])
for (const file of files) {
  const sourcePath = join(root, file)
  if (pathExists(sourcePath) === false) throw new Error(`${manifest.name} declares missing file ${file}.`)
  const destinationPath = join(destination, file)
  await mkdir(dirname(destinationPath), { recursive: true })
  await cp(sourcePath, destinationPath, {
    recursive: true,
    dereference: true,
    filter(path) {
      const name = basename(path)
      return name !== '.git' && name !== 'node_modules'
    },
  })
}
delete manifest.devDependencies
delete manifest.scripts
delete manifest.private
manifest.files = Array.from(files)
await writeFile(join(destination, 'package.json'), `${JSON.stringify(manifest, undefined, 2)}\n`)
const archive = join(outputDirectory, `${manifest.name}-${manifest.version}.tgz`)
await run(['bun', 'pm', 'pack', '--ignore-scripts', '--quiet', '--filename', archive], destination)
const tag = manifest.publishConfig?.tag ?? 'latest'
console.log(`Packed ${manifest.name}@${manifest.version} in ${outputDirectory}`)

if (values.publish) {
  await run(['npm', 'whoami'], root)
  const published = await publishedIntegrity(manifest.name, manifest.version)
  const integrity = await archiveIntegrity(archive)
  if (published !== undefined) {
    if (published !== integrity) {
      throw new Error(`${manifest.name}@${manifest.version} already exists with different contents. Use a new version.`)
    }
    console.log(`Already published ${manifest.name}@${manifest.version}`)
  } else {
    console.log(`Publishing ${manifest.name}@${manifest.version}`)
    await run(['npm', 'publish', archive, '--access', 'public', '--tag', tag, '--loglevel', 'warn'], root)
  }
}
if (values.publish || values.verify) {
  const published = await publishedIntegrity(manifest.name, manifest.version)
  if (published === undefined) throw new Error(`${manifest.name}@${manifest.version} is not publicly available yet.`)
  const integrity = await archiveIntegrity(archive)
  if (published !== integrity) throw new Error(`Published contents differ for ${manifest.name}@${manifest.version}.`)
  console.log('Verified package version and contents on npm.')
}
