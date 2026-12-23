import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  PROFILE_STATES,
  normalizeProfile,
  normalizeProfiles,
  profileStateFor,
  selectProfile,
  modelGroupFor,
  remainingQuotaForModel,
  scoreProfile,
  LOAD_PENALTY,
} from '../src/providers/profiles.mjs'
import {
  parseAgysList,
  parseAgysQuota,
  agysRunArgv,
  agysAutoArgv,
  isAgysAvailable,
  listAgysProfiles,
  listAgysProfilesSync,
  readAgysQuota,
  runAgyWithProfile,
  resolveAgyCommand,
  resolveAgyProfile,
  resolveAgyProfileSync,
  resetSyncProfileCache,
  getAgysMode,
  setAgysMode,
  agysProfilesSnapshot,
  parseResetDurationMs,
  recordQuotaExhaustion,
  readQuotaExhaustion,
  isProfileExhaustedFor,
  computeAgyLoadContext,
  reserveAgyLoadSlot,
  resetAgyLoadReservations,
  AGY_LOAD_RESERVATION_TTL_MS,
} from '../src/providers/agys.mjs'

// Resolution reads persisted hub state (e.g. agys-exhaustion.json). Without
// an AGENT_HUB_HOME the tests would read the real ~/.local/share/agent-hub,
// so a genuinely exhausted profile on this machine would flip the expected
// pick. Every env handed to the resolver gets its own empty home.
const isolatedEnv = (vars) => ({ AGENT_HUB_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-iso-')), ...vars })

const FIXTURE_AGYS_LIST = `Active Profiles:
PROFILE          PRIO  EMAIL                CONFIG  PATH
work (default)   2     work@company.com     (-)     ~/.agys/profiles/work
personal         1     user@gmail.com       (-)     ~/.agys/profiles/personal
backup           0     (-)                  (-)     ~/.agys/profiles/backup
`

const FIXTURE_AGYS_QUOTA = [
  {
    profileName: 'work',
    email: 'work@company.com',
    active: true,
    quota: {
      groups: [
        {
          displayName: 'Gemini 3.8',
          description: 'Flash and Pro models',
          buckets: [
            {
              bucketId: 'flash-primary',
              displayName: 'Primary Window',
              window: '10m',
              resetTime: '2026-09-20T21:30:00Z',
              usedPercent: 45,
            },
            {
              bucketId: 'flash-secondary',
              displayName: 'Secondary Window',
              window: '1d',
              resetTime: '2026-09-21T00:00:00Z',
              usedPercent: 20,
            },
          ],
        },
      ],
    },
  },
  {
    profileName: 'personal',
    email: 'user@gmail.com',
    active: false,
    quota: {
      groups: [
        {
          displayName: 'Gemini 3.8',
          buckets: [
            {
              bucketId: 'flash-primary',
              displayName: 'Primary Window',
              usedPercent: 100,
            },
          ],
        },
      ],
    },
  },
]

// Shape of the real `agys quota --json` output (see odd/tasks/agys-quota-aware-profiles.md):
// one entry per profile, quota.groups[] split by model family, each group with
// per-window buckets carrying remainingFraction (0 = exhausted), not usedPercent.
const REAL_SHAPE_QUOTA = [
  {
    profileName: 'esp',
    email: 'esp-account@example.com',
    active: true,
    quota: {
      groups: [
        {
          displayName: 'Gemini Models',
          description: 'Gemini Flash and Pro models',
          buckets: [
            { bucketId: 'gemini-weekly', window: 'weekly', resetTime: '2026-09-28T00:00:00Z', remainingFraction: 0.8 },
            { bucketId: 'gemini-5h', window: '5h', resetTime: '2026-09-21T23:00:00Z', remainingFraction: 0.9 },
          ],
        },
        {
          displayName: 'Claude and GPT models',
          description: 'Claude and GPT models',
          buckets: [
            { bucketId: '3p-weekly', window: 'weekly', resetTime: '2026-09-28T00:00:00Z', remainingFraction: 0.1 },
            { bucketId: '3p-5h', window: '5h', resetTime: '2026-09-21T23:12:13Z', remainingFraction: 0 },
          ],
        },
      ],
    },
  },
  {
    profileName: 'ita',
    email: 'ita-account@example.com',
    active: false,
    quota: {
      groups: [
        {
          displayName: 'Gemini Models',
          description: 'Gemini Flash and Pro models',
          buckets: [
            { bucketId: 'gemini-weekly', window: 'weekly', resetTime: '2026-09-28T00:00:00Z', remainingFraction: 0.5 },
            { bucketId: 'gemini-5h', window: '5h', resetTime: '2026-09-21T23:00:00Z', remainingFraction: 0.6 },
          ],
        },
        {
          displayName: 'Claude and GPT models',
          description: 'Claude and GPT models',
          buckets: [
            { bucketId: '3p-weekly', window: 'weekly', resetTime: '2026-09-28T00:00:00Z', remainingFraction: 1 },
            { bucketId: '3p-5h', window: '5h', resetTime: '2026-09-21T23:12:13Z', remainingFraction: 1 },
          ],
        },
      ],
    },
  },
]

// Same shape as REAL_SHAPE_QUOTA but with EQUAL Gemini headroom for esp/ita
// (both 0.5), used by the T2 load-aware burst-spreading tests below.
const REAL_SHAPE_QUOTA_EQUAL_GEMINI = [
  { ...REAL_SHAPE_QUOTA[0], quota: { groups: [
    { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5 }] },
    { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-5h', remainingFraction: 0.5 }] },
  ] } },
  { ...REAL_SHAPE_QUOTA[1], quota: { groups: [
    { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5 }] },
    { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-5h', remainingFraction: 0.5 }] },
  ] } },
]

test('modelGroupFor maps gemini/claude/gpt model ids to the two agys quota groups, unknown to null', () => {
  assert.equal(modelGroupFor('gemini-3.8-flash-low'), 'gemini')
  assert.equal(modelGroupFor('gemini-3.1-pro-high'), 'gemini')
  assert.equal(modelGroupFor('claude-sonnet-4-6'), 'claude-gpt')
  assert.equal(modelGroupFor('claude-opus-4-6-thinking'), 'claude-gpt')
  assert.equal(modelGroupFor('gpt-oss'), 'claude-gpt')
  assert.equal(modelGroupFor('some-unknown-model'), null)
  assert.equal(modelGroupFor(null), null)
  assert.equal(modelGroupFor(undefined), null)
})

test('profileStateFor reads remainingFraction buckets (agys quota --json real shape), not just usedPercent', () => {
  const exhaustedBucket = { bucketId: 'x', remainingFraction: 0 }
  const healthyBucket = { bucketId: 'y', remainingFraction: 0.5 }
  assert.equal(
    profileStateFor({ profile: { name: 'p', active: true }, quotaEntry: { quota: { groups: [{ buckets: [exhaustedBucket] }] } } }),
    'exhausted',
    'a single remainingFraction:0 bucket must be recognized as exhausted (flat/no-model backward-compat path)'
  )
  assert.equal(
    profileStateFor({ profile: { name: 'p', active: true }, quotaEntry: { quota: { groups: [{ buckets: [healthyBucket] }] } } }),
    'selected'
  )
})

test('profileStateFor is per-model-group: exhausted Claude/GPT quota does not exhaust the Gemini group, and vice versa', () => {
  const espEntry = REAL_SHAPE_QUOTA[0] // Claude/GPT 5h bucket is remainingFraction:0
  const claudeState = profileStateFor({ profile: { name: 'esp', active: true }, quotaEntry: espEntry, model: 'claude-sonnet-4-6' })
  assert.equal(claudeState, 'exhausted', 'esp Claude/GPT group has a 0-remaining window (ANY window exhausted rule)')

  const geminiState = profileStateFor({ profile: { name: 'esp', active: true }, quotaEntry: espEntry, model: 'gemini-3.8-flash-low' })
  assert.equal(geminiState, 'selected', 'esp Gemini group still has plenty left, unaffected by the exhausted Claude/GPT group')
})

test('profileStateFor treats an unrecognized model conservatively: exhausted if ANY group has an exhausted window', () => {
  const espEntry = REAL_SHAPE_QUOTA[0]
  const state = profileStateFor({ profile: { name: 'esp', active: true }, quotaEntry: espEntry, model: 'some-unknown-model' })
  assert.equal(state, 'exhausted')

  const itaEntry = REAL_SHAPE_QUOTA[1] // nothing exhausted in either group
  const itaState = profileStateFor({ profile: { name: 'ita', active: false }, quotaEntry: itaEntry, model: 'some-unknown-model' })
  assert.equal(itaState, 'fallback')
})

test('profileStateFor without a model keeps the pre-existing flat/all-buckets behavior (backward compat)', () => {
  // esp has some exhausted and some healthy buckets across groups -> NOT every
  // bucket is exhausted, so the legacy (no model) precedence says not exhausted.
  const espEntry = REAL_SHAPE_QUOTA[0]
  assert.equal(profileStateFor({ profile: { name: 'esp', active: true }, quotaEntry: espEntry }), 'selected')
})

test('remainingQuotaForModel returns the min remainingFraction across the job model group windows (headroom)', () => {
  const espEntry = REAL_SHAPE_QUOTA[0]
  assert.equal(remainingQuotaForModel(espEntry, 'gemini-3.8-flash-low'), 0.8, 'min(0.8, 0.9) for the Gemini group')
  assert.equal(remainingQuotaForModel(espEntry, 'claude-sonnet-4-6'), 0, 'min(0.1, 0) for the Claude/GPT group')

  const itaEntry = REAL_SHAPE_QUOTA[1]
  assert.equal(remainingQuotaForModel(itaEntry, 'claude-sonnet-4-6'), 1)

  assert.equal(remainingQuotaForModel(null, 'gemini-3.8-flash-low'), null)
  assert.equal(remainingQuotaForModel({}, 'gemini-3.8-flash-low'), null)
})

test('PROFILE_STATES is frozen and contains the exact lifecycle states', () => {
  assert.ok(Object.isFrozen(PROFILE_STATES))
  assert.deepEqual(Array.from(PROFILE_STATES), ['selected', 'fallback', 'exhausted', 'unavailable'])
})

test('normalizeProfile applies safe defaults to incomplete or placeholder records', () => {
  assert.deepEqual(normalizeProfile(null), {
    name: '',
    email: null,
    active: false,
    priority: 0,
    path: null,
  })

  assert.deepEqual(normalizeProfile({}), {
    name: '',
    email: null,
    active: false,
    priority: 0,
    path: null,
  })

  assert.deepEqual(
    normalizeProfile({
      name: 'work',
      email: '(-)',
      active: true,
      priority: '1',
      path: '(-)',
    }),
    {
      name: 'work',
      email: null,
      active: true,
      priority: 1,
      path: null,
    }
  )
})

test('normalizeProfiles maps raw lists with safe fallback', () => {
  assert.deepEqual(normalizeProfiles(null), [])
  assert.deepEqual(normalizeProfiles('junk'), [])
  assert.equal(normalizeProfiles([{ name: 'a' }, { name: 'b' }]).length, 2)
})

test('profileStateFor enforces precedence table', () => {
  const activeProfile = { name: 'work', active: true }
  const fallbackProfile = { name: 'backup', active: false }

  // 1. errorClass 'quota' -> 'exhausted'
  assert.equal(
    profileStateFor({ profile: activeProfile, errorClass: 'quota' }),
    'exhausted',
    'quota errorClass takes top priority'
  )

  // 2. errorClass 'auth' or 'billing' -> 'unavailable'
  assert.equal(
    profileStateFor({ profile: activeProfile, errorClass: 'auth' }),
    'unavailable'
  )
  assert.equal(
    profileStateFor({ profile: activeProfile, errorClass: 'billing' }),
    'unavailable'
  )

  // 3. quota entry with explicit exhausted flag or 100% used buckets -> 'exhausted'
  assert.equal(
    profileStateFor({
      profile: activeProfile,
      quotaEntry: { exhausted: true },
    }),
    'exhausted'
  )
  assert.equal(
    profileStateFor({
      profile: activeProfile,
      quotaEntry: {
        quota: {
          groups: [
            {
              buckets: [
                { bucketId: 'b1', usedPercent: 100 },
                { bucketId: 'b2', usedPercent: 105 },
              ],
            },
          ],
        },
      },
    }),
    'exhausted',
    'all buckets >= 100% marks profile as exhausted'
  )

  // Non-exhausted quota: active -> 'selected', other -> 'fallback'
  assert.equal(
    profileStateFor({
      profile: activeProfile,
      quotaEntry: {
        quota: {
          groups: [
            {
              buckets: [
                { bucketId: 'b1', usedPercent: 99 },
                { bucketId: 'b2', usedPercent: 20 },
              ],
            },
          ],
        },
      },
    }),
    'selected'
  )

  assert.equal(
    profileStateFor({
      profile: fallbackProfile,
      quotaEntry: {
        quota: {
          groups: [
            {
              buckets: [{ bucketId: 'b1', usedPercent: 10 }],
            },
          ],
        },
      },
    }),
    'fallback'
  )

  // 4. No quota entry, no error: active -> 'selected', inactive -> 'fallback'
  assert.equal(profileStateFor({ profile: activeProfile }), 'selected')
  assert.equal(profileStateFor({ profile: fallbackProfile }), 'fallback')
})

test('selectProfile supports priority, least_used, and round_robin policies', () => {
  const p1 = { name: 'p1', priority: 1, active: false }
  const p2 = { name: 'p2', priority: 0, active: false }
  const p3 = { name: 'p3', priority: 2, active: false }

  // priority: highest priority number wins (agys documents 'higher number = higher priority')
  assert.equal(
    selectProfile({ profiles: [p1, p2, p3], policy: 'priority' })?.name,
    'p3'
  )

  // priority 5 vs 10: 10 wins
  const pLow = { name: 'low', priority: 5, active: false }
  const pHigh = { name: 'high', priority: 10, active: false }
  assert.equal(
    selectProfile({ profiles: [pLow, pHigh], policy: 'priority' })?.name,
    'high'
  )

  // least_used: lowest usage wins
  const usageByProfile = {
    p1: { last24h: 10 },
    p2: { last24h: 30 },
    p3: { last24h: 2 },
  }
  assert.equal(
    selectProfile({
      profiles: [p1, p2, p3],
      policy: 'least_used',
      usageByProfile,
    })?.name,
    'p3'
  )

  // round_robin: never-used first, then oldest lastUsedAt
  const rrUsage = {
    p1: { lastUsedAt: '2026-09-20T10:00:00Z' },
    p2: { lastUsedAt: '2026-09-19T10:00:00Z' },
    p3: { lastUsedAt: null },
  }
  assert.equal(
    selectProfile({
      profiles: [p1, p2],
      policy: 'round_robin',
      usageByProfile: rrUsage,
    })?.name,
    'p2',
    'older lastUsedAt wins when all have been used'
  )
  assert.equal(
    selectProfile({
      profiles: [p1, p2, p3],
      policy: 'round_robin',
      usageByProfile: rrUsage,
    })?.name,
    'p3',
    'never-used profile wins in round_robin'
  )
})

test('selectProfile never selects exhausted or unavailable profiles when viable exists', () => {
  const profiles = [
    { name: 'p-exhausted', priority: 0, state: 'exhausted' },
    { name: 'p-unavailable', priority: 0, state: 'unavailable' },
    { name: 'p-fallback', priority: 5, state: 'fallback' },
  ]

  const chosen = selectProfile({ profiles, policy: 'priority' })
  assert.equal(chosen?.name, 'p-fallback')

  // When all are exhausted or unavailable, returns null
  const allDead = [
    { name: 'p1', state: 'exhausted' },
    { name: 'p2', state: 'unavailable' },
  ]
  assert.equal(selectProfile({ profiles: allDead, policy: 'priority' }), null)
})

test('selectProfile with a model picks the viable profile with the most remaining quota in that model group', () => {
  // esp: Claude/GPT group exhausted (remainingFraction 0 on 3p-5h) -> not viable for a claude job.
  // ita: Claude/GPT group has 100% left -> wins over esp for a claude job, even though esp
  //      has more Gemini quota and identical priority/name would otherwise tie-break differently.
  const esp = { name: 'esp', priority: 0, active: true, quotaEntry: REAL_SHAPE_QUOTA[0] }
  const ita = { name: 'ita', priority: 0, active: false, quotaEntry: REAL_SHAPE_QUOTA[1] }

  const claudeChoice = selectProfile({ profiles: [esp, ita], model: 'claude-sonnet-4-6' })
  assert.equal(claudeChoice?.name, 'ita', 'ita has full Claude/GPT quota; esp is exhausted there')

  const geminiChoice = selectProfile({ profiles: [esp, ita], model: 'gemini-3.8-flash-low' })
  assert.equal(geminiChoice?.name, 'esp', 'esp has more Gemini headroom (0.8) than ita (0.5)')
})

test('selectProfile with a model tie-breaks equal remaining quota by priority, then name', () => {
  const quotaA = { quota: { groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5 }] }] } }
  const quotaB = { quota: { groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5 }] }] } }

  const zed = { name: 'zed', priority: 0, active: false, quotaEntry: quotaA }
  const abc = { name: 'abc', priority: 0, active: false, quotaEntry: quotaB }
  // Equal remaining quota, equal priority -> name breaks the tie.
  assert.equal(selectProfile({ profiles: [zed, abc], model: 'gemini-3.8-flash-low' })?.name, 'abc')

  const lowPrio = { name: 'zed', priority: 0, active: false, quotaEntry: quotaA }
  const highPrio = { name: 'abc', priority: 5, active: false, quotaEntry: quotaB }
  // Equal remaining quota, priority breaks the tie before name.
  assert.equal(selectProfile({ profiles: [lowPrio, highPrio], model: 'gemini-3.8-flash-low' })?.name, 'abc')
})

test('selectProfile with a model treats missing quota data as lowest priority (known headroom wins over unknown)', () => {
  const withQuota = { name: 'known', priority: 0, active: false, quotaEntry: REAL_SHAPE_QUOTA[1] }
  const withoutQuota = { name: 'unknown', priority: 0, active: false }
  assert.equal(selectProfile({ profiles: [withQuota, withoutQuota], model: 'claude-sonnet-4-6' })?.name, 'known')
})

test('scoreProfile: score = remainingQuota - LOAD_PENALTY * inFlight; null remainingQuota stays null (unknown quota)', () => {
  assert.equal(scoreProfile(0.85, 0), 0.85)
  assert.ok(Math.abs(scoreProfile(0.85, 1) - 0.7) < 1e-9)
  assert.ok(Math.abs(scoreProfile(0.85, 2) - 0.55) < 1e-9)
  assert.equal(scoreProfile(null, 3), null)
  assert.equal(scoreProfile(0.5), 0.5, 'inFlight defaults to 0')
})

test('selectProfile with a model penalizes inFlightByProfile so a busier profile loses to an idle one with equal quota', () => {
  const quotaEqual = { quota: { groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5 }] }] } }
  const a = { name: 'a', priority: 0, active: false, quotaEntry: quotaEqual }
  const b = { name: 'b', priority: 0, active: false, quotaEntry: quotaEqual }

  // No load: name tie-break picks 'a'.
  assert.equal(selectProfile({ profiles: [a, b], model: 'gemini-3.8-flash-low' })?.name, 'a')

  // 'a' already has one in-flight job in this model group -> 'b' wins instead.
  const picked = selectProfile({
    profiles: [a, b],
    model: 'gemini-3.8-flash-low',
    inFlightByProfile: { a: 1 },
  })
  assert.equal(picked?.name, 'b')
})

test('selectProfile with a model: a much higher quota profile keeps winning across several in-flight jobs before a lower-quota idle profile catches up (0.85/0.30/0.29, LOAD_PENALTY 0.15)', () => {
  const quotaFor = (fraction) => ({ quota: { groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', remainingFraction: fraction }] }] } })
  const A = { name: 'A', priority: 0, active: false, quotaEntry: quotaFor(0.85) }
  const B = { name: 'B', priority: 0, active: false, quotaEntry: quotaFor(0.30) }
  const C = { name: 'C', priority: 0, active: false, quotaEntry: quotaFor(0.29) }
  const profiles = [A, B, C]
  const model = 'gemini-3.8-flash-low'

  // A: 0.85, 0.85-0.15=0.70, 0.85-0.30=0.55, 0.85-0.45=0.40 all still beat B's 0.30/C's 0.29.
  assert.equal(selectProfile({ profiles, model, inFlightByProfile: { A: 0 } })?.name, 'A')
  assert.equal(selectProfile({ profiles, model, inFlightByProfile: { A: 1 } })?.name, 'A')
  assert.equal(selectProfile({ profiles, model, inFlightByProfile: { A: 2 } })?.name, 'A')
  assert.equal(selectProfile({ profiles, model, inFlightByProfile: { A: 3 } })?.name, 'A')
  // A: 0.85-0.60=0.25 < B's 0.30 -> B (higher of the two remaining) wins.
  assert.equal(selectProfile({ profiles, model, inFlightByProfile: { A: 4 } })?.name, 'B')
})

test('selectProfile with a model: in-flight load in a DIFFERENT model group never penalizes (caller must pass a group-scoped inFlightByProfile)', () => {
  const quotaEqual = { quota: { groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5 }] }] } }
  const a = { name: 'a', priority: 0, active: false, quotaEntry: quotaEqual }
  const b = { name: 'b', priority: 0, active: false, quotaEntry: quotaEqual }

  // inFlightByProfile is expected to already be scoped to this call's model
  // group by the caller (agys.mjs); an unscoped/irrelevant count of 0 changes nothing.
  const picked = selectProfile({ profiles: [a, b], model: 'gemini-3.8-flash-low', inFlightByProfile: {} })
  assert.equal(picked?.name, 'a', 'no in-flight data for this group -> falls back to the existing name tie-break')
})

test('selectProfile with a model: unknown remainingQuota still sorts last even when inFlightByProfile is given', () => {
  const withQuota = { name: 'known', priority: 0, active: false, quotaEntry: REAL_SHAPE_QUOTA[1] }
  const withoutQuota = { name: 'unknown', priority: 0, active: false }
  const picked = selectProfile({
    profiles: [withQuota, withoutQuota],
    model: 'claude-sonnet-4-6',
    inFlightByProfile: { known: 50 }, // even heavily loaded, known quota beats no quota data
  })
  assert.equal(picked?.name, 'known')
})

test('selectProfile with a model: equal score (within 1e-9) tie-breaks by least-recently-assigned before priority/name', () => {
  const quotaEqual = { quota: { groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-5h', remainingFraction: 0.5 }] }] } }
  const zed = { name: 'zed', priority: 0, active: false, quotaEntry: quotaEqual }
  const abc = { name: 'abc', priority: 0, active: false, quotaEntry: quotaEqual }

  // Without lastAssignedByProfile: falls back to name ('abc' < 'zed').
  assert.equal(selectProfile({ profiles: [zed, abc], model: 'gemini-3.8-flash-low' })?.name, 'abc')

  // 'abc' was assigned more recently than 'zed' (which was never assigned) ->
  // 'zed' (the least-recently-assigned / never-used) wins the tie instead.
  const picked = selectProfile({
    profiles: [zed, abc],
    model: 'gemini-3.8-flash-low',
    lastAssignedByProfile: { abc: 1000 },
  })
  assert.equal(picked?.name, 'zed')
})

test('parseAgysList parses fixture and handles spacing, (default), and (-)', () => {
  const parsed = parseAgysList(FIXTURE_AGYS_LIST)
  assert.equal(parsed.length, 3)

  assert.deepEqual(parsed[0], {
    name: 'work',
    email: 'work@company.com',
    active: true,
    priority: 2,
    path: '~/.agys/profiles/work',
  })

  assert.deepEqual(parsed[1], {
    name: 'personal',
    email: 'user@gmail.com',
    active: false,
    priority: 1,
    path: '~/.agys/profiles/personal',
  })

  assert.deepEqual(parsed[2], {
    name: 'backup',
    email: null,
    active: false,
    priority: 0,
    path: '~/.agys/profiles/backup',
  })

  assert.deepEqual(parseAgysList(''), [])
  assert.deepEqual(parseAgysList('Active Profiles:\n'), [])
  // Newer agys prints a shorter heading; it must never become an account the hub can pick.
  assert.deepEqual(parseAgysList('Profiles:\nPROFILE    STATUS\n'), [])
})

test('parseAgysList maps the current header columns by name', () => {
  const parsed = parseAgysList(`Profiles:
PROFILE   STATUS  TIER  PRIO  EMAIL                 CONFIG
work      active  Free  0     work@example.com      CLI
personal  active  Free  0     personal@example.com  CLI`)

  assert.equal(parsed.length, 2)
  assert.deepEqual(
    parsed.map(({ name, email, priority }) => ({ name, email, priority })),
    [
      { name: 'work', email: 'work@example.com', priority: 0 },
      { name: 'personal', email: 'personal@example.com', priority: 0 },
    ]
  )
  assert.equal(parsed.some((profile) => profile.name === 'Profiles:'), false)
})

test('parseAgysList finds the default account when it is marked in the STATUS column', () => {
  const parsed = parseAgysList(`Profiles:
PROFILE   STATUS            TIER       PRIO  EMAIL                 CONFIG
work      active            Pro Trial  0     work@example.com      CLI
personal  active (default)  Pro Trial  2     personal@example.com  CLI`)

  assert.deepEqual(
    parsed.map(({ name, email, active, priority, status, tier }) => ({ name, email, active, priority, status, tier })),
    [
      { name: 'work', email: 'work@example.com', active: false, priority: 0, status: 'active', tier: 'Pro Trial' },
      { name: 'personal', email: 'personal@example.com', active: true, priority: 2, status: 'active', tier: 'Pro Trial' },
    ]
  )
})

test('parseAgysQuota tolerantly parses valid json and junk input', () => {
  const parsed = parseAgysQuota(JSON.stringify(FIXTURE_AGYS_QUOTA))
  assert.ok(parsed.work)
  assert.ok(parsed.personal)
  assert.equal(parsed.work.email, 'work@company.com')

  // Array input directly
  const parsedArray = parseAgysQuota(FIXTURE_AGYS_QUOTA)
  assert.ok(parsedArray.work)

  // Junk input never throws and returns {}
  assert.deepEqual(parseAgysQuota('garbage not json'), {})
  assert.deepEqual(parseAgysQuota('{ broken json'), {})
  assert.deepEqual(parseAgysQuota(null), {})
  assert.deepEqual(parseAgysQuota(undefined), {})
  assert.deepEqual(parseAgysQuota(42), {})
  assert.deepEqual(parseAgysQuota('[]'), {})
})

test('agysRunArgv/agysAutoArgv pass the model id through without splitting or adding --effort', () => {
  // Current agy model ids carry the effort tier and agy rejects --effort for
  // models that do not support it; agys v0.2.43 injects nothing for a suffixed id.
  assert.deepEqual(agysRunArgv({ profile: 'work', agyArgv: ['--model', 'gemini-4-hydrogen-low', '-p', 'hi'] }), [
    'run', 'work', '--', '--model', 'gemini-4-hydrogen-low', '-p', 'hi',
  ])
  // A model without an effort suffix (no effort support) gets no --effort either.
  assert.deepEqual(agysRunArgv({ profile: 'work', agyArgv: ['--model', 'gemini-3.8-flash-medium'] }).includes('--effort'), false)
  assert.deepEqual(agysAutoArgv({ agyArgv: ['--model', 'gemini-3.8-flash'] }), ['auto', '--', '--model', 'gemini-3.8-flash'])
  // An explicit --effort is left untouched.
  assert.deepEqual(agysRunArgv({ profile: 'work', agyArgv: ['--model', 'm-low', '--effort', 'low'] }), [
    'run', 'work', '--', '--model', 'm-low', '--effort', 'low',
  ])
  assert.deepEqual(agysRunArgv({ profile: 'work', agyArgv: ['-p', 'hi'] }), ['run', 'work', '--', '-p', 'hi'])
})

test('agysRunArgv and agysAutoArgv build correct argv arrays', () => {
  const agyArgv = ['--model', 'gemini-3.8-flash', '-p', 'hello']
  assert.deepEqual(agysRunArgv({ profile: 'work', agyArgv }), [
    'run',
    'work',
    '--',
    '--model',
    'gemini-3.8-flash',
    '-p',
    'hello',
  ])

  assert.deepEqual(agysAutoArgv({ agyArgv }), [
    'auto',
    '--',
    '--model',
    'gemini-3.8-flash',
    '-p',
    'hello',
  ])
})

test('isAgysAvailable returns true on code 0 and false on error/failure', async () => {
  const successRunner = async (cmd, args) => {
    assert.equal(cmd, 'agys')
    assert.deepEqual(args, ['--version'])
    return { code: 0, stdout: 'agys version v0.2.33 (darwin/arm64)\n', stderr: '' }
  }
  assert.equal(await isAgysAvailable({ runCommandFn: successRunner }), true)

  const failRunner = async () => ({ code: 1, stdout: '', stderr: 'error' })
  assert.equal(await isAgysAvailable({ runCommandFn: failRunner }), false)

  const throwingRunner = async () => {
    throw new Error('spawn ENOENT')
  }
  assert.equal(await isAgysAvailable({ runCommandFn: throwingRunner }), false)
})

test('listAgysProfiles returns parsed profiles or empty array on error', async () => {
  const successRunner = async (cmd, args) => {
    assert.equal(cmd, 'agys')
    assert.deepEqual(args, ['list'])
    return { code: 0, stdout: FIXTURE_AGYS_LIST, stderr: '' }
  }
  const profiles = await listAgysProfiles({ runCommandFn: successRunner })
  assert.equal(profiles.length, 3)
  assert.equal(profiles[0].name, 'work')

  const failRunner = async () => ({ code: 127, stdout: '', stderr: 'not found' })
  assert.deepEqual(await listAgysProfiles({ runCommandFn: failRunner }), [])

  const throwingRunner = async () => {
    throw new Error('timeout')
  }
  assert.deepEqual(await listAgysProfiles({ runCommandFn: throwingRunner }), [])
})

test('readAgysQuota returns parsed map or empty object on error', async () => {
  const successRunner = async (cmd, args) => {
    assert.equal(cmd, 'agys')
    assert.deepEqual(args, ['quota', '--json'])
    return { code: 0, stdout: JSON.stringify(FIXTURE_AGYS_QUOTA), stderr: '' }
  }
  const map = await readAgysQuota({ runCommandFn: successRunner })
  assert.ok(map.work)
  assert.ok(map.personal)

  const failRunner = async () => ({ code: 1, stdout: '', stderr: 'network error' })
  assert.deepEqual(await readAgysQuota({ runCommandFn: failRunner }), {})

  const throwingRunner = async () => {
    throw new Error('killed')
  }
  assert.deepEqual(await readAgysQuota({ runCommandFn: throwingRunner }), {})
})

test('runAgyWithProfile invokes agys run when profile given, or falls back to agy', async () => {
  let calls = []
  const fakeRunner = async (cmd, args, opts) => {
    calls.push({ cmd, args, opts })
    return { code: 0, stdout: 'ok', stderr: '' }
  }

  const agyArgv = ['-p', 'test prompt', '--model', 'gemini-3.8-flash-high']

  // 1. With profile
  calls = []
  const res1 = await runAgyWithProfile({
    profile: 'work',
    agyArgv,
    runCommandFn: fakeRunner,
  })
  assert.equal(res1.code, 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'agys')
  // The model id is passed through; no --effort is added.
  assert.deepEqual(calls[0].args, ['run', 'work', '--', '-p', 'test prompt', '--model', 'gemini-3.8-flash-high'])

  // 2. Fallback when profile is falsy
  calls = []
  const res2 = await runAgyWithProfile({
    profile: null,
    agyArgv,
    runCommandFn: fakeRunner,
  })
  assert.equal(res2.code, 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'agy')
  assert.deepEqual(calls[0].args, agyArgv)

  // 3. Exception in runner is caught and never throws
  const throwingRunner = async () => {
    throw new Error('runner failed')
  }
  const res3 = await runAgyWithProfile({
    profile: 'work',
    agyArgv,
    runCommandFn: throwingRunner,
  })
  assert.equal(res3.code, 1)
  assert.ok(res3.error)
})

test('resolveAgyCommand with and without a profile produces exact argv shape', () => {
  const agyArgv = ['--model', 'gemini-3.8-flash', '-p', 'hello']

  // With profile: ['run', profile, '--', ...argv]
  const withProfile = resolveAgyCommand({ profile: 'work', agyCmd: 'agy', agyArgv })
  assert.deepEqual(withProfile, {
    cmd: 'agys',
    args: ['run', 'work', '--', '--model', 'gemini-3.8-flash', '-p', 'hello']
  })

  // Without profile: plain agyCmd and copy of argv
  const withoutProfile = resolveAgyCommand({ profile: null, agyCmd: 'agy', agyArgv })
  assert.deepEqual(withoutProfile, {
    cmd: 'agy',
    args: ['--model', 'gemini-3.8-flash', '-p', 'hello']
  })

  // Defaults with no arguments
  const defaults = resolveAgyCommand()
  assert.deepEqual(defaults, {
    cmd: 'agy',
    args: []
  })
})

test('resolveAgyProfile returns explicit profile without calling agys CLI', async () => {
  let commandCalled = false
  const runCommandFn = async () => {
    commandCalled = true
    return { code: 0, stdout: '', stderr: '' }
  }

  const res = await resolveAgyProfile({
    env: isolatedEnv({ AGENT_HUB_AGYS_PROFILE: 'personal' }),
    runCommandFn
  })

  assert.deepEqual(res, { profile: 'personal', status: 'selected' })
  assert.equal(commandCalled, false, 'explicit profile must not call agys CLI')
})

test('resolveAgyProfile in auto mode selects active or fallback profile using injected functions', async () => {
  const fakeRunner = async (cmd, args) => {
    if (args[0] === '--version') return { code: 0, stdout: 'agys v0.2.33', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }

  const fakeList = async () => [
    { name: 'work', active: true, priority: 2 },
    { name: 'backup', active: false, priority: 1 }
  ]

  const fakeQuota = async () => ({
    work: { profileName: 'work' },
    backup: { profileName: 'backup' }
  })

  // Active profile picked
  const res1 = await resolveAgyProfile({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    runCommandFn: fakeRunner,
    listFn: fakeList,
    quotaFn: fakeQuota
  })
  assert.deepEqual(res1, { profile: 'work', status: 'selected' })

  // When active is exhausted, fallback is picked
  const exhaustedActiveQuota = async () => ({
    work: { profileName: 'work', exhausted: true },
    backup: { profileName: 'backup' }
  })
  const res2 = await resolveAgyProfile({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    runCommandFn: fakeRunner,
    listFn: fakeList,
    quotaFn: exhaustedActiveQuota
  })
  assert.deepEqual(res2, { profile: 'backup', status: 'fallback' })
})

test('resolveAgyProfile returns status unavailable when agys CLI is unavailable', async () => {
  const failRunner = async () => ({ code: 1, stdout: '', stderr: 'command not found' })

  const res = await resolveAgyProfile({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    runCommandFn: failRunner
  })

  assert.deepEqual(res, { profile: null, status: 'unavailable' })
})

test('resolveAgyProfile returns null profile and status when mode is off', async () => {
  const res = await resolveAgyProfile({ env: isolatedEnv({ AGENT_HUB_AGYS: 'off' }) })
  assert.deepEqual(res, { profile: null, status: null })
})

test('resolveAgyProfile with the default mode and no reachable agys is unavailable, never a throw', async () => {
  // The default mode is 'auto', so an env with no agys settings still probes
  // agys. Inject an unreachable runner so the result does not depend on the
  // machine (the real agys may or may not be installed).
  const unreachable = async () => {
    throw new Error('agys not available')
  }
  assert.deepEqual(await resolveAgyProfile({ env: {}, runCommandFn: unreachable }), { profile: null, status: 'unavailable' })
  assert.deepEqual(await resolveAgyProfile({ env: null, runCommandFn: unreachable }), { profile: null, status: 'unavailable' })
})

test('resolveAgyProfile never throws on junk or errors', async () => {
  const throwingRunner = async () => {
    throw new Error('catastrophic failure')
  }

  // Explicit 'off' short-circuits without probing anything.
  assert.deepEqual(await resolveAgyProfile({ env: isolatedEnv({ AGENT_HUB_AGYS: 'off' }) }), { profile: null, status: null })
  assert.deepEqual(await resolveAgyProfile({ env: null, runCommandFn: throwingRunner }), { profile: null, status: 'unavailable' })
  assert.deepEqual(await resolveAgyProfile({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    runCommandFn: async () => ({ code: 0, stdout: 'agys v0.2.33', stderr: '' }),
    listFn: throwingRunner
  }), { profile: null, status: null })
  assert.deepEqual(await resolveAgyProfile({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    runCommandFn: async () => ({ code: 0, stdout: 'agys v0.2.33', stderr: '' }),
    selectFn: () => { throw new Error('select failed') }
  }), { profile: null, status: null })
})


test('profileFromEnv resolves only the explicit env profile, synchronously', async () => {
  const mod = await import('../src/providers/agys.mjs')
  assert.deepEqual(mod.profileFromEnv({}), { profile: null, status: null })
  assert.deepEqual(mod.profileFromEnv({ AGENT_HUB_AGYS_PROFILE: '  work  ' }), { profile: 'work', status: 'selected' })
  assert.deepEqual(mod.profileFromEnv({ AGENT_HUB_AGYS_PROFILE: '' }), { profile: null, status: null })
  assert.deepEqual(mod.profileFromEnv({ AGENT_HUB_AGYS: 'auto' }), { profile: null, status: null })
  assert.deepEqual(mod.profileFromEnv(null), { profile: null, status: null })
})

test('resolveAgyProfileSync resolves explicit AGENT_HUB_AGYS_PROFILE without calling execFn', () => {
  let execCalled = false
  const execFn = () => {
    execCalled = true
    return ''
  }
  const res = resolveAgyProfileSync({
    env: isolatedEnv({ AGENT_HUB_AGYS_PROFILE: 'custom-prof' }),
    execFn,
  })
  assert.equal(execCalled, false)
  assert.equal(res.profile, 'custom-prof')
  assert.equal(res.status, 'selected')
})

test('resolveAgyProfileSync in auto mode runs agys list and quota via execFn and picks with selectProfile', () => {
  const calls = []
  const execFn = (cmd, args) => {
    calls.push({ cmd, args })
    if (args[0] === 'list') return FIXTURE_AGYS_LIST
    if (args[0] === 'quota') return JSON.stringify(FIXTURE_AGYS_QUOTA)
    return ''
  }
  resetSyncProfileCache()
  const res = resolveAgyProfileSync({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    execFn,
  })
  assert.equal(res.profile, 'work')
  assert.equal(res.status, 'selected')
  assert.ok(Array.isArray(res.profiles))
  assert.equal(res.profiles.length, 3)
  assert.equal(res.profiles[0].name, 'work')
  assert.equal(res.profiles[0].status, 'selected')
  assert.equal(res.profiles[1].name, 'personal')
  assert.equal(res.profiles[1].status, 'exhausted')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].cmd, 'agys')
  assert.deepEqual(calls[0].args, ['list'])
  assert.equal(calls[1].cmd, 'agys')
  assert.deepEqual(calls[1].args, ['quota', '--json'])
})

test('resolveAgyProfileSync handles execFn errors gracefully (unavailable on ENOENT, null on generic error)', () => {
  resetSyncProfileCache()
  const enoentErr = new Error('not found')
  enoentErr.code = 'ENOENT'
  const unavailRes = resolveAgyProfileSync({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    execFn: () => {
      throw enoentErr
    },
  })
  assert.deepEqual(unavailRes, { profile: null, status: 'unavailable', profiles: [] })

  resetSyncProfileCache()
  const genericErr = new Error('generic failure')
  const genericRes = resolveAgyProfileSync({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    execFn: () => {
      throw genericErr
    },
  })
  assert.deepEqual(genericRes, { profile: null, status: null, profiles: [] })
})

test('resolveAgyProfileSync memoizes results so a counting execFn is called at most once within TTL', () => {
  resetSyncProfileCache()
  let callCount = 0
  const execFn = (cmd, args) => {
    callCount++
    if (args[0] === 'list') return FIXTURE_AGYS_LIST
    if (args[0] === 'quota') return JSON.stringify(FIXTURE_AGYS_QUOTA)
    return ''
  }
  const env = { AGENT_HUB_AGYS: 'auto' }
  const res1 = resolveAgyProfileSync({ env, execFn })
  const res2 = resolveAgyProfileSync({ env, execFn })
  assert.deepEqual(res1, res2)
  assert.equal(callCount, 2) // 1 for list, 1 for quota

  // Calling resetSyncProfileCache forces a re-execution
  resetSyncProfileCache()
  const res3 = resolveAgyProfileSync({ env, execFn })
  assert.deepEqual(res3, res1)
  assert.equal(callCount, 4) // 2 more calls
})

test('listAgysProfilesSync parses `agys list` via execFn and returns { available: true, profiles }', () => {
  const calls = []
  const execFn = (cmd, args) => {
    calls.push({ cmd, args })
    return FIXTURE_AGYS_LIST
  }
  const res = listAgysProfilesSync({ env: {}, execFn })
  assert.equal(res.available, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'agys')
  assert.deepEqual(calls[0].args, ['list'])
  assert.equal(res.profiles.length, 3)
  assert.deepEqual(res.profiles.map((p) => p.name), ['work', 'personal', 'backup'])
})

test('computeAgyLoadContext counts running/queued agy jobs on a profile in the SAME model group as in-flight, and tracks the most recent createdAt as lastAssigned', () => {
  const jobs = [
    { agent: 'agy', profile: 'work', model: 'gemini-3.8-flash', status: 'running', createdAt: '2026-09-22T10:00:00.000Z' },
    { agent: 'agy', profile: 'work', model: 'gemini-2.5-flash', status: 'queued', createdAt: '2026-09-22T10:05:00.000Z' },
    { agent: 'agy', profile: 'work', model: 'gemini-3.8-flash', status: 'succeeded', createdAt: '2026-09-22T09:00:00.000Z' }, // terminal: not in-flight
    { agent: 'agy', profile: 'personal', model: 'gemini-3.8-flash', status: 'running', createdAt: '2026-09-22T09:30:00.000Z' },
    { agent: 'agy', profile: 'work', model: 'claude-sonnet-4-6', status: 'running', createdAt: '2026-09-22T10:10:00.000Z' }, // different group
    { agent: 'opencode', profile: 'work', model: 'gemini-3.8-flash', status: 'running', createdAt: '2026-09-22T10:20:00.000Z' }, // not agy
  ]
  const listJobsFn = () => jobs

  const { inFlightByProfile, lastAssignedByProfile } = computeAgyLoadContext({
    modelGroup: 'gemini',
    listJobsFn,
    env: {},
    reservations: new Map(),
  })

  assert.equal(inFlightByProfile.work, 2, 'running + queued in the gemini group; terminal/other-group/other-agent excluded')
  assert.equal(inFlightByProfile.personal, 1)
  assert.equal(lastAssignedByProfile.work, Date.parse('2026-09-22T10:05:00.000Z'), 'most recent createdAt across ALL work/gemini jobs, including the terminal one')
  assert.equal(lastAssignedByProfile.personal, Date.parse('2026-09-22T09:30:00.000Z'))
})

test('computeAgyLoadContext folds active in-process reservations into inFlightByProfile, scoped by model group, and prunes expired ones', () => {
  const reservations = new Map()
  const now = () => 1_000_000
  reserveAgyLoadSlot({ profile: 'work', modelGroup: 'gemini', reservations, now })
  reserveAgyLoadSlot({ profile: 'work', modelGroup: 'gemini', reservations, now })
  reserveAgyLoadSlot({ profile: 'work', modelGroup: 'claude-gpt', reservations, now }) // different group
  reserveAgyLoadSlot({ profile: 'personal', modelGroup: 'gemini', reservations, now, ttlMs: 1 }) // will already be expired

  const { inFlightByProfile } = computeAgyLoadContext({
    modelGroup: 'gemini',
    listJobsFn: () => [],
    env: {},
    reservations,
    now: () => now() + 10, // past the 1ms TTL reservation, well within the default TTL
  })

  assert.equal(inFlightByProfile.work, 2, 'two active gemini reservations for work')
  assert.equal(inFlightByProfile.personal ?? 0, 0, 'expired reservation is pruned, not counted')
})

test('reserveAgyLoadSlot + resetAgyLoadReservations: reset clears every reservation', () => {
  const reservations = new Map()
  reserveAgyLoadSlot({ profile: 'work', modelGroup: 'gemini', reservations })
  resetAgyLoadReservations(reservations)
  const { inFlightByProfile } = computeAgyLoadContext({ modelGroup: 'gemini', listJobsFn: () => [], env: {}, reservations })
  assert.equal(inFlightByProfile.work ?? 0, 0)
})

test('AGY_LOAD_RESERVATION_TTL_MS is a short, positive, bounded default', () => {
  assert.ok(typeof AGY_LOAD_RESERVATION_TTL_MS === 'number' && AGY_LOAD_RESERVATION_TTL_MS > 0 && AGY_LOAD_RESERVATION_TTL_MS <= 60_000)
})

test('listAgysProfilesSync reports unavailable on ENOENT and a generic reason on any other execFn error', () => {
  const enoentErr = new Error('not found')
  enoentErr.code = 'ENOENT'
  const unavailRes = listAgysProfilesSync({ env: {}, execFn: () => { throw enoentErr } })
  assert.deepEqual(unavailRes, { available: false, profiles: [], reason: 'unavailable' })

  const genericErr = new Error('boom')
  const genericRes = listAgysProfilesSync({ env: {}, execFn: () => { throw genericErr } })
  assert.equal(genericRes.available, false)
  assert.deepEqual(genericRes.profiles, [])
  assert.match(genericRes.reason, /boom/)
})

const REAL_SHAPE_LIST = `Active Profiles:
PROFILE          PRIO  EMAIL                       CONFIG  PATH
esp (default)    0     esp-account@example.com     (-)     ~/.agys/profiles/esp
ita              0     ita-account@example.com     (-)     ~/.agys/profiles/ita
`

test('resolveAgyProfileSync threads the job model through so selection is quota-aware per model group', () => {
  const execFn = (cmd, args) => {
    if (args[0] === 'list') return REAL_SHAPE_LIST
    if (args[0] === 'quota') return JSON.stringify(REAL_SHAPE_QUOTA)
    return ''
  }

  // esp is the default/active profile but its Claude/GPT group is exhausted
  // (remainingFraction 0) -> a claude job must resolve to ita instead.
  resetSyncProfileCache()
  const claudeRes = resolveAgyProfileSync({ env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }), execFn, model: 'claude-sonnet-4-6', listJobsFn: () => [] })
  assert.equal(claudeRes.profile, 'ita')

  // A gemini job still prefers esp (more Gemini headroom than ita).
  resetSyncProfileCache()
  const geminiRes = resolveAgyProfileSync({ env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }), execFn, model: 'gemini-3.8-flash-low', listJobsFn: () => [] })
  assert.equal(geminiRes.profile, 'esp')
})

test('resolveAgyProfileSync cache key includes the model group, so a cached Gemini pick never leaks into a Claude/GPT resolution', () => {
  resetSyncProfileCache()
  let callCount = 0
  const execFn = (cmd, args) => {
    callCount++
    if (args[0] === 'list') return REAL_SHAPE_LIST
    if (args[0] === 'quota') return JSON.stringify(REAL_SHAPE_QUOTA)
    return ''
  }
  const env = { AGENT_HUB_AGYS: 'auto' }
  const listJobsFn = () => []

  const geminiRes = resolveAgyProfileSync({ env, execFn, model: 'gemini-3.8-flash-low', listJobsFn })
  assert.equal(geminiRes.profile, 'esp')
  assert.equal(callCount, 2)

  // Different model GROUP -> must not reuse the Gemini-cached result; esp is
  // exhausted for Claude/GPT, so a cache leak would wrongly keep returning esp.
  const claudeRes = resolveAgyProfileSync({ env, execFn, model: 'claude-sonnet-4-6', listJobsFn })
  assert.equal(claudeRes.profile, 'ita')
  assert.equal(callCount, 4, 'a distinct model group must re-resolve, not reuse the other group cache entry')

  // Same model group again within TTL -> memoized (list/quota snapshot reused);
  // the pick itself is recomputed on every call (T2), but with no job-store
  // activity between calls the same profile wins again.
  const claudeAgain = resolveAgyProfileSync({ env, execFn, model: 'claude-sonnet-4-6', listJobsFn })
  assert.equal(claudeAgain.profile, 'ita')
  assert.equal(callCount, 4)
})

test('resolveAgyProfile (async) threads the job model through selectFn for quota-aware auto selection', async () => {
  const fakeRunner = async (cmd, args) => {
    if (args[0] === '--version') return { code: 0, stdout: 'agys v0.2.33', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  const fakeList = async () => [
    { name: 'esp', active: true, priority: 0 },
    { name: 'ita', active: false, priority: 0 },
  ]
  const fakeQuota = async () => ({ esp: REAL_SHAPE_QUOTA[0], ita: REAL_SHAPE_QUOTA[1] })

  const claudeRes = await resolveAgyProfile({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    runCommandFn: fakeRunner,
    listFn: fakeList,
    quotaFn: fakeQuota,
    model: 'claude-sonnet-4-6',
    listJobsFn: () => [],
  })
  assert.equal(claudeRes.profile, 'ita', 'esp is exhausted for Claude/GPT quota')

  const geminiRes = await resolveAgyProfile({
    env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
    runCommandFn: fakeRunner,
    listFn: fakeList,
    quotaFn: fakeQuota,
    model: 'gemini-3.8-flash-low',
    listJobsFn: () => [],
  })
  assert.equal(geminiRes.profile, 'esp', 'esp still has the most Gemini headroom')
})

test('resolveAgyProfileSync recomputes the load-aware pick on every call even though the list/quota snapshot is cached, and (with reserve:true) spreads a same-tick burst across distinct profiles', () => {
  resetSyncProfileCache()
  const reservations = new Map()
  const execFn = (cmd, args) => {
    if (args[0] === 'list') return REAL_SHAPE_LIST // esp, ita, equal priority 0
    if (args[0] === 'quota') return JSON.stringify(REAL_SHAPE_QUOTA_EQUAL_GEMINI)
    return ''
  }

  const picks = []
  for (let i = 0; i < 2; i++) {
    const res = resolveAgyProfileSync({
      env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
      execFn,
      model: 'gemini-3.8-flash-low',
      listJobsFn: () => [], // no job-store activity: only the reservation map tracks the burst
      reservations,
      reserve: true,
    })
    picks.push(res.profile)
  }

  assert.equal(new Set(picks).size, 2, 'esp and ita have equal Gemini headroom; reserve:true must spread the 2 picks across both')
})

test('resolveAgyProfileSync: without reserve:true (the default), consecutive calls do not self-bias via reservations', () => {
  resetSyncProfileCache()
  const execFn = (cmd, args) => {
    if (args[0] === 'list') return REAL_SHAPE_LIST
    if (args[0] === 'quota') return JSON.stringify(REAL_SHAPE_QUOTA_EQUAL_GEMINI)
    return ''
  }

  const picks = []
  for (let i = 0; i < 2; i++) {
    const res = resolveAgyProfileSync({
      env: isolatedEnv({ AGENT_HUB_AGYS: 'auto' }),
      execFn,
      model: 'gemini-3.8-flash-low',
      listJobsFn: () => [],
      reservations: new Map(), // fresh map every call: no reservation carries over even if reserve were true
    })
    picks.push(res.profile)
  }

  assert.deepEqual(picks, [picks[0], picks[0]], 'identical inputs and no shared reservation -> the same deterministic pick both times')
})

test('getAgysMode respects precedence: env profile -> env auto -> env off -> setting -> default auto', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-mode-test-'))
  const envHome = { AGENT_HUB_HOME: tmpDir }

  // 1. Env profile non-empty
  assert.deepEqual(getAgysMode({ ...envHome, AGENT_HUB_AGYS_PROFILE: '  work  ', AGENT_HUB_AGYS: 'off' }), {
    mode: 'profile',
    profile: 'work',
    source: 'env',
  })

  // 2. Env auto
  assert.deepEqual(getAgysMode({ ...envHome, AGENT_HUB_AGYS: 'auto' }), {
    mode: 'auto',
    profile: null,
    source: 'env',
  })

  // 3. Env off
  assert.deepEqual(getAgysMode({ ...envHome, AGENT_HUB_AGYS: 'off' }), {
    mode: 'off',
    profile: null,
    source: 'env',
  })

  // 4. Persisted setting file
  const settingPath = path.join(tmpDir, 'agys-mode.json')
  fs.writeFileSync(settingPath, JSON.stringify({ mode: 'off' }))
  assert.deepEqual(getAgysMode(envHome), {
    mode: 'off',
    profile: null,
    source: 'setting',
  })

  fs.writeFileSync(settingPath, JSON.stringify({ mode: 'profile', profile: 'custom-pinned' }))
  assert.deepEqual(getAgysMode(envHome), {
    mode: 'profile',
    profile: 'custom-pinned',
    source: 'setting',
  })

  // 5. Missing / corrupt file -> default auto
  fs.writeFileSync(settingPath, 'corrupted not json {{{')
  assert.deepEqual(getAgysMode(envHome), {
    mode: 'auto',
    profile: null,
    source: 'default',
  })

  fs.unlinkSync(settingPath)
  assert.deepEqual(getAgysMode(envHome), {
    mode: 'auto',
    profile: null,
    source: 'default',
  })
})

test('getAgysMode default is auto: no env and no settings -> auto; env off -> off; setting off -> off', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-default-test-'))
  const envHome = { AGENT_HUB_HOME: tmpDir }

  // no env and no settings file -> mode 'auto', source 'default'
  assert.deepEqual(getAgysMode(envHome), {
    mode: 'auto',
    profile: null,
    source: 'default',
  })

  // env AGENT_HUB_AGYS=off -> off
  assert.deepEqual(getAgysMode({ ...envHome, AGENT_HUB_AGYS: 'off' }), {
    mode: 'off',
    profile: null,
    source: 'env',
  })

  // a settings file with mode off -> off
  const settingPath = path.join(tmpDir, 'agys-mode.json')
  fs.writeFileSync(settingPath, JSON.stringify({ mode: 'off' }))
  assert.deepEqual(getAgysMode(envHome), {
    mode: 'off',
    profile: null,
    source: 'setting',
  })
})

test('setAgysMode validates input, writes atomically, and invalidates sync profile cache', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-mode-set-'))
  const env = { AGENT_HUB_HOME: tmpDir }

  // Validation
  assert.throws(() => setAgysMode({ mode: 'invalid' }, env), /invalid mode/i)
  assert.throws(() => setAgysMode({ mode: 'profile', profile: '' }, env), /profile/i)
  assert.throws(() => setAgysMode({ mode: 'profile', profile: null }, env), /profile/i)

  // Valid set
  const saved = setAgysMode({ mode: 'profile', profile: 'pinned-test' }, env)
  assert.deepEqual(saved, { mode: 'profile', profile: 'pinned-test', source: 'setting' })
  assert.deepEqual(getAgysMode(env), { mode: 'profile', profile: 'pinned-test', source: 'setting' })

  // Cache invalidation: populate sync cache, change mode, verify cache is cleared
  let callCount = 0
  const execFn = (cmd, args) => {
    callCount++
    if (args[0] === 'list') return FIXTURE_AGYS_LIST
    if (args[0] === 'quota') return JSON.stringify(FIXTURE_AGYS_QUOTA)
    return ''
  }
  setAgysMode({ mode: 'auto' }, env)
  const r1 = resolveAgyProfileSync({ env, execFn })
  assert.equal(r1.profile, 'work')
  assert.equal(callCount, 2)

  // Second call within TTL uses memo
  resolveAgyProfileSync({ env, execFn })
  assert.equal(callCount, 2)

  // setAgysMode invalidates memo immediately
  setAgysMode({ mode: 'profile', profile: 'backup' }, env)
  const r2 = resolveAgyProfileSync({ env, execFn })
  assert.equal(r2.profile, 'backup')
  assert.equal(callCount, 4) // called again because memo was invalidated
})

test('safe degradation: with mode auto or pinned profile and agys unavailable, resolves to plain agy without error', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-safe-degradation-'))
  const env = { AGENT_HUB_HOME: tmpDir }
  const failingExecFn = () => {
    const err = new Error('spawn ENOENT')
    err.code = 'ENOENT'
    throw err
  }

  // 1. Mode auto with unavailable agys
  setAgysMode({ mode: 'auto' }, env)
  const autoRes = resolveAgyProfileSync({ env, execFn: failingExecFn })
  assert.deepEqual(autoRes, { profile: null, status: 'unavailable', profiles: [] })
  const autoCmd = resolveAgyCommand({ profile: autoRes.profile, agyCmd: 'agy', agyArgv: ['-p', 'task'] })
  assert.deepEqual(autoCmd, { cmd: 'agy', args: ['-p', 'task'] })

  // 2. Pinned profile in setting with unavailable agys
  setAgysMode({ mode: 'profile', profile: 'pinned-profile' }, env)
  const pinnedRes = resolveAgyProfileSync({ env, execFn: failingExecFn })
  assert.deepEqual(pinnedRes, { profile: null, status: 'unavailable', profiles: [] })
  const pinnedCmd = resolveAgyCommand({ profile: pinnedRes.profile, agyCmd: 'agy', agyArgv: ['-p', 'task'] })
  assert.deepEqual(pinnedCmd, { cmd: 'agy', args: ['-p', 'task'] })
})

test('agysProfilesSnapshot reports mode, source and pinnedProfile from getAgysMode', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-snapshot-mode-'))
  const env = { AGENT_HUB_HOME: tmpDir }
  const fakeRunner = async (cmd, args) => {
    if (args[0] === '--version') return { code: 0, stdout: 'agys v0.2.33', stderr: '' }
    if (args[0] === 'list') return { code: 0, stdout: FIXTURE_AGYS_LIST, stderr: '' }
    if (args[0] === 'quota') return { code: 0, stdout: JSON.stringify(FIXTURE_AGYS_QUOTA), stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }

  // Default mode auto
  const snap1 = await agysProfilesSnapshot({ env, runCommandFn: fakeRunner })
  assert.equal(snap1.mode, 'auto')
  assert.equal(snap1.source, 'default')
  assert.equal(snap1.pinnedProfile, null)

  // Persisted setting profile
  setAgysMode({ mode: 'profile', profile: 'personal' }, env)
  const snap2 = await agysProfilesSnapshot({ env, runCommandFn: fakeRunner })
  assert.equal(snap2.mode, 'profile')
  assert.equal(snap2.source, 'setting')
  assert.equal(snap2.pinnedProfile, 'personal')
  assert.equal(snap2.selected?.name, 'personal')

  // Env override wins over setting
  const snap3 = await agysProfilesSnapshot({
    env: { ...env, AGENT_HUB_AGYS_PROFILE: 'work' },
    runCommandFn: fakeRunner,
  })
  assert.equal(snap3.mode, 'profile')
  assert.equal(snap3.source, 'env')
  assert.equal(snap3.pinnedProfile, 'work')
})

// --- T4: failover after a quota (429) failure -------------------------------

test('parseResetDurationMs parses the real "Resets in XhYmZs" provider message', () => {
  assert.equal(
    parseResetDurationMs('Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4h26m13s.'),
    ((4 * 60 + 26) * 60 + 13) * 1000
  )
  assert.equal(parseResetDurationMs('Resets in 45m'), 45 * 60 * 1000)
  assert.equal(parseResetDurationMs('Resets in 30s'), 30 * 1000)
  assert.equal(parseResetDurationMs('Resets in 2h'), 2 * 60 * 60 * 1000)
  assert.equal(parseResetDurationMs('no reset info here'), null)
  assert.equal(parseResetDurationMs(null), null)
  assert.equal(parseResetDurationMs(undefined), null)
})

test('recordQuotaExhaustion + isProfileExhaustedFor: a recorded profile+group is exhausted until its reset, then not', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-exhaustion-'))
  const env = { AGENT_HUB_HOME: tmpDir }
  let now = 1_000_000

  recordQuotaExhaustion({
    profile: 'esp',
    modelGroup: 'claude-gpt',
    message: 'Individual quota reached. Resets in 1h0m0s.',
    env,
    now: () => now,
  })

  assert.equal(isProfileExhaustedFor({ profile: 'esp', modelGroup: 'claude-gpt', env, now: () => now }), true)
  // A different group on the SAME profile is unaffected.
  assert.equal(isProfileExhaustedFor({ profile: 'esp', modelGroup: 'gemini', env, now: () => now }), false)
  // A different profile is unaffected.
  assert.equal(isProfileExhaustedFor({ profile: 'ita', modelGroup: 'claude-gpt', env, now: () => now }), false)

  // Still exhausted just before reset...
  now = 1_000_000 + 60 * 60 * 1000 - 1
  assert.equal(isProfileExhaustedFor({ profile: 'esp', modelGroup: 'claude-gpt', env, now: () => now }), true)
  // ...and clear at/after reset.
  now = 1_000_000 + 60 * 60 * 1000
  assert.equal(isProfileExhaustedFor({ profile: 'esp', modelGroup: 'claude-gpt', env, now: () => now }), false)
})

test('recordQuotaExhaustion uses a bounded default (1h) when the message has no parseable reset', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-exhaustion-default-'))
  const env = { AGENT_HUB_HOME: tmpDir }
  let now = 0
  recordQuotaExhaustion({ profile: 'esp', modelGroup: 'gemini', message: 'quota reached, no timing info', env, now: () => now })

  now = 60 * 60 * 1000 - 1
  assert.equal(isProfileExhaustedFor({ profile: 'esp', modelGroup: 'gemini', env, now: () => now }), true)
  now = 60 * 60 * 1000
  assert.equal(isProfileExhaustedFor({ profile: 'esp', modelGroup: 'gemini', env, now: () => now }), false)
})

test('recordQuotaExhaustion persists to disk (readQuotaExhaustion) and survives a fresh read', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-exhaustion-persist-'))
  const env = { AGENT_HUB_HOME: tmpDir }
  recordQuotaExhaustion({ profile: 'esp', modelGroup: 'claude-gpt', message: 'Resets in 2h0m0s.', env, now: () => 0 })

  const store = readQuotaExhaustion(env)
  assert.ok(store.esp)
  assert.equal(store.esp['claude-gpt'].resetAt, 2 * 60 * 60 * 1000)
})

test('resolveAgyProfileSync skips a profile recorded as exhausted for the job model group, even when agys quota --json has not caught up yet', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-exhaustion-sync-'))
  const env = { AGENT_HUB_HOME: tmpDir, AGENT_HUB_AGYS: 'auto' }
  const execFn = (cmd, args) => {
    if (args[0] === 'list') return REAL_SHAPE_LIST
    // Report BOTH profiles as fully healthy: agys quota --json has not
    // propagated the 429 esp just hit yet — the exhaustion record must still
    // steer selection away from esp for the claude group.
    if (args[0] === 'quota') {
      return JSON.stringify([
        { profileName: 'esp', active: true, quota: { groups: [{ displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-5h', remainingFraction: 1 }] }] } },
        { profileName: 'ita', active: false, quota: { groups: [{ displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-5h', remainingFraction: 1 }] }] } },
      ])
    }
    return ''
  }

  recordQuotaExhaustion({ profile: 'esp', modelGroup: 'claude-gpt', message: 'Resets in 1h0m0s.', env, now: () => 0 })
  resetSyncProfileCache()

  const res = resolveAgyProfileSync({ env, execFn, model: 'claude-sonnet-4-6', now: () => 0 })
  assert.equal(res.profile, 'ita', 'esp must be skipped even though its agys quota --json snapshot looks healthy')
})

test('resolveAgyProfile (async) skips a profile recorded as exhausted for the job model group', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-exhaustion-async-'))
  const env = { AGENT_HUB_HOME: tmpDir, AGENT_HUB_AGYS: 'auto' }
  const fakeRunner = async (cmd, args) => (args[0] === '--version' ? { code: 0, stdout: 'agys v0.2.33', stderr: '' } : { code: 0, stdout: '', stderr: '' })
  const fakeList = async () => [
    { name: 'esp', active: true, priority: 0 },
    { name: 'ita', active: false, priority: 0 },
  ]
  const fakeQuota = async () => ({
    esp: { quota: { groups: [{ displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-5h', remainingFraction: 1 }] }] } },
    ita: { quota: { groups: [{ displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-5h', remainingFraction: 1 }] }] } },
  })

  // Record with the REAL clock: resolveAgyProfile has no injectable `now`,
  // so the exhaustion window must genuinely be in the future.
  recordQuotaExhaustion({ profile: 'esp', modelGroup: 'claude-gpt', message: 'Resets in 1h0m0s.', env })

  const res = await resolveAgyProfile({
    env,
    runCommandFn: fakeRunner,
    listFn: fakeList,
    quotaFn: fakeQuota,
    model: 'claude-sonnet-4-6',
  })
  assert.equal(res.profile, 'ita')
})

test('recordQuotaExhaustion invalidates the sync profile cache so the next resolution re-reads the exhaustion store', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agys-exhaustion-invalidate-'))
  const env = { AGENT_HUB_HOME: tmpDir, AGENT_HUB_AGYS: 'auto' }
  let callCount = 0
  const execFn = (cmd, args) => {
    callCount++
    if (args[0] === 'list') return REAL_SHAPE_LIST
    if (args[0] === 'quota') return JSON.stringify(REAL_SHAPE_QUOTA)
    return ''
  }

  resetSyncProfileCache()
  const before = resolveAgyProfileSync({ env, execFn, model: 'claude-sonnet-4-6' })
  assert.equal(before.profile, 'ita', 'esp is already exhausted per REAL_SHAPE_QUOTA fixture')
  assert.equal(callCount, 2)

  // Cached within TTL: a second call must not re-exec.
  resolveAgyProfileSync({ env, execFn, model: 'claude-sonnet-4-6' })
  assert.equal(callCount, 2)

  // Recording a fresh exhaustion (e.g. ita also just 429'd) must invalidate
  // the cache so the NEXT resolution re-reads the exhaustion store, instead
  // of serving the stale cached 'ita' pick for up to SYNC_PROFILE_CACHE_TTL_MS.
  recordQuotaExhaustion({ profile: 'ita', modelGroup: 'claude-gpt', message: 'Resets in 1h0m0s.', env, now: () => 0 })
  resolveAgyProfileSync({ env, execFn, model: 'claude-sonnet-4-6' })
  assert.equal(callCount, 4, 'the cache must have been invalidated, forcing a fresh list+quota exec')
})

