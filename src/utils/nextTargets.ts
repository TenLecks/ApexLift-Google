import type {
  CompletedWorkoutSession,
  ExerciseDefinition,
  LoggedExercise,
  LoggedSet,
  MuscleGroup,
  PastCycle,
  WeeklyExerciseTarget,
  WeightUnit,
} from '../types/workout';
import { exerciseKey, profileFor } from './similarExercises';

// RPE-aware double progression (spec §3). Pure: no storage, no program lookups.

export type ExerciseClass = 'compound' | 'isolation';

export interface SetTarget {
  weight: number;
  reps: number;
  rpe: number;
}

export interface ExercisePlan {
  targetWeight: number;
  sets: SetTarget[];
  reason: string;
  lastTime?: { weight: number; reps: number; rpe: number; date: string };
  isFirstTime: boolean;
}

export interface PlanExerciseArgs {
  exercise: ExerciseDefinition;
  weekNumber: number;
  isDeload: boolean;
  unit: WeightUnit;
  chosenSubstitution?: string;
  workouts: CompletedWorkoutSession[];
  pastCycles?: PastCycle[];
  manualTarget?: WeeklyExerciseTarget;
  /** Deload weeks are skipped as history (their lighter numbers are not a baseline). */
  isDeloadWeek?: (week: number) => boolean;
}

const MAJOR_MUSCLES: MuscleGroup[] = ['Chest', 'Back / Lats', 'Quads', 'Hamstrings', 'Glutes'];

export function classifyExercise(ex: ExerciseDefinition): ExerciseClass {
  if (ex.isHeavyOrBackoff === 'heavy' || ex.isHeavyOrBackoff === 'backoff') return 'compound';
  const hitsMajor = ex.targetMuscles.some((m) => MAJOR_MUSCLES.includes(m));
  return ex.targetMuscles.length >= 2 && hitsMajor ? 'compound' : 'isolation';
}

export function targetRpeOf(ex: ExerciseDefinition): number {
  const parts = ex.targetRpe.split('-').map((p) => parseFloat(p));
  const upper = parts[parts.length - 1];
  return Number.isFinite(upper) ? upper : 9;
}

export function isDumbbellExercise(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes('db') || n.includes('dumbbell');
}

export function weightStep(exName: string, unit: WeightUnit): number {
  if (unit === 'lbs') return 5;
  return isDumbbellExercise(exName) ? 2 : 2.5;
}

export function roundToStep(value: number, step: number): number {
  return Math.round(Math.round(value / step) * step * 100) / 100;
}

const isTechniqueSet = (s: LoggedSet) =>
  s.intensityTechniqueApplied !== undefined && s.intensityTechniqueApplied !== 'none';

interface HistorySession {
  session: CompletedWorkoutSession;
  pastCycleNumber?: number;
  isDeload: boolean;
}

interface LastSession {
  sets: LoggedSet[];
  date: string;
  weekNumber: number;
  pastCycleNumber?: number;
  fromDeload: boolean;
  /** Same place in the program (same rep range), not just the same exercise elsewhere. */
  sameSlot: boolean;
}

const loggedName = (e: LoggedExercise) => e.chosenSubstitution?.trim() || e.exerciseName;

// 0 kg counts: it is how bodyweight sets are logged.
function workingSetsOf(ex: LoggedExercise): LoggedSet[] {
  return ex.sets.filter((s) => !s.isWarmup && s.completed && s.weight >= 0 && s.reps > 0);
}

/**
 * Everything logged before this week, newest first. All normal weeks come before any deload
 * week (also across cycles), because a deload's lighter numbers are not a baseline.
 */
function historyOf(args: PlanExerciseArgs): HistorySession[] {
  const isDeloadWeek = args.isDeloadWeek ?? (() => false);
  const newestFirst = (sessions: CompletedWorkoutSession[], pastCycleNumber?: number): HistorySession[] =>
    [...sessions]
      .sort((a, b) => b.weekNumber - a.weekNumber)
      .map((session) => ({ session, pastCycleNumber, isDeload: isDeloadWeek(session.weekNumber) }));
  const all = [
    ...newestFirst(args.workouts.filter((w) => w.weekNumber < args.weekNumber)),
    ...[...(args.pastCycles ?? [])].reverse().flatMap((c) => newestFirst(c.completedWorkouts, c.cycleNumber)),
  ];
  return [...all.filter((h) => !h.isDeload), ...all.filter((h) => h.isDeload)];
}

/** The latest time this exercise was done, wherever it sat in the program. */
function findLastSession(history: HistorySession[], exerciseId: string, name: string): LastSession | null {
  const key = exerciseKey(name);
  for (let i = 0; i < history.length; ) {
    // Both workouts of one week are compared together, so the same slot wins over the other day.
    const { pastCycleNumber, isDeload, session } = history[i];
    let j = i;
    const matches: LastSession[] = [];
    for (; j < history.length; j++) {
      const h = history[j];
      if (h.session.weekNumber !== session.weekNumber || h.pastCycleNumber !== pastCycleNumber || h.isDeload !== isDeload) break;
      for (const e of h.session.exercises) {
        const sets = exerciseKey(loggedName(e)) === key ? workingSetsOf(e) : [];
        if (sets.length > 0) {
          matches.push({
            sets, date: h.session.dateCompleted, weekNumber: session.weekNumber, pastCycleNumber,
            fromDeload: isDeload, sameSlot: e.exerciseId === exerciseId,
          });
        }
      }
    }
    if (matches.length > 0) return matches.find((m) => m.sameSlot) ?? matches[0];
    i = j;
  }
  return null;
}

// Epley with reps in reserve: 8 reps @ RPE 9 is worth 9 reps to failure.
const strengthFactor = (reps: number, rpe: number) => 1 + (reps + Math.max(0, 10 - rpe)) / 30;
const est1RM = (s: LoggedSet, fallbackRpe: number) => s.weight * strengthFactor(s.reps, s.rpe > 0 ? s.rpe : fallbackRpe);
const best1RM = (sets: LoggedSet[], fallbackRpe: number) => Math.max(...sets.map((s) => est1RM(s, fallbackRpe)));

/** Estimated 1RM for an exercise never done before, from the most recent similar exercise. */
function estimateFromSimilar(history: HistorySession[], name: string, T: number): { oneRm: number; source: string } | null {
  const target = profileFor(name);
  if (!target || target.ratio === null) return null;
  for (const sameGroup of [true, false]) {
    for (const { session } of history) {
      let best: { oneRm: number; source: string } | null = null;
      for (const e of session.exercises) {
        const from = profileFor(loggedName(e));
        if (!from || from.ratio === null || from.pattern !== target.pattern) continue;
        if (sameGroup && from.group !== target.group) continue;
        const sets = workingSetsOf(e).filter((s) => s.weight > 0);
        if (sets.length === 0) continue;
        const oneRm = (best1RM(sets, T) * target.ratio) / from.ratio;
        if (!best || oneRm > best.oneRm) best = { oneRm, source: loggedName(e).replace(/\s*\((heavy|back ?off)\)$/i, '') };
      }
      if (best) return best;
    }
  }
  return null;
}

type RuleKind = 'up' | 'jump' | 'reps' | 'hold' | 'drop' | 'deload';

function nextFor(
  last: LoggedSet,
  ex: ExerciseDefinition,
  cls: ExerciseClass,
  T: number,
  step: number,
  isDeload: boolean
): SetTarget & { kind: RuleKind } {
  const w = last.weight;
  const rpe = last.rpe > 0 ? last.rpe : T; // missing RPE = on target
  const reduce = (pct: number) => (w <= 0 ? 0 : Math.max(step, Math.min(roundToStep(w * (1 - pct), step), w - step)));

  if (isDeload) return { weight: reduce(0.1), reps: ex.minReps, rpe: T - 2, kind: 'deload' };
  if (last.reps >= ex.maxReps) {
    return rpe <= T
      ? { weight: w + step, reps: ex.minReps, rpe: T, kind: 'up' }
      : { weight: w, reps: last.reps, rpe: T, kind: 'hold' };
  }
  if (last.reps < ex.minReps) return { weight: reduce(0.05), reps: ex.minReps, rpe: T, kind: 'drop' };
  if (rpe <= T - 2) {
    return cls === 'compound'
      ? { weight: w + step, reps: last.reps, rpe: T, kind: 'jump' }
      : { weight: w, reps: Math.min(last.reps + 2, ex.maxReps), rpe: T, kind: 'reps' };
  }
  if (rpe <= T) return { weight: w, reps: Math.min(last.reps + 1, ex.maxReps), rpe: T, kind: 'reps' };
  return { weight: w, reps: last.reps, rpe: T, kind: 'hold' };
}

function reasonFor(kind: RuleKind, last: LoggedSet, next: SetTarget, unit: WeightUnit): string {
  const u = unit;
  switch (kind) {
    case 'up':
      return `Hit ${last.reps} reps @${last.rpe} — up to ${next.weight} ${u}`;
    case 'jump':
      return `RPE ${last.rpe} at ${last.weight} ${u} — jumping to ${next.weight} ${u}`;
    case 'reps':
      return `Aim for ${next.reps} reps`;
    case 'hold':
      return `Hold ${next.weight} ${u} × ${next.reps} — own it first`;
    case 'drop':
      return `Missed the range — dropping to ${next.weight} ${u}`;
    case 'deload':
      return `Deload week — ${next.weight} ${u}`;
  }
}

const topSetOf = (sets: LoggedSet[]) => sets.reduce((a, b) => (b.weight * b.reps > a.weight * a.reps ? b : a));

export function planExercise(args: PlanExerciseArgs): ExercisePlan {
  const { exercise: ex, unit, isDeload } = args;
  const sub = args.chosenSubstitution?.trim() || undefined;
  const name = sub ?? ex.name;
  // Only targets the owner set by hand count, and only for the exercise they were set for.
  const manualTarget = args.manualTarget?.isCustomOverride && !sub ? args.manualTarget : undefined;
  const T = targetRpeOf(ex);
  const step = weightStep(name, unit);
  const count = Math.max(1, ex.workingSetsCount);
  const hasTechnique = ex.lastSetTechnique !== undefined && ex.lastSetTechnique !== 'none';
  const history = historyOf(args);
  const last = findLastSession(history, ex.id, name);
  const lastTime = last
    ? (() => {
        const top = topSetOf(last.sets);
        return { weight: top.weight, reps: top.reps, rpe: top.rpe, date: last.date };
      })()
    : undefined;

  const uniform = (weight: number, reps: number, rpe: number, reason: string, isFirstTime: boolean): ExercisePlan => ({
    targetWeight: weight,
    sets: Array.from({ length: count }, () => ({ weight, reps, rpe })),
    reason,
    lastTime,
    isFirstTime,
  });
  const deloadOf = (w: number) => (w <= 0 ? 0 : Math.max(step, Math.min(roundToStep(w * 0.9, step), w - step)));
  /** A plan from one working weight; reduced when this is a deload week. */
  const fromBase = (base: number, reason: string, isFirstTime: boolean) =>
    isDeload
      ? uniform(deloadOf(base), ex.minReps, T - 2, isFirstTime ? `Deload week, ${reason.charAt(0).toLowerCase()}${reason.slice(1)}` : `Deload week — ${deloadOf(base)} ${unit}`, isFirstTime)
      : uniform(base, ex.minReps, T, reason, isFirstTime);
  /** The weight for the bottom of this rep range at target RPE. */
  const weightFor = (oneRm: number) => oneRm / strengthFactor(ex.minReps, T);

  if (manualTarget) {
    return uniform(manualTarget.targetWeight, manualTarget.targetRepsMin, manualTarget.targetRpe, 'Your target from Weekly targets', !last);
  }

  if (!last) {
    if (profileFor(name)?.ratio === null) return uniform(0, ex.minReps, isDeload ? T - 2 : T, 'First time — start with bodyweight (0 kg added)', true);
    const estimate = estimateFromSimilar(history, name, T);
    if (estimate) {
      // Rounded down: a first session that is slightly light is better than a missed one.
      const base = Math.max(step, roundToStep(Math.floor(weightFor(estimate.oneRm) / step + 1e-9) * step, step));
      return fromBase(base, `First time — estimated from your ${estimate.source}`, true);
    }
    const base = ex.isHeavyOrBackoff === 'heavy' ? (unit === 'kg' ? 30 : 65) : unit === 'kg' ? 22.5 : 50;
    return uniform(roundToStep(base, step), ex.minReps, T, 'First time — calibrate today with your warm-ups', true);
  }

  if (last.fromDeload) {
    // A deload session is all there is. Done as an easy week: undo the 10% cut (always at least
    // one step, as the cut was). Done harder than a deload: judge the weight by reps and RPE.
    const top = topSetOf(last.sets);
    const wasEasy = top.rpe > 0 && top.rpe <= T - 2;
    const base =
      top.weight <= 0 ? 0
      : wasEasy && last.sameSlot ? Math.max(roundToStep(top.weight / 0.9, step), top.weight + step)
      : roundToStep(weightFor(est1RM(top, T)), step);
    return fromBase(base, `Back from deload — ${base} ${unit}`, false);
  }
  if (!last.sameSlot) {
    // Same exercise, other rep range: convert instead of progressing rep by rep.
    const base = roundToStep(weightFor(best1RM(last.sets, T)), step);
    const when = last.pastCycleNumber !== undefined ? `Cycle ${last.pastCycleNumber} week ${last.weekNumber}` : `week ${last.weekNumber}`;
    return fromBase(base, `From ${when}, adjusted to ${ex.minReps}–${ex.maxReps} reps — ${base} ${unit}`, false);
  }
  if (last.pastCycleNumber !== undefined) {
    const base = topSetOf(last.sets).weight;
    return fromBase(base, `Cycle ${last.pastCycleNumber} final weight — ${base} ${unit}`, false);
  }

  const straight = last.sets.filter((s) => !isTechniqueSet(s));
  const inputs = straight.length > 0 ? straight : last.sets;
  const sets: SetTarget[] = [];
  let reason = '';
  for (let k = 0; k < count; k++) {
    if (hasTechnique && k === count - 1 && k > 0) {
      sets.push({ ...sets[k - 1] });
      continue;
    }
    const input = inputs[Math.min(k, inputs.length - 1)];
    const { kind, ...target } = nextFor(input, ex, classifyExercise(ex), T, step, isDeload);
    if (k === 0) reason = reasonFor(kind, input, target, unit);
    sets.push(target);
  }
  return { targetWeight: Math.max(...sets.map((s) => s.weight)), sets, reason, lastTime, isFirstTime: false };
}
