import { createAuthClient } from 'better-auth/react'
import { nitroClient } from 'better-auth-nitro-ui/client'
import { createKeychainStorage } from 'better-auth-nitro-ui/adapters/keychain'
import { Platform } from 'nitro-ui-core'

// Android emulators reach the host machine through 10.0.2.2. iOS simulators
// share the host loopback interface. For a physical device, replace this with
// the machine's LAN address and make BETTER_AUTH_URL match that address.
const baseURL = Platform.select({
  ios: 'http://127.0.0.1:8787/api/auth',
  android: 'http://10.0.2.2:8787/api/auth',
})

export const authClient = createAuthClient({
  baseURL,
  plugins: [
    nitroClient({
      scheme: 'authexample',
      storage: createKeychainStorage({
        servicePrefix: 'com.betterauthnitro.example.auth',
      }),
    }),
  ],
})
