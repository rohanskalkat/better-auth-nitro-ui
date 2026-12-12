import { describe, expect, it, vi } from 'vitest'

const linkingMock = vi.hoisted(() => {
	const listeners = new Set<(event: { url: string }) => void>()
	return {
		listeners,
		initialUrl: null as string | null,
		available: true,
		Linking: {
			async getInitialURL() {
				return linkingMock.initialUrl
			},
			addEventListener(_type: string, listener: (event: { url: string }) => void) {
				listeners.add(listener)
				return { remove: () => listeners.delete(listener) }
			},
		},
		emit(url: string) {
			for (const listener of [...listeners]) {
				listener({ url })
			}
		},
		reset() {
			listeners.clear()
			this.initialUrl = null
			this.available = true
		},
	}
})

vi.mock('nitro-compat', () => ({
	get Linking() {
		if (!linkingMock.available) {
			throw new Error('unavailable')
		}
		return linkingMock.Linking
	},
}))

import { installDeepLinkConsumption, mergeDeepLinkCookie } from '../src/deep-links'
import type { ManagedNitroAuthStorage } from '../src/storage'

function memoryManagedStorage(initial?: string) {
	const values = new Map<string, string>()
	if (initial !== undefined) values.set('better-auth_cookie', initial)
	const storage: ManagedNitroAuthStorage = {
		async getItem(name: string) {
			return values.get(name) ?? null
		},
		async setItem(name: string, value: string) {
			values.set(name, value)
		},
		async updateItem(name: string, update: (currentValue: string | null) => string) {
			const previousValue = values.get(name) ?? null
			const value = update(previousValue)
			values.set(name, value)
			return { previousValue, value }
		},
	}
	return { storage, values }
}

const cookiePayload =
	'better-auth.session_token=session-value%3B%20Path%3D%2F%3B%20HttpOnly'

describe('mergeDeepLinkCookie', () => {
	it('merges cookies from trusted same-scheme links', async () => {
		const { storage, values } = memoryManagedStorage()
		const merged = await mergeDeepLinkCookie(
			`example://auth?cookie=${encodeURIComponent(cookiePayload)}`,
			'example',
			storage,
			'better-auth_cookie',
		)
		expect(merged).toBe(true)
		expect(values.get('better-auth_cookie')).toContain('session_token')
	})

	it('rejects foreign schemes, missing cookies, and malformed URLs', async () => {
		const { storage, values } = memoryManagedStorage()
		const trusted = `example://auth?cookie=${encodeURIComponent(cookiePayload)}`
		expect(
			await mergeDeepLinkCookie(
				trusted.replace('example://', 'evil://'),
				'example',
				storage,
				'better-auth_cookie',
			),
		).toBe(false)
		expect(await mergeDeepLinkCookie('example://auth', 'example', storage, 'better-auth_cookie')).toBe(false)
		expect(await mergeDeepLinkCookie('::not a url', 'example', storage, 'better-auth_cookie')).toBe(false)
		expect(values.size).toBe(0)
	})

	it('normalizes mixed-case and whitespace-padded schemes and rejects blank schemes', async () => {
		const { storage, values } = memoryManagedStorage()
		expect(
			await mergeDeepLinkCookie(
				`MyApp://auth?cookie=${encodeURIComponent(cookiePayload)}`,
				'  MyApp  ',
				storage,
				'better-auth_cookie',
			),
		).toBe(true)
		expect(values.get('better-auth_cookie')).toContain('session_token')

		const lowerResult = await mergeDeepLinkCookie(
			`myapp://auth?cookie=${encodeURIComponent(cookiePayload)}`,
			'MyApp',
			storage,
			'better-auth_cookie',
		)
		expect(lowerResult).toBe(true)

		expect(
			await mergeDeepLinkCookie(
				`myapp://auth?cookie=${encodeURIComponent(cookiePayload)}`,
				'   ',
				storage,
				'better-auth_cookie',
			),
		).toBe(false)
	})
})

describe('installDeepLinkConsumption', () => {
	it('consumes the cold-start link and notifies', async () => {
		linkingMock.reset()
		linkingMock.initialUrl = `example://auth?cookie=${encodeURIComponent(cookiePayload)}`
		const { storage, values } = memoryManagedStorage()
		const notify = vi.fn()
		installDeepLinkConsumption({
			nativeScheme: 'example',
			storage,
			cookieName: 'better-auth_cookie',
			notify,
		})
		await vi.waitFor(() => {
			expect(values.get('better-auth_cookie')).toContain('session_token')
		})
		expect(notify).toHaveBeenCalled()
	})

	it('consumes warm links and ignores untrusted ones', async () => {
		linkingMock.reset()
		const { storage, values } = memoryManagedStorage()
		const notify = vi.fn()
		installDeepLinkConsumption({
			nativeScheme: 'example',
			storage,
			cookieName: 'better-auth_cookie',
			notify,
		})
		await vi.waitFor(() => {
			expect(linkingMock.listeners.size).toBe(1)
		})
		linkingMock.emit(`evil://auth?cookie=${encodeURIComponent(cookiePayload)}`)
		await new Promise((resolve) => setTimeout(resolve, 20))
		expect(values.size).toBe(0)
		linkingMock.emit(`example://auth?cookie=${encodeURIComponent(cookiePayload)}`)
		await vi.waitFor(() => {
			expect(notify).toHaveBeenCalledTimes(1)
		})
		expect(values.get('better-auth_cookie')).toContain('session_token')
	})

	it('does nothing when nitro-compat is unavailable', async () => {
		linkingMock.reset()
		linkingMock.available = false
		const { storage } = memoryManagedStorage()
		const notify = vi.fn()
		installDeepLinkConsumption({
			nativeScheme: 'example',
			storage,
			cookieName: 'better-auth_cookie',
			notify,
		})
		await new Promise((resolve) => setTimeout(resolve, 30))
		expect(linkingMock.listeners.size).toBe(0)
		expect(notify).not.toHaveBeenCalled()
	})
})
