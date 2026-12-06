import { useCallback, useMemo, useState } from 'react'
import {
  TapGestureRecognizer,
  Text,
  TextInput,
  useColorScheme,
  useKeyboardInset,
  useSafeAreaInsets,
  View,
} from 'nitro-ui-renderer'
import { authClient } from './auth'

type ButtonProps = {
  title: string
  onPress: () => void
  disabled?: boolean
  variant?: 'primary' | 'secondary'
}

function Button({ title, onPress, disabled = false, variant = 'primary' }: ButtonProps) {
  const colorScheme = useColorScheme()
  const recognizers = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      if (!disabled) onPress()
    }
    return [gesture]
  }, [disabled, onPress])
  const primary = variant === 'primary'
  return (
    <View
      gestureRecognizers={recognizers}
      layout={{
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 12,
        minHeight: 48,
        paddingHorizontal: 18,
        width: 280,
      }}
      style={{
        background: primary
          ? '#2563eb'
          : colorScheme === 'dark'
            ? 'rgba(255,255,255,0.12)'
            : 'rgba(15,23,42,0.08)',
        cornerRadius: 14,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text color={primary ? 'white' : colorScheme === 'dark' ? 'white' : '#0f172a'} fontSize={16} fontWeight="semibold">
        {title}
      </Text>
    </View>
  )
}

function Field(props: {
  defaultValue?: string
  onChange: (text: string) => void
  placeholder: string
}) {
  const colorScheme = useColorScheme()
  return (
    <TextInput
      defaultValue={props.defaultValue}
      onTextChanged={(change) => props.onChange(change.text)}
      placeholder={props.placeholder}
      layout={{
        marginTop: 12,
        paddingHorizontal: 14,
        width: 280,
      }}
      style={{
        background: colorScheme === 'dark' ? 'rgba(248,250,252,0.92)' : 'rgba(15,23,42,0.07)',
        cornerRadius: 12,
      }}
    />
  )
}

function SignedInScreen() {
  const colorScheme = useColorScheme()
  const session = authClient.useSession()
  const [message, setMessage] = useState('')
  const signOut = useCallback(() => {
    void authClient.signOut().then(({ error }) => {
      setMessage(error ? error.message ?? 'Sign out failed' : 'Signed out')
    })
  }, [])
  const email = session.data?.user.email ?? ''
  const name = session.data?.user.name ?? 'Signed-in user'
  return (
    <>
      <Text fontSize={28} fontWeight="bold" color={colorScheme === 'dark' ? 'white' : '#0f172a'}>
        Welcome
      </Text>
      <Text color={colorScheme === 'dark' ? '#cbd5e1' : '#475569'} layout={{ marginTop: 8 }}>
        {name}
      </Text>
      <Text color={colorScheme === 'dark' ? '#94a3b8' : '#64748b'} layout={{ marginTop: 4 }}>
        {email}
      </Text>
      <Text color={colorScheme === 'dark' ? '#94a3b8' : '#64748b'} layout={{ marginTop: 18, maxWidth: 300 }}>
        This session was restored through the Nitro keychain-backed Better Auth storage adapter.
      </Text>
      <Button title="Sign out" onPress={signOut} />
      {message ? <Text color="#64748b" layout={{ marginTop: 12 }}>{message}</Text> : null}
    </>
  )
}

function AuthScreen() {
  const colorScheme = useColorScheme()
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-up')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  const submit = useCallback(() => {
    setPending(true)
    setMessage('')
    const request = mode === 'sign-up'
      ? authClient.signUp.email({ email, password, name: name || 'Nitro User' })
      : authClient.signIn.email({ email, password })
    void request
      .then(({ error }) => {
        if (error) setMessage(error.message ?? 'Authentication failed')
      })
      .catch((error: unknown) => {
        setMessage(error instanceof Error ? error.message : 'Authentication failed')
      })
      .finally(() => setPending(false))
  }, [email, mode, name, password])

  const signInWithGoogle = useCallback(() => {
    setPending(true)
    setMessage('')
    void authClient.signIn
      .social({ provider: 'google', callbackURL: '/auth' })
      .then(({ error }) => {
        if (error) setMessage(error.message ?? 'Google sign-in is not configured')
      })
      .catch((error: unknown) => {
        setMessage(error instanceof Error ? error.message : 'Google sign-in failed')
      })
      .finally(() => setPending(false))
  }, [])

  const toggleMode = useCallback(() => {
    setMode((current) => current === 'sign-up' ? 'sign-in' : 'sign-up')
    setMessage('')
  }, [])

  return (
    <>
      <Text fontSize={28} fontWeight="bold" color={colorScheme === 'dark' ? 'white' : '#0f172a'}>
        Better Auth
      </Text>
      <Text color={colorScheme === 'dark' ? '#94a3b8' : '#64748b'} layout={{ marginTop: 8, maxWidth: 300 }}>
        NitroUI example backed by Hono, libsql, and Drizzle.
      </Text>
      {mode === 'sign-up' ? <Field placeholder="Name" onChange={setName} /> : null}
      <Field placeholder="Email" onChange={setEmail} />
      <Field placeholder="Password" onChange={setPassword} />
      <Button
        title={pending ? 'Working…' : mode === 'sign-up' ? 'Create account' : 'Sign in'}
        onPress={submit}
        disabled={pending || !email || !password}
      />
      <Button
        title={mode === 'sign-up' ? 'Already have an account?' : 'Need an account?'}
        onPress={toggleMode}
        variant="secondary"
      />
      <Button title="Sign in with Google" onPress={signInWithGoogle} disabled={pending} variant="secondary" />
      {message ? (
        <Text color="#dc2626" layout={{ marginTop: 12, maxWidth: 300 }}>
          {message}
        </Text>
      ) : null}
    </>
  )
}

export function App() {
  const colorScheme = useColorScheme()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const session = authClient.useSession()
  return (
    <View
      layout={{
        alignItems: 'center',
        flex: 1,
        justifyContent: 'center',
        paddingBottom: insets.bottom + keyboardInset + 24,
        paddingHorizontal: 24,
        paddingTop: insets.top + 24,
      }}
      style={{ background: colorScheme === 'dark' ? '#020617' : '#f8fafc' }}
    >
      {session.isPending ? (
        <Text color={colorScheme === 'dark' ? 'white' : '#0f172a'}>Restoring session…</Text>
      ) : session.data ? (
        <SignedInScreen />
      ) : (
        <AuthScreen />
      )}
    </View>
  )
}
