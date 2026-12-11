export interface AppStateSubscription {
  remove(): void
}

export type AppStateStatus = 'active' | 'background' | 'inactive' | 'unknown' | 'extension'

export declare const AppState: {
  currentState: AppStateStatus | null
  addEventListener(
    type: 'change',
    listener: (state: AppStateStatus) => void,
  ): AppStateSubscription
}
