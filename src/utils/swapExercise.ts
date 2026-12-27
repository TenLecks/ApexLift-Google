import type { ExerciseDefinition, LoggedExercise, WeightUnit } from '../types/workout';
import { backoffWeightFrom, heavyPartnerOf } from './backoff';
import type { ExercisePlan } from './nextTargets';
import { exerciseKey } from './similarExercises';
import { applyTargetWeight, buildExerciseLog } from './workoutSession';

// Swapping an exercise during a workout, and keeping a back-off exercise tied to its heavy one.

export interface SessionState {
  logs: Record<string, LoggedExercise>;
  targetWeights: Record<string, number>;
}

export interface SwapContext {
  exercises: ExerciseDefinition[];
  unit: WeightUnit;
  planFor(exerciseId: string, chosenSubstitution?: string): ExercisePlan;
  /** Exercises with a custom Weekly target: the heavy set never overrides those. */
  customTargets?: Set<string>;
}

const nameOf = (log: LoggedExercise, ex: ExerciseDefinition) => log.exerciseName || ex.name;
const doneWorking = (log: LoggedExercise) => log.sets.filter((s) => !s.isWarmup && s.completed);

const backoffFor = (heavyId: string, exercises: ExerciseDefinition[]) =>
  exercises.find((e) => heavyPartnerOf(e, exercises)?.id === heavyId);

/** The back-off weight follows the heavy set only while both are the same exercise. */
export function isLinkedBackoff(state: SessionState, backoffId: string, ctx: Pick<SwapContext, 'exercises' | 'customTargets'>): boolean {
  const ex = ctx.exercises.find((e) => e.id === backoffId);
  const heavy = ex && heavyPartnerOf(ex, ctx.exercises);
  if (!ex || !heavy || !state.logs[backoffId] || !state.logs[heavy.id]) return false;
  if (ctx.customTargets?.has(backoffId) && !state.logs[backoffId].chosenSubstitution) return false;
  return exerciseKey(nameOf(state.logs[backoffId], ex)) === exerciseKey(nameOf(state.logs[heavy.id], heavy));
}

/** Set the back-off exercise to heavy − 10%, unless its set was already logged. */
export function followHeavy(state: SessionState, heavyId: string, heavyWeight: number, ctx: SwapContext): SessionState {
  const backoff = backoffFor(heavyId, ctx.exercises);
  if (!backoff || !isLinkedBackoff(state, backoff.id, ctx) || doneWorking(state.logs[backoff.id]).length > 0) return state;
  const log = state.logs[backoff.id];
  const w = backoffWeightFrom(heavyWeight, nameOf(log, backoff), ctx.unit);
  return {
    logs: { ...state.logs, [backoff.id]: applyTargetWeight(log, backoff, w, ctx.unit) },
    targetWeights: { ...state.targetWeights, [backoff.id]: w },
  };
}

function swapOne(state: SessionState, ex: ExerciseDefinition, sub: string | undefined, ctx: SwapContext): SessionState {
  const log = state.logs[ex.id];
  const names = { exerciseName: sub ?? ex.name, chosenSubstitution: sub };
  // A working set is already logged: only the name changes, the numbers stay.
  if (doneWorking(log).length > 0) return { ...state, logs: { ...state.logs, [ex.id]: { ...log, ...names } } };
  // Otherwise re-plan for this variation, keeping warm-ups that were already done.
  const plan = ctx.planFor(ex.id, sub);
  const done = new Map(log.sets.filter((s) => s.completed).map((s) => [s.id, s]));
  const rebuilt = buildExerciseLog({ ...ex, name: names.exerciseName }, plan, ctx.unit, log.notes);
  return {
    logs: { ...state.logs, [ex.id]: { ...rebuilt, ...names, sets: rebuilt.sets.map((s) => done.get(s.id) ?? s) } },
    targetWeights: { ...state.targetWeights, [ex.id]: plan.targetWeight },
  };
}

export function swapExercise(state: SessionState, exerciseId: string, name: string, ctx: SwapContext): SessionState {
  const ex = ctx.exercises.find((e) => e.id === exerciseId)!;
  const sub = name === ex.name ? undefined : name;
  let next = swapOne(state, ex, sub, ctx);

  const backoff = backoffFor(exerciseId, ctx.exercises);
  if (backoff && next.logs[backoff.id]) {
    if (doneWorking(next.logs[backoff.id]).length === 0) next = swapOne(next, backoff, sub, ctx);
    const lifted = doneWorking(next.logs[exerciseId])[0]?.weight;
    return followHeavy(next, exerciseId, lifted ?? next.targetWeights[exerciseId], ctx);
  }
  // The back-off itself was swapped back to match the heavy exercise: tie it to the heavy set again.
  const heavy = heavyPartnerOf(ex, ctx.exercises);
  if (heavy && next.logs[heavy.id]) {
    const lifted = doneWorking(next.logs[heavy.id])[0]?.weight;
    return followHeavy(next, heavy.id, lifted ?? next.targetWeights[heavy.id], ctx);
  }
  return next;
}
