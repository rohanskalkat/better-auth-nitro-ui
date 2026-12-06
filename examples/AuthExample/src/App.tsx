import { useCallback, useMemo, useRef, useState } from 'react'
import { isLiquidGlassSupported, LiquidGlassView } from 'nitro-ui-glass'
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

const glass = isLiquidGlassSupported

function useAccent() {
  const dark = useColorScheme() === 'dark'
  return {
    dark,
    accent: dark ? '#0a84ff' : '#007aff',
    label: dark ? 'white' : '#1c1c1e',
    secondaryLabel: dark ? '#98989f' : '#6c6c70',
    destructive: dark ? '#ff453a' : '#ff3b30',
    separator: dark ? 'rgba(255,255,255,0.14)' : 'rgba(60,60,67,0.12)',
    fieldFill: dark ? 'rgba(118,118,128,0.24)' : 'rgba(118,118,128,0.12)',
    buttonFill: dark ? '#0a84ff' : '#007aff',
    screenGradient: dark
      ? { type: 'linear-gradient' as const, colors: ['#13131e', '#1c2a4a', '#13131e'] }
      : { type: 'linear-gradient' as const, colors: ['#e8ecf5', '#d5e0f5', '#eef1f8'] },
  }
}

function useTap(onPress: () => void, disabled = false) {
  // Keep one native recognizer per mount: onPress/disabled change every render,
  // so depending on them would allocate a new TapGestureRecognizer per keystroke.
  const latest = useRef({ onPress, disabled })
  latest.current = { onPress, disabled }
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      if (!latest.current.disabled) latest.current.onPress()
    }
    return [gesture]
  }, [])
}

function CapsuleButton(props: {
  title: string
  onPress: () => void
  disabled?: boolean
  tint?: string
  labelColor?: string
}) {
  const colors = useAccent()
  const recognizers = useTap(props.onPress, props.disabled)
  const tinted = props.tint !== undefined
  return (
    <LiquidGlassView
      interactive
      gestureRecognizers={recognizers}
      tintColor={glass && tinted ? props.tint : undefined}
      layout={{
        alignItems: 'center',
        alignSelf: 'stretch',
        justifyContent: 'center',
        height: 52,
      }}
      style={{
        cornerRadius: 26,
        background: glass
          ? tinted
            ? undefined
            : colors.fieldFill
          : tinted
            ? colors.buttonFill
            : colors.fieldFill,
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Text
        color={props.labelColor ?? (tinted ? 'white' : colors.label)}
        fontSize={17}
        fontWeight="semibold"
      >
        {props.title}
      </Text>
    </LiquidGlassView>
  )
}

function Field(props: {
  defaultValue?: string
  onChange: (text: string) => void
  placeholder: string
}) {
  return (
    <TextInput
      defaultValue={props.defaultValue}
      onTextChanged={(change) => props.onChange(change.text)}
      placeholder={props.placeholder}
      layout={{
        alignSelf: 'stretch',
        height: 50,
        paddingHorizontal: 16,
      }}
    />
  )
}

function FieldGroup(props: { children: React.ReactNode }) {
  const colors = useAccent()
  return (
    <LiquidGlassView
      layout={{ alignSelf: 'stretch' }}
      style={{
        cornerRadius: 18,
        background: glass ? undefined : colors.fieldFill,
      }}
    >
      <View layout={{ alignSelf: 'stretch' }}>{props.children}</View>
    </LiquidGlassView>
  )
}

function Separator() {
  const colors = useAccent()
  return (
    <View
      layout={{ alignSelf: 'stretch', height: 1, marginHorizontal: 14 }}
      style={{ background: colors.separator }}
    />
  )
}

function SignedInScreen(props: { email?: string; name?: string; onSignOut: () => void; pending: boolean }) {
  const colors = useAccent()
  return (
    <View layout={{ alignSelf: 'stretch', gap: 20 }}>
      <View layout={{ alignSelf: 'stretch', gap: 4 }}>
        <Text fontSize={34} fontWeight="bold" color={colors.label}>
          Welcome
        </Text>
        <Text fontSize={15} color={colors.secondaryLabel}>
          Signed in through NitroUI keychain-backed storage.
        </Text>
      </View>
      <LiquidGlassView
        layout={{ alignSelf: 'stretch', padding: 18, gap: 4 }}
        style={{ cornerRadius: 18, background: glass ? undefined : colors.fieldFill }}
      >
        <Text fontSize={13} color={colors.secondaryLabel}>
          NAME
        </Text>
        <Text fontSize={17} color={colors.label}>
          {props.name || '—'}
        </Text>
        <View layout={{ height: 12 }} />
        <Text fontSize={13} color={colors.secondaryLabel}>
          EMAIL
        </Text>
        <Text fontSize={17} color={colors.label}>
          {props.email || '—'}
        </Text>
      </LiquidGlassView>
      <CapsuleButton title={props.pending ? 'Working…' : 'Sign out'} onPress={props.onSignOut} disabled={props.pending} />
    </View>
  )
}

function AuthScreen() {
  const colors = useAccent()
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in')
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

  const toggleRecognizers = useTap(toggleMode)

  const fields = mode === 'sign-up'
    ? [
      <Field key="name" placeholder="Name" onChange={setName} />,
      <Separator key="s1" />,
      <Field key="email" placeholder="Email" onChange={setEmail} />,
      <Separator key="s2" />,
      <Field key="password" placeholder="Password" onChange={setPassword} />,
    ]
    : [
      <Field key="email" placeholder="Email" onChange={setEmail} />,
      <Separator key="s1" />,
      <Field key="password" placeholder="Password" onChange={setPassword} />,
    ]

  return (
    <View layout={{ alignSelf: 'stretch', gap: 20 }}>
      <View layout={{ alignSelf: 'stretch', gap: 4 }}>
        <Text fontSize={34} fontWeight="bold" color={colors.label}>
          {mode === 'sign-up' ? 'Create account' : 'Welcome back'}
        </Text>
        <Text fontSize={15} color={colors.secondaryLabel}>
          {mode === 'sign-up' ? 'Sign up with email and password.' : 'Sign in with email and password.'}
        </Text>
      </View>
      <View layout={{ alignSelf: 'stretch', gap: 14 }}>
        <FieldGroup>{fields}</FieldGroup>
        <CapsuleButton
          title={pending ? 'Working…' : mode === 'sign-up' ? 'Create account' : 'Sign in'}
          onPress={submit}
          disabled={pending || !email || !password}
          tint={colors.accent}
        />
        <CapsuleButton title="Sign in with Google" onPress={signInWithGoogle} disabled={pending} />
        <View
          gestureRecognizers={toggleRecognizers}
          layout={{ alignItems: 'center', alignSelf: 'stretch', paddingVertical: 4 }}
        >
          <Text color={colors.accent} fontSize={15}>
            {mode === 'sign-up' ? 'Already have an account? Sign in' : 'Need an account? Sign up'}
          </Text>
        </View>
      </View>
      {message ? (
        <Text color={colors.destructive} fontSize={14} layout={{ alignSelf: 'stretch' }}>
          {message}
        </Text>
      ) : null}
    </View>
  )
}

export function App() {
  const colors = useAccent()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const session = authClient.useSession()
  const [signOutPending, setSignOutPending] = useState(false)

  const signOut = useCallback(() => {
    setSignOutPending(true)
    void authClient.signOut().finally(() => setSignOutPending(false))
  }, [])

  return (
    <View
      layout={{
        flex: 1,
        paddingBottom: insets.bottom + keyboardInset + 16,
        paddingHorizontal: 20,
        paddingTop: insets.top + 28,
      }}
      style={{ background: colors.screenGradient }}
    >
      {session.isPending ? (
        <View layout={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text color={colors.secondaryLabel} fontSize={15}>
            Restoring session…
          </Text>
        </View>
      ) : session.data ? (
        <SignedInScreen
          email={session.data.user.email}
          name={session.data.user.name}
          onSignOut={signOut}
          pending={signOutPending}
        />
      ) : (
        <AuthScreen />
      )}
    </View>
  )
}
