import assert from 'node:assert/strict';
import { test } from './testkit';
import { PROGRAM_WEEKS } from '../data/programData';
import { followHeavy, swapExercise, type SessionState } from './swapExercise';
import { buildExerciseLog, updateSet } from './workoutSession';
import type { ExercisePlan } from './nextTargets';

const exercises = PROGRAM_WEEKS[0].workouts.dayA.exercises;
const [heavy, backoff] = exercises;
const planFor = (id: string, sub?: string): ExercisePlan => {
  const weight = sub ? 70 : 30;
  return { targetWeight: weight, sets: [{ weight, reps: id === heavy.id ? 4 : 8, rpe: 9 }], reason: '', isFirstTime: false };
};
const ctx = { exercises, unit: 'kg' as const, planFor };
const fresh = (): SessionState => ({
  logs: Object.fromEntries([heavy, backoff].map((e) => [e.id, buildExerciseLog(e, planFor(e.id), 'kg')])),
  targetWeights: { [heavy.id]: 30, [backoff.id]: 26 },
});
const work = (s: SessionState, id: string) => s.logs[id].sets.find((x) => !x.isWarmup)!;

await test('swapping the heavy exercise swaps its back-off too, at −10% of the new weight', () => {
  const s = swapExercise(fresh(), heavy.id, 'Machine Chest Press', ctx);
  assert.equal(s.logs[backoff.id].exerciseName, 'Machine Chest Press');
  assert.equal(s.logs[backoff.id].chosenSubstitution, 'Machine Chest Press');
  assert.equal(work(s, heavy.id).weight, 70);
  assert.equal(work(s, backoff.id).weight, 62.5); // 63 → 62.5 on the machine's step
  assert.equal(s.targetWeights[backoff.id], 62.5);
});
await test('swapping back to the original restores both', () => {
  const s = swapExercise(swapExercise(fresh(), heavy.id, 'Machine Chest Press', ctx), heavy.id, heavy.name, ctx);
  assert.equal(s.logs[backoff.id].exerciseName, backoff.name);
  assert.equal(s.logs[backoff.id].chosenSubstitution, undefined);
  assert.equal(work(s, backoff.id).weight, 26);
});
await test('a back-off set that is already logged is not touched', () => {
  const s0 = fresh();
  s0.logs[backoff.id] = updateSet(s0.logs[backoff.id], `${backoff.id}-s1`, { completed: true });
  assert.equal(swapExercise(s0, heavy.id, 'Machine Chest Press', ctx).logs[backoff.id], s0.logs[backoff.id]);
});
await test('swapping only the back-off leaves the heavy set alone and unlinks its weight', () => {
  const s = swapExercise(fresh(), backoff.id, 'Machine Chest Press', ctx);
  assert.equal(s.logs[heavy.id].exerciseName, heavy.name);
  assert.equal(work(s, backoff.id).weight, 70); // its own plan
  assert.equal(work(followHeavy(s, heavy.id, 34, ctx), backoff.id).weight, 70);
});
await test('after warm-ups only: warm-ups stay logged, the working set is re-planned', () => {
  const s0 = fresh();
  s0.logs[heavy.id] = updateSet(s0.logs[heavy.id], `${heavy.id}-w1`, { weight: 12, completed: true });
  const s = swapExercise(s0, heavy.id, 'Machine Chest Press', ctx);
  assert.deepEqual([s.logs[heavy.id].sets[0].weight, s.logs[heavy.id].sets[0].completed], [12, true]);
  assert.equal(work(s, heavy.id).weight, 70);
});
await test('a custom weekly target on the back-off is not overwritten by the heavy set', () => {
  const s = followHeavy(fresh(), heavy.id, 40, { ...ctx, customTargets: new Set([backoff.id]) });
  assert.equal(work(s, backoff.id).weight, 30);
});
