// What a Handoff asks for: the goals, rules and limits to pick from. One copy for
// Hive's own window (HandoffModal) and Remote View.

/**
 * Standing-rule reminders for the "Execute the plan I approved above" handoff
 * preset (HandoffModal). The user kept retyping the same fixed instructions in
 * the Custom box every handoff; these turn that recurring block into fixed,
 * default-on checkboxes that appear only when the `plan` preset is selected.
 *
 * Framing matters: each reminder is an OPERATING RULE appended INSIDE the single
 * plan goal — NOT a separate goal. /goal joins separate goals with "AND ALSO"
 * and its Haiku evaluator treats each as a verifiable done-condition. "Keep code
 * quality high" is not something the evaluator can independently verify, so as a
 * standalone goal it would burn turns forever. As a guardrail inside the plan
 * goal it simply steers behavior without gating completion.
 */
export interface PlanReminder {
  /** Stable id used for checkbox state + tests. */
  key: string
  /** Short text shown next to the checkbox. */
  label: string
  /** The operating rule appended to the plan goal when checked. */
  rule: string
}

// Wording is intentionally GENERIC (no project-specific names like a particular
// style guide or workflow), so these read sensibly for any agent/repo.
export const PLAN_REMINDERS: PlanReminder[] = [
  {
    key: 'dev-workflow',
    // The label deliberately does NOT list the steps. The previous wording
    // spelled out "sync → implement → test → bump → commit", and an agent read
    // that enumeration AS the workflow: it never opened the skill, so the
    // self-review step — which is IN the skill and not in the list — was
    // skipped on 18 consecutive MRs and the external reviewer caught what it
    // should have. A partial restatement of a sequence is the thing that gets
    // followed, because it is nearer and cheaper than the source.
    label: 'Invoke the repo dev-workflow skill for every MR — every step, in order',
    rule: 'Start every MR by invoking Skill(dev-workflow) — actually invoke it; do not recite its steps from memory.'
  },
  {
    key: 'styleguide',
    label: "If there is UI, strictly follow the style guide — don't invent components or styles",
    rule: 'If there is UI, strictly follow the style guide; do not invent any component or style.'
  },
  {
    key: 'code-quality',
    label: 'Keep code quality high',
    rule: 'Keep code quality high: clear naming, no dead code, and adequate test coverage.'
  },
  {
    key: 'batch-confirm',
    label: 'Handle all non-blocking minor issues yourself, then confirm once at the end',
    rule: 'Resolve every non-blocking minor issue on your own; only come back to confirm with me once everything is finished, not piecemeal.'
  },
  {
    key: 'ai-review',
    label: 'After the MR, act on the AI review verdict (fix issues, or merge if clean)',
    rule: 'After opening each MR, act on the AI review verdict: if it flags problems, resolve them; if it reports no problems, merge.'
  }
]

/** Every reminder key — the default-checked set (all reminders on by default). */
export const DEFAULT_REMINDER_KEYS: readonly string[] = PLAN_REMINDERS.map((r) => r.key)

// "How to test" is a single CHOICE, not a checkbox — the user picks ONE way the
// agent should verify. 'other' takes free text. The chosen method's rule is
// injected into the plan goal (right after the dev-workflow rule).
export interface TestMethod {
  key: string
  label: string
  /** Goal text for this method; empty for 'other' (the custom text is used). */
  rule: string
}
export const TEST_METHODS: TestMethod[] = [
  { key: 'local', label: 'Local pr:check', rule: 'Test by running the local pr:check.' },
  { key: 'remote', label: 'Remote gate', rule: 'Test via the remote gate.' },
  { key: 'other', label: 'Other', rule: '' }
]
export const DEFAULT_TEST_METHOD = 'local'

/**
 * The goal text for the chosen test method. For 'other', the trimmed custom text
 * is used; a blank custom text yields '' (nothing injected). Pure/testable.
 */
export function resolveTestRule(methodKey: string, customText?: string): string {
  if (methodKey === 'other') return (customText || '').trim()
  const m = TEST_METHODS.find((t) => t.key === methodKey)
  return m ? m.rule : ''
}

/**
 * Append the checked standing-rule reminders to the base plan goal as ONE
 * guardrail block. Returns the base text unchanged when nothing is checked, so
 * an empty selection can never alter the goal. Order follows PLAN_REMINDERS (not
 * the set's insertion order) for a stable, deterministic string.
 *
 * `customRule` is the user's own one-off rule for this run, typed into the
 * "Custom rule" box under the standing list. It is appended LAST so the fixed
 * rules keep their stable numbering no matter what is typed, and it is treated
 * as absent when blank — an empty or whitespace-only box must never add a
 * dangling numbered item. It carries no checkbox of its own: typing text is the
 * opt-in, clearing it is the opt-out.
 */
export function appendPlanReminders(
  basePlanText: string,
  checkedKeys: ReadonlySet<string>,
  customRule?: string,
  testRule?: string
): string {
  const rules = PLAN_REMINDERS.filter((r) => checkedKeys.has(r.key)).map((r) => r.rule)
  // The chosen "how to test" rule sits right after dev-workflow (index 0), so it
  // reads as rule 2 — matching the standing-rules ordering the user set. splice
  // at 1 lands at the end when the list is shorter, so it's always included.
  const test = (testRule || '').trim()
  if (test) rules.splice(1, 0, test)
  const custom = (customRule || '').trim()
  if (custom) rules.push(custom)
  if (rules.length === 0) return basePlanText
  const block = rules.map((r, i) => `${i + 1}. ${r}`).join(' ')
  return `${basePlanText}. While doing so, follow these standing rules: ${block}`
}

export interface GoalPreset {
  key: string
  label: string
  needsSpecify: boolean
  render: (specify: string) => string
}

export const GOAL_PRESETS: GoalPreset[] = [
  // v2.2.3: prompts strengthened to force per-item explicit reporting.
  // Without this, /goal's Haiku evaluator (which only reads what claude
  // SAYS in the transcript, can't independently verify) may keep judging
  // "not verified" even when claude silently did the work — burning
  // turns on redundant checks until the turn cap trips.
  { key: 'plan', label: 'Execute the plan I approved above (Plan Mode)', needsSpecify: false,
    render: () => 'work through the plan you presented via ExitPlanMode above, item by item. After finishing each item, briefly state which item you completed and how you verified it (test output, file paths, commit sha). Only consider done when every item is both implemented AND verified' },
  { key: 'feature', label: 'Feature done', needsSpecify: true,
    render: s => `implement this feature and verify it works: ${s}. After each substantive change, briefly state what changed and how you verified it (test output, screenshot, file diff). Only consider done when the feature is both implemented AND verified` },
  { key: 'tests', label: 'Tests pass (npm test / vitest / etc.)', needsSpecify: false,
    render: () => 'the project test command (npm test / vitest run / pytest — whichever this project uses) exits 0 with zero failures. Run the command and quote its actual exit code and pass/fail summary in the conversation so completion can be verified from the transcript' },
  { key: 'lint', label: 'Lint clean', needsSpecify: false,
    render: () => 'the project lint command exits 0 with zero errors. Run the command and quote its actual output so completion can be verified from the transcript' }
]

export type RopeKey = 'quick' | 'normal' | 'marathon'
export interface RopePresetUI { key: RopeKey; label: string; hint: string; turns: number; cost: number; wallH: number }
export const ROPE_PRESETS: RopePresetUI[] = [
  { key: 'quick',    label: 'Quick',    hint: '~15m · ~$1',  turns: 15,  cost: 1,  wallH: 0.25 },
  { key: 'normal',   label: 'Normal',   hint: '~2h · ~$5',   turns: 60,  cost: 5,  wallH: 2 },
  { key: 'marathon', label: 'Marathon', hint: '~8h · ~$20',  turns: 200, cost: 20, wallH: 8 }
]

/** What the owner picked in a Handoff form. */
export interface HandoffPicks {
  presets: string[]
  /** Text of the presets that need one. */
  specify: Record<string, string>
  reminders: string[]
  customRule: string
  test: string
  testCustom: string
  free: string
}

/** The goals to hold, in form order. A picked preset whose text is missing is left out. */
export function buildHandoffGoals(p: HandoffPicks): string[] {
  const out: string[] = []
  for (const preset of GOAL_PRESETS) {
    if (!p.presets.includes(preset.key)) continue
    if (preset.needsSpecify) {
      const s = (p.specify[preset.key] || '').trim()
      if (s) out.push(preset.render(s))
    } else if (preset.key === 'plan') {
      // The rules ride inside the single plan goal.
      out.push(appendPlanReminders(preset.render(''), new Set(p.reminders), p.customRule, resolveTestRule(p.test, p.testCustom)))
    } else out.push(preset.render(''))
  }
  const free = p.free.trim()
  if (free) out.push(free)
  return out
}

/** The page script Remote View serves: the same choices, without the goal texts. */
export const handoffScript = (): string => `window.hiveHandoff = ${JSON.stringify({
  presets: GOAL_PRESETS.map(({ key, label, needsSpecify }) => ({ key, label, needsSpecify })),
  reminders: PLAN_REMINDERS.map(({ key, label }) => ({ key, label })),
  tests: TEST_METHODS.map(({ key, label }) => ({ key, label })), test: DEFAULT_TEST_METHOD,
  ropes: ROPE_PRESETS.map(({ key, label, hint }) => ({ key, label, hint }))
}).replace(/</g, '\\u003c')};\n`
