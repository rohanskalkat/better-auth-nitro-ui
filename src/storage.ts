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

/**
 * UTF-8 byte budget per stored chunk. Some native stores reject large values,
 * so larger strings are split across keys.
 */
const STORAGE_VALUE_LIMIT = 1800
const MAX_STORAGE_CHUNKS = 100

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

/**
 * Marks a base key whose value is split across multiple storage keys. Legacy
 * markers contain only the chunk count. Current markers also identify the
 * active slot and retain the previous slot's chunk count for recovery.
 */
const CHUNK_MARKER = '\u0001ba-chunks:'

type ChunkSlot = 0 | 1
const CHUNK_SLOTS = [null, 0, 1] as const

interface ChunkMarker {
  count: number
  slot: ChunkSlot | null
  fallbackCount: number | null
}

function parseChunkCount(value: string | undefined): number | null {
  if (value === undefined) return null
  const count = Number(value)
  if (!Number.isInteger(count) || count < 1 || count > MAX_STORAGE_CHUNKS) {
    return null
  }
  return count
}

function parseChunkMarker(baseValue: string): ChunkMarker | null {
  const parts = baseValue.slice(CHUNK_MARKER.length).split(':')
  if (parts.length > 3) return null
  const [countValue, slotValue, fallbackCountValue] = parts
  const count = parseChunkCount(countValue)
  if (count === null) return null
  if (slotValue === undefined) {
    return fallbackCountValue === undefined
      ? { count, slot: null, fallbackCount: null }
      : null
  }
  if (slotValue !== '0' && slotValue !== '1') return null
  const fallbackCount = parseChunkCount(fallbackCountValue)
  if (fallbackCountValue !== undefined && fallbackCount === null) return null
  return {
    count,
    slot: slotValue === '0' ? 0 : 1,
    fallbackCount,
  }
}

function getChunkKey(key: string, marker: ChunkMarker, index: number) {
  return marker.slot === null
    ? `${key}.${index}`
    : `${key}.${marker.slot}.${index}`
}

function getOtherSlot(slot: ChunkSlot): ChunkSlot {
  return slot === 0 ? 1 : 0
}

function serializeChunkMarker(marker: ChunkMarker) {
  if (marker.slot === null) return `${CHUNK_MARKER}${marker.count}`
  const fallback = marker.fallbackCount === null ? '' : `:${marker.fallbackCount}`
  return `${CHUNK_MARKER}${marker.count}:${marker.slot}${fallback}`
}

async function readChunks(
  storage: NitroAuthStorage,
  key: string,
  marker: ChunkMarker,
): Promise<string | null> {
  let value = ''
  for (let index = 0; index < marker.count; index++) {
    const chunk = await storage.getItem(getChunkKey(key, marker, index))
    if (!chunk) return null
    value += chunk
  }
  return value
}

async function readStoredValueWithBase(
  storage: NitroAuthStorage,
  key: string,
  baseValue: string | null,
): Promise<string | null> {
  if (baseValue == null || !baseValue.startsWith(CHUNK_MARKER)) return baseValue
  const marker = parseChunkMarker(baseValue)
  if (!marker) return null
  const value = await readChunks(storage, key, marker)
  if (value !== null || marker.slot === null || marker.fallbackCount === null) {
    return value
  }
  // A multi-chunk write can be interrupted after some chunks in the new slot
  // are written but before the new marker is published. If the partially
  // written slot has already been published by a later interrupted write, use
  // the retained previous slot as a fallback.
  return readChunks(storage, key, {
    count: marker.fallbackCount,
    slot: getOtherSlot(marker.slot),
    fallbackCount: null,
  })
}

async function readStoredValue(
  storage: NitroAuthStorage,
  key: string,
): Promise<string | null> {
  return readStoredValueWithBase(storage, key, await storage.getItem(key))
}

interface ChunkCleanupRange {
  prefix: string
  start: number
  end: number
}

function getStorageWritePlan(
  key: string,
  value: string,
  currentBaseValue: string | null,
): { writes: [key: string, value: string][]; cleanup: ChunkCleanupRange[] } {
  const currentMarker = currentBaseValue?.startsWith(CHUNK_MARKER)
    ? parseChunkMarker(currentBaseValue)
    : null
  const chunks = splitStorageValue(value)
  if (chunks.length === 1) {
    return {
      writes: [[key, value]],
      cleanup: getUnusedChunkRanges(key, currentMarker, null),
    }
  }

  const count = chunks.length
  if (count > MAX_STORAGE_CHUNKS) {
    throw new Error(
      `Storage value requires ${count} chunks, exceeding the limit of ${MAX_STORAGE_CHUNKS}`,
    )
  }
  const slot: ChunkSlot = currentMarker?.slot === 0 ? 1 : 0
  const marker: ChunkMarker = {
    count,
    slot,
    fallbackCount: currentMarker?.slot == null ? null : currentMarker.count,
  }
  const writes: [string, string][] = []
  if (currentMarker?.slot != null && currentMarker.fallbackCount !== null) {
    // The fallback slot becomes the next write target. Stop readers from using
    // it until the new value is complete.
    writes.push([
      key,
      serializeChunkMarker({ ...currentMarker, fallbackCount: null }),
    ])
  }
  for (const [index, chunk] of chunks.entries()) {
    writes.push([getChunkKey(key, marker, index), chunk])
  }
  writes.push([key, serializeChunkMarker(marker)])
  return { writes, cleanup: getUnusedChunkRanges(key, currentMarker, marker) }
}

function getSlotChunkCount(marker: ChunkMarker | null, slot: ChunkSlot | null) {
  if (!marker) return 0
  if (marker.slot === slot) return marker.count
  if (marker.slot === null || slot === null) return 0
  return marker.fallbackCount ?? 0
}

function getUnusedChunkRanges(
  key: string,
  previousMarker: ChunkMarker | null,
  marker: ChunkMarker | null,
): ChunkCleanupRange[] {
  return CHUNK_SLOTS.map((slot) => ({
    prefix: slot === null ? key : `${key}.${slot}`,
    start: getSlotChunkCount(marker, slot),
    end: getSlotChunkCount(previousMarker, slot),
  }))
}

interface StorageKeyState {
  pending: Promise<unknown> | null
  cleanupComplete: boolean
}

const storageStates = new WeakMap<NitroAuthStorage, Map<string, StorageKeyState>>()

function getState(storage: NitroAuthStorage, key: string) {
  let states = storageStates.get(storage)
  if (!states) {
    states = new Map()
    storageStates.set(storage, states)
  }
  let state = states.get(key)
  if (!state) {
    state = { pending: null, cleanupComplete: false }
    states.set(key, state)
  }
  return state
}

function enqueue<Result>(
  state: StorageKeyState,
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

const loggedStorageErrors = new Set<string>()

function logStorageError(message: string, error: unknown) {
  // Persistent stores that are entirely unavailable (for example the keychain
  // on an unsigned simulator build) otherwise log on every operation.
  if (loggedStorageErrors.has(message)) return
  loggedStorageErrors.add(message)
  console.error(`[better-auth-nitro-ui] ${message}`, error)
}

async function writeStoredValue(
  storage: NitroAuthStorage,
  key: string,
  value: string,
  currentBaseValue: string | null,
) {
  const state = getState(storage, key)
  const { writes, cleanup } = getStorageWritePlan(key, value, currentBaseValue)
  for (const [writeKey, writeValue] of writes) {
    await storage.setItem(writeKey, writeValue)
  }

  try {
    const scanContiguousOrphans = !state.cleanupComplete
    for (const { prefix, start, end } of cleanup) {
      if (scanContiguousOrphans) {
        const orphanStart = Math.max(start, end)
        let orphanEnd = orphanStart
        for (; orphanEnd < MAX_STORAGE_CHUNKS; orphanEnd++) {
          const chunk = await storage.getItem(`${prefix}.${orphanEnd}`)
          if (!chunk) break
        }
        for (let index = orphanEnd - 1; index >= orphanStart; index--) {
          await removeStoredKey(storage, `${prefix}.${index}`)
        }
      }
      for (let index = end - 1; index >= start; index--) {
        await removeStoredKey(storage, `${prefix}.${index}`)
      }
    }
    state.cleanupComplete = true
  } catch (error) {
    state.cleanupComplete = false
    logStorageError(`failed to clear unused chunks for "${key}"`, error)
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
 * chunking, recoverable multi-chunk writes, and serialized per-key access.
 */
export function createManagedStorage(storage: NitroAuthStorage): ManagedNitroAuthStorage {
  const getItem = (name: string) => {
    const key = normalizeCookieName(name)
    return enqueue(getState(storage, key), async () => {
      try {
        return await readStoredValue(storage, key)
      } catch (error) {
        // Storage is a persistence layer: a read failure (for example the
        // keychain being unavailable on an unsigned simulator build) must not
        // wedge the auth client. Degrade to a cache miss so sessions still
        // work ephemerally, matching how write failures already degrade.
        logStorageError(`failed to read "${key}" from storage`, error)
        return null
      }
    })
  }

  const writeValue = async (
    key: string,
    value: string,
    currentBaseValue?: string | null,
  ): Promise<boolean> => {
    let baseValue = currentBaseValue
    if (baseValue === undefined) {
      try {
        baseValue = await storage.getItem(key)
      } catch (error) {
        getState(storage, key).cleanupComplete = false
        if (splitStorageValue(value).length > 1) {
          logStorageError(`failed to persist "${key}" to storage`, error)
          return false
        }
        baseValue = null
      }
    }

    try {
      await writeStoredValue(storage, key, value, baseValue)
      return true
    } catch (error) {
      getState(storage, key).cleanupComplete = false
      logStorageError(`failed to persist "${key}" to storage`, error)
      return false
    }
  }

  return {
    getItem,
    async setItem(name, value) {
      const key = normalizeCookieName(name)
      await enqueue(getState(storage, key), () => writeValue(key, value))
    },
    updateItem(name, update) {
      const key = normalizeCookieName(name)
      return enqueue(getState(storage, key), async () => {
        try {
          const currentBaseValue = await storage.getItem(key)
          const previousValue = await readStoredValueWithBase(
            storage,
            key,
            currentBaseValue,
          )
          const value = update(previousValue)
          const written = await writeValue(key, value, currentBaseValue)
          return written ? { previousValue, value } : null
        } catch (error) {
          getState(storage, key).cleanupComplete = false
          logStorageError(`failed to update "${key}" in storage`, error)
          return null
        }
      })
    },
  }
}
