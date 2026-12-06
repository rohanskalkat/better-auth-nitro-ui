export type MaybePromise<T> = T | Promise<T>

/**
 * Async-first storage used by the Nitro client for cookies and cached session
 * data. Synchronous stores satisfy this contract naturally because their
 * return values can be awaited.
 */
export interface NitroAuthStorage {
  getItem(key: string): MaybePromise<string | null>
  setItem(key: string, value: string): MaybePromise<void>
  removeItem?(key: string): MaybePromise<void>
}

/**
 * Some native stores do not support colons in keys.
 */
export function normalizeCookieName(name: string) {
  return name.replace(/:/g, '_')
}

const STORAGE_VALUE_LIMIT = 1800
const MAX_STORAGE_CHUNKS = 100
const CHUNK_MARKER = '\u0001ba-chunks:'

function utf8Length(character: string) {
  const codePoint = character.codePointAt(0) ?? 0
  if (codePoint <= 0x7f) return 1
  if (codePoint <= 0x7ff) return 2
  if (codePoint <= 0xffff) return 3
  return 4
}

export function splitStorageValue(value: string) {
  const chunks: string[] = []
  let start = 0
  let end = 0
  let bytes = 0
  for (const character of value) {
    const characterBytes = utf8Length(character)
    if (bytes + characterBytes > STORAGE_VALUE_LIMIT) {
      chunks.push(value.slice(start, end))
      start = end
      bytes = 0
    }
    bytes += characterBytes
    end += character.length
  }
  chunks.push(value.slice(start))
  return chunks
}

function parseChunkCount(value: string) {
  const count = Number(value)
  return Number.isInteger(count) && count >= 1 && count <= MAX_STORAGE_CHUNKS
    ? count
    : null
}

function parseChunkMarker(value: string) {
  if (!value.startsWith(CHUNK_MARKER)) return null
  const count = parseChunkCount(value.slice(CHUNK_MARKER.length))
  return count === null ? null : count
}

interface KeyState {
  pending: Promise<unknown> | null
}

const storageStates = new WeakMap<NitroAuthStorage, Map<string, KeyState>>()

function getState(storage: NitroAuthStorage, key: string) {
  let states = storageStates.get(storage)
  if (!states) {
    states = new Map()
    storageStates.set(storage, states)
  }
  let state = states.get(key)
  if (!state) {
    state = { pending: null }
    states.set(key, state)
  }
  return state
}

function enqueue<Result>(
  state: KeyState,
  operation: () => Promise<Result>,
): Promise<Result> {
  const previous = state.pending ?? Promise.resolve()
  const queued = previous.then(operation, operation)
  state.pending = queued
  const cleanup = () => {
    if (state.pending === queued) state.pending = null
  }
  void queued.then(cleanup, cleanup)
  return queued
}

async function removeStoredKey(storage: NitroAuthStorage, key: string) {
  if (storage.removeItem) {
    await storage.removeItem(key)
  } else {
    // Preserve the Better Auth tombstone convention for stores without a
    // removal primitive.
    await storage.setItem(key, '')
  }
}

async function readStoredValue(
  storage: NitroAuthStorage,
  key: string,
): Promise<string | null> {
  const baseValue = await storage.getItem(key)
  if (baseValue == null) return null
  const count = parseChunkMarker(baseValue)
  if (count === null) return baseValue
  let value = ''
  for (let index = 0; index < count; index++) {
    const chunk = await storage.getItem(`${key}.${index}`)
    if (!chunk) return null
    value += chunk
  }
  return value
}

async function writeStoredValue(
  storage: NitroAuthStorage,
  key: string,
  value: string,
) {
  const chunks = splitStorageValue(value)
  if (chunks.length > MAX_STORAGE_CHUNKS) {
    throw new Error(
      `Storage value requires ${chunks.length} chunks, exceeding the limit of ${MAX_STORAGE_CHUNKS}`,
    )
  }

  if (chunks.length === 1) {
    await storage.setItem(key, value)
  } else {
    // Write data chunks before publishing the marker so readers never treat a
    // partial write as a complete value.
    for (const [index, chunk] of chunks.entries()) {
      await storage.setItem(`${key}.${index}`, chunk)
    }
    await storage.setItem(key, `${CHUNK_MARKER}${chunks.length}`)
  }

  // Remove contiguous chunks left by earlier larger values. Tombstones are
  // intentional for stores without an explicit removal primitive.
  for (let index = chunks.length === 1 ? 0 : chunks.length; index < MAX_STORAGE_CHUNKS; index++) {
    const chunkKey = `${key}.${index}`
    const existing = await storage.getItem(chunkKey)
    if (!existing) break
    await removeStoredKey(storage, chunkKey)
  }
}

export interface ManagedNitroAuthStorage {
  getItem(name: string): Promise<string | null>
  setItem(name: string, value: string): Promise<void>
  updateItem(
    name: string,
    update: (currentValue: string | null) => string,
  ): Promise<{ previousValue: string | null; value: string } | null>
}

/**
 * Wraps application storage with key normalization, native-store-sized
 * chunking, and serialized per-key access.
 */
export function createManagedStorage(storage: NitroAuthStorage): ManagedNitroAuthStorage {
  const getItem = (name: string) => {
    const key = normalizeCookieName(name)
    return enqueue(getState(storage, key), () => readStoredValue(storage, key))
  }

  const write = (
    name: string,
    produce: (currentValue: string | null) => string,
  ) => {
    const key = normalizeCookieName(name)
    return enqueue(getState(storage, key), async () => {
      const previousValue = await readStoredValue(storage, key)
      const value = produce(previousValue)
      await writeStoredValue(storage, key, value)
      return { previousValue, value }
    })
  }

  return {
    getItem,
    async setItem(name, value) {
      await write(name, () => value)
    },
    updateItem(name, update) {
      return write(name, update).catch(() => null)
    },
  }
}
