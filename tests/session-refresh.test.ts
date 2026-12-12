import { afterEach, describe, expect, it, vi } from 'vitest'

const appStateMock = vi.hoisted(() => {
	const listeners = new Set<(state: string) => void>()
	return {
		listeners,
		subscriptions: [] as { remove(): void }[],
		available: true,
		AppState: {
			addEventListener(_type: string, listener: (state: string) => void) {
				listeners.add(listener)
				const subscription = {
					remove: () => {
						listeners.delete(listener)
					},
				}
				return subscription
			},
		},
		emit(state: string) {
			for (const listener of [...listeners]) {
				listener(state)
			}
		},
		reset() {
			listeners.clear()
			this.available = true
		},
	}
})

vi.mock('nitro-compat', () => ({
	get AppState() {
		if (!appStateMock.available) {
			throw new Error('unavailable')
		}
		return appStateMock.AppState
	},
}))

import {
	installNitroFocusManager,
	uninstallNitroFocusManagerForTests,
} from '../src/session-refresh'

const kFocusManager = Symbol.for('better-auth:focus-manager')

type Manager = {
	subscribe(listener: (focused: boolean) => void): () => void
	setup(): () => void
	setFocused(focused: boolean): void
}

function globalManager(): Manager | undefined {
	return (globalThis as Record<symbol, Manager | undefined>)[kFocusManager]
}

describe('installNitroFocusManager', () => {
	afterEach(() => {
		uninstallNitroFocusManagerForTests()
		appStateMock.reset()
	})

	it('replaces the global focus manager exactly once', () => {
		installNitroFocusManager()
		const first = globalManager()
		expect(first).toBeDefined()
		installNitroFocusManager()
		expect(globalManager()).toBe(first)
	})

	it('fires focus events only on transitions into the foreground', async () => {
		installNitroFocusManager()
		const manager = globalManager()
		if (!manager) throw new Error('manager missing')
		const events: boolean[] = []
		manager.subscribe((focused) => {
			events.push(focused)
		})
		manager.setup()
		await vi.waitFor(() => {
			expect(appStateMock.listeners.size).toBe(1)
		})

		// The app starts foregrounded, so the first active transition is not
		// a foreground *return* and must not fire.
		appStateMock.emit('active')
		expect(events).toEqual([])

		appStateMock.emit('inactive')
		appStateMock.emit('background')
		expect(events).toEqual([])

		appStateMock.emit('active')
		expect(events).toEqual([true])

		// Repeated active signals without a backgrounding are not transitions.
		appStateMock.emit('active')
		expect(events).toEqual([true])
	})

	it('fires focus on macOS window refocus transitions (active -> inactive -> active)', async () => {
		installNitroFocusManager()
		const manager = globalManager()
		if (!manager) throw new Error('manager missing')
		const events: boolean[] = []
		manager.subscribe((focused) => {
			events.push(focused)
		})
		manager.setup()
		await vi.waitFor(() => {
			expect(appStateMock.listeners.size).toBe(1)
		})

		appStateMock.emit('inactive')
		expect(events).toEqual([])

		appStateMock.emit('active')
		expect(events).toEqual([true])

		appStateMock.emit('active')
		expect(events).toEqual([true])
	})

	it('stops firing after cleanup and stays quiet without nitro-compat', async () => {
		installNitroFocusManager()
		const manager = globalManager()
		if (!manager) throw new Error('manager missing')
		const events: boolean[] = []
		manager.subscribe((focused) => {
			events.push(focused)
		})
		const cleanup = manager.setup()
		await vi.waitFor(() => {
			expect(appStateMock.listeners.size).toBe(1)
		})
		cleanup()
		appStateMock.emit('background')
		appStateMock.emit('active')
		expect(events).toEqual([])
	})
})
