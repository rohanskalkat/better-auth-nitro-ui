import type { ClientStore } from '@better-auth/core'

export interface SocialSignInCompletion {
  provider?: string | undefined
  callbackUrl: string
}

export type LastLoginMethodRecorder = (
  completion: SocialSignInCompletion,
) => Promise<void> | void

const recorders = new WeakMap<ClientStore, LastLoginMethodRecorder>()

export function registerLastLoginMethodRecorder(
  store: ClientStore,
  recorder: LastLoginMethodRecorder,
): void {
  recorders.set(store, recorder)
}

export async function notifyLastLoginMethod(
  store: ClientStore | null,
  completion: SocialSignInCompletion,
): Promise<void> {
  if (!store) return
  const recorder = recorders.get(store)
  if (!recorder) return
  await recorder(completion)
}
