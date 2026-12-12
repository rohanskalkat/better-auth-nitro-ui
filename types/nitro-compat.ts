export interface CompatSubscription {
  remove(): void
}

export type AppStateStatus = 'active' | 'background' | 'inactive' | 'unknown' | 'extension'

export interface AppStateStatic {
  readonly isAvailable?: boolean
  readonly currentState: AppStateStatus | null
  addEventListener(
    type: 'change',
    listener: (state: AppStateStatus) => void,
  ): CompatSubscription
}

export interface LinkingUrlEvent {
  url: string
}

export interface LinkingStatic {
  getInitialURL(): Promise<string | null>
  addEventListener(
    type: 'url',
    listener: (event: LinkingUrlEvent) => void,
  ): CompatSubscription
}

export declare const AppState: AppStateStatic | undefined
export declare const Linking: LinkingStatic | undefined
