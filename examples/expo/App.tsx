import { Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { modes, stages, useRollout, type Mode } from '../rollouts/useRollout'
import { demo } from './session'
import catalog from '../rollouts/catalog.json'

function Action({ title, onPress, primary, disabled, compact, selected }: {
  title: string, onPress(): void, primary?: boolean, disabled?: boolean, compact?: boolean, selected?: boolean
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }}
    onPress={onPress} disabled={disabled}
    style={({ pressed }) => [s.action, compact && s.compact, primary && s.primary, (pressed || disabled) && s.dim]}>
    <Text style={[s.actionText, compact && s.tabText, primary && s.white]}>{title}</Text>
  </Pressable>
}

function CanaryEditor({ app }: { app: ReturnType<typeof useRollout> }) {
  const { draft, preview, delta, changed, toggle, setPercent, reset } = app.canary
  const disabled = app.loading || app.offline
  return <View style={s.section}>
    <Text style={s.name}>Preview audience · {draft.percent}%</Text>
    <View style={s.stages}>
      <Action compact title="−1" disabled={disabled || draft.percent === 0} onPress={() => setPercent(draft.percent - 1)} />
      {stages.map(value => <Action key={value} title={value + '%'} compact primary={value === draft.percent}
        selected={value === draft.percent} onPress={() => setPercent(value)} disabled={disabled} />)}
      <Action compact title="+1" disabled={disabled || draft.percent === 100} onPress={() => setPercent(draft.percent + 1)} />
    </View>
    {catalog.tiles.map(tile => {
      const active = draft.allowed.includes(tile.id)
      return <View key={tile.id} style={s.choice}>
        <Action compact title={tile.name} primary={active} selected={active} disabled={disabled}
          onPress={() => toggle(tile.id)} />
        <Text style={[s.hint, s.effect]}>{tile.effect}</Text>
      </View>
    })}
    <Text style={s.hint} accessibilityLiveRegion="polite">{app.offline ? 'Preview unavailable'
      : preview === null ? 'Couldn’t preview this plan' : preview
      ? preview.affected + ' of ' + preview.total + ' sample accounts' : 'Calculating…'}</Text>
    <View style={s.track}>{preview && <View style={[s.reach, { width: `${preview.affected * 100 / preview.total}%` }]} />}</View>
    {preview && changed && <Text style={s.hint}>{delta}</Text>}
    <View style={s.stages}>
      {preview === null ? <Action compact title="Reset preview" onPress={reset} />
        : <Action compact title="Apply preview" primary disabled={!changed || disabled || !preview}
            onPress={() => app.apply(draft)} />}
      {changed && <Action compact title="Discard" onPress={reset} />}
    </View>
  </View>
}

export default function App() {
  const app = useRollout(demo)
  const hotfix = app.mode === 'hotfix'
  const canary = app.mode === 'canary'
  return <SafeAreaProvider>
    <SafeAreaView style={s.page}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={s.desk} keyboardShouldPersistTaps="handled">
        <Text style={s.kicker}>MOSAIC  /  EXPO</Text>
        <Text style={s.title}>Workspace startup</Text>
        <View style={s.tabs}>
          {(Object.keys(modes) as Mode[]).map(mode =>
            <Action key={mode} title={modes[mode]} compact primary={mode === app.mode} selected={mode === app.mode}
              onPress={() => app.choose(mode)} disabled={app.loading} />)}
        </View>
        <Text style={s.body}>{app.description}</Text>
        <View style={s.event}>
          <Text style={[s.mono, s.indicator]}>{hotfix ? 'SIGNAL  /  LOCAL CAPTURE'
            : canary ? 'CANARY  /  ' + catalog.canaryKey : 'EXPERIMENT  /  ' + catalog.experimentKey}</Text>
          {hotfix && <>
            <Text style={s.exception}>{app.event ? app.event.type + ' in restoreTabs()' : 'Opening workspaces…'}</Text>
            {app.event && <Text style={s.detail}>Event {app.event.id.slice(0, 8)} · {app.event.count} captured</Text>}
          </>}
          {canary && <Text style={s.exception}>{app.offline ? 'Session unavailable' : app.canary.summary}</Text>}
          {app.mode === 'ab' && <Text style={s.exception}>50 / 50 · Login {app.logins}</Text>}
        </View>
        {canary && <CanaryEditor app={app} />}
        {app.views.map(({ name, title, result, label, active }) =>
          <View key={name} style={s.section} accessibilityLiveRegion="polite">
            <View style={s.line}>
              <Text style={s.name}>{title}</Text>
              <Text style={s.badge}>{label}</Text>
            </View>
            {!result ? <Text style={s.body}>Checking assignment…</Text>
              : result.error ? <Text style={s.error}>Startup failed</Text>
              : <><Text style={s.author}>{result.tabs.map(t => t.path).join('  ·  ')}</Text>
                <Text style={s.body}>{result.reads === 1 ? '1 file read' : result.reads + ' file reads'}</Text>
                {canary && <Text style={s.body}>{result.extensions.length + ' extensions loaded'}</Text>}</>}
            {hotfix && (name === 'Maya'
              ? <Action title={active ? 'Roll back' : 'Apply fix for Maya'} primary disabled={app.loading || app.offline}
                  onPress={() => app.apply(active ? 'off' : 'hotfix')} />
              : <TextInput accessibilityLabel="Leo’s draft" placeholder="Type a draft before applying the fix"
                  style={s.input} value={app.draft} onChangeText={app.setDraft} maxLength={160} />)}
          </View>)}
        <Text style={s.hint}>{app.note}</Text>
        {app.offline ? <Action title="Retry sessions" onPress={() => app.apply(app.policy)} disabled={app.loading} />
          : canary ? <Action title="Roll back" disabled={app.loading || !app.canary.active} onPress={app.rollBack} />
          : !hotfix && <Action title="Sign in again" disabled={app.loading} onPress={app.signInAgain} />}
      </ScrollView>
    </SafeAreaView>
  </SafeAreaProvider>
}

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' })
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f5f8ff' },
  desk: { width: '100%', maxWidth: 530, alignSelf: 'center', padding: 20, paddingBottom: 42 },
  kicker: { fontFamily: mono, color: '#244ffa', fontWeight: '700', fontSize: 12, letterSpacing: 1 },
  title: { fontSize: 34, fontWeight: '800', letterSpacing: -1.2, color: '#101932', marginVertical: 7 },
  body: { fontSize: 16, lineHeight: 22, color: '#445473' },
  event: { backgroundColor: '#101a34', borderRadius: 14, padding: 17, marginTop: 14 },
  mono: { fontFamily: mono },
  indicator: { color: '#72efda', fontSize: 12, letterSpacing: 0.7 },
  exception: { color: '#fff', fontSize: 18, fontWeight: '600', marginTop: 8 },
  detail: { marginTop: 5, color: '#becde8', fontSize: 14, fontFamily: mono },
  section: { marginTop: 12, backgroundColor: '#fff', borderRadius: 14, padding: 16 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', marginBottom: 9 },
  name: { fontSize: 19, color: '#101932', fontWeight: '700' },
  badge: { fontFamily: mono, color: '#244cbb', fontSize: 13 },
  author: { fontSize: 15, fontWeight: '600', color: '#253352' },
  error: { color: '#a0391e', fontSize: 16, lineHeight: 23 },
  tabs: { flexDirection: 'row', gap: 5, marginTop: 4, marginBottom: 13 },
  stages: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 10 },
  choice: { flexDirection: 'row', gap: 12, alignItems: 'center', marginTop: 10 },
  effect: { marginTop: 0, width: '49%' },
  track: { height: 7, borderRadius: 4, backgroundColor: '#dae4f8', overflow: 'hidden', marginTop: 5 },
  reach: { height: '100%', backgroundColor: '#244ffa' },
  compact: { flexGrow: 1, paddingHorizontal: 5, marginTop: 0 },
  tabText: { fontSize: 14 },
  action: { marginTop: 12, backgroundColor: '#e4ebfb', borderRadius: 9, minHeight: 44, padding: 8, justifyContent: 'center' },
  primary: { backgroundColor: '#244ffa' },
  actionText: { textAlign: 'center', fontWeight: '600', fontSize: 15, color: '#193578' },
  white: { color: '#fff' },
  dim: { opacity: 0.55 },
  input: { marginTop: 9, padding: 11, color: '#101932', fontSize: 15, borderColor: '#cbd6ed', borderWidth: 1, borderRadius: 9 },
  hint: { color: '#526282', fontSize: 14, lineHeight: 20, marginTop: 9 },
})
