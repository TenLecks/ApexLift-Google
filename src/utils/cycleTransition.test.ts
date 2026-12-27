import assert from 'node:assert/strict';
import { test } from './testkit';
import { PROGRAM_WEEKS } from '../data/programData';
import { planExercise } from './nextTargets';
import { isDeloadWeek } from './progression';
import { profileFor } from './similarExercises';
import type { CompletedWorkoutSession, ExerciseDefinition, PastCycle, WeeklyExerciseTarget } from '../types/workout';

// Weights across deloads, blocks and cycles, using the real 12-week program.
type S = [weight: number, reps: number, rpe: number];
const defsOf = (week: number) => {
  const w = PROGRAM_WEEKS[week - 1].workouts;
  return [...w.dayA.exercises, ...w.dayB.exercises];
};
const def = (week: number, id: string): ExerciseDefinition => defsOf(week).find((e) => e.id === id)!;
const log = (week: number, id: string, sets: S[], sub?: string): CompletedWorkoutSession => ({
  id: `${week}-${id}`, weekNumber: week, dayType: 'Full Body A', dateCompleted: '2026-11-01T10:00:00Z', durationMinutes: 45,
  exercises: [{
    exerciseId: id, exerciseName: sub ?? def(week, id).name, chosenSubstitution: sub,
    sets: sets.map(([weight, reps, rpe], i) => ({ id: `s${i}`, setNumber: i + 1, isWarmup: false, weight, reps, rpe, rir: 10 - rpe, completed: true })),
  }],
});
const cycle1 = (...completedWorkouts: CompletedWorkoutSession[]): PastCycle[] => [
  { cycleNumber: 1, startDate: '', endDate: '', completedWorkouts, bonusSessions: [] },
];
const plan = (week: number, id: string, workouts: CompletedWorkoutSession[], o: { past?: PastCycle[]; sub?: string; manual?: WeeklyExerciseTarget } = {}) =>
  planExercise({
    exercise: def(week, id), weekNumber: week, isDeload: isDeloadWeek(week), unit: 'kg', workouts,
    pastCycles: o.past, chosenSubstitution: o.sub, manualTarget: o.manual, isDeloadWeek,
  });

// --- after a deload ---
await test('cycle 2 week 6 comes from last cycle’s normal weeks, not the week-5 deload', () => {
  const p = plan(6, 'b2-b1', [log(5, 'b2-b1', [[36, 8, 8]])], { past: cycle1(log(8, 'b2-b1', [[42.5, 9, 9]])) });
  assert.equal(p.targetWeight, 42.5);
});
await test('light weights climb back after a deload instead of getting stuck', () => {
  assert.equal(plan(6, 'b2-a6', [log(5, 'b2-a6', [[5, 12, 8]])]).targetWeight, 7.5);
});
await test('a deload week trained at full effort is already the working weight', () => {
  assert.equal(plan(6, 'b2-b1', [log(5, 'b2-b1', [[40, 8, 10]])]).targetWeight, 40);
});
await test('cycle 2 week 1 ignores the week-12 deload', () => {
  const past = cycle1(log(11, 'b3-a3', [[90, 12, 9]]), log(12, 'b3-a3', [[80, 10, 7]]));
  const p = plan(1, 'b1-a3', [], { past });
  assert.ok(p.targetWeight >= 90, `got ${p.targetWeight}`);
});

// --- same exercise in another slot ---
await test('an exercise used earlier as a substitution keeps its history as an original', () => {
  const p = plan(5, 'b2-a6', [log(4, 'b1-a7', [[10, 14, 10]], 'Cable Lateral Raise')]);
  assert.equal(p.targetWeight, 7.5); // deload of 10
  assert.equal(p.isFirstTime, false);
  assert.match(p.reason, /Deload/);
});
await test('same exercise with a different rep range is converted, not restarted', () => {
  const p = plan(9, 'b3-a3', [log(4, 'b1-a3', [[80, 10, 9]])]); // 8–10 → 10–12
  assert.ok(p.targetWeight >= 75 && p.targetWeight <= 80, `got ${p.targetWeight}`);
  assert.equal(p.sets[0].reps, 10);
});
await test('spelling variants are the same exercise', () => {
  const p = plan(9, 'b3-a5', [log(8, 'b2-a4', [[20, 10, 9]])], { sub: 'DB Step-Up' });
  assert.equal(p.isFirstTime, false);
});

// --- first time: estimated from similar exercises ---
await test('first Slight Incline DB Press is estimated from Flat DB Press', () => {
  const light = plan(9, 'b3-a1', [log(4, 'b1-a1', [[20, 6, 9]])]);
  const heavy = plan(9, 'b3-a1', [log(4, 'b1-a1', [[40, 6, 9]])]);
  assert.ok(light.targetWeight >= 16 && light.targetWeight <= 20, `got ${light.targetWeight}`);
  assert.ok(heavy.targetWeight >= 36 && heavy.targetWeight <= 40, `got ${heavy.targetWeight}`);
  assert.equal(light.isFirstTime, true);
  assert.match(light.reason, /Flat DB Press/);
});
await test('first-time substitution is estimated from the original it replaces', () => {
  const p = plan(2, 'b1-b1', [log(1, 'b1-b1', [[100, 5, 9]])], { sub: 'Machine Squat' });
  assert.ok(p.targetWeight >= 90 && p.targetWeight <= 100, `got ${p.targetWeight}`);
});
await test('a first-time estimate in a deload week is also reduced', () => {
  const hist = [log(4, 'b1-b3', [[30, 10, 9]])];
  assert.ok(plan(5, 'b2-b1', hist).targetWeight < plan(6, 'b2-b1', hist).targetWeight);
});
await test('unrelated exercises are never used as a source', () => {
  assert.match(plan(1, 'b1-a3', [log(1, 'b1-b6', [[30, 12, 10]])]).reason, /calibrate/);
});
await test('block 1 at the program level: every loaded exercise of blocks 2 and 3 gets an estimate, on its weight step', () => {
  const block1 = defsOf(4).map((e) => log(4, e.id, [[40, e.minReps, 9]]));
  for (const week of [5, 9]) {
    for (const ex of defsOf(week)) {
      const p = plan(week, ex.id, block1);
      assert.doesNotMatch(p.reason, /calibrate/, `${ex.name}: no source found`);
      assert.ok(p.targetWeight >= 0 && Number.isFinite(p.targetWeight));
    }
  }
});
await test('every exercise and substitution in the program has a similarity profile', () => {
  for (const w of PROGRAM_WEEKS) for (const e of defsOf(w.weekNumber)) {
    for (const n of [e.name, e.substitution1, e.substitution2]) assert.ok(profileFor(n), `${n} missing`);
  }
});

// --- bodyweight ---
await test('bodyweight exercises start at 0 kg and 0 kg counts as history', () => {
  assert.equal(plan(6, 'b2-b7', []).targetWeight, 0);
  const p = plan(7, 'b2-b7', [log(6, 'b2-b7', [[0, 13, 10]])]);
  assert.deepEqual([p.isFirstTime, p.targetWeight, p.sets[0].reps], [false, 0, 14]);
  assert.equal(plan(7, 'b2-b7', [log(6, 'b2-b7', [[0, 15, 10]])]).targetWeight, 2.5);
});
await test('a deload or a missed range never adds weight to a bodyweight exercise', () => {
  assert.equal(plan(12, 'b3-b4', [log(11, 'b3-b4', [[0, 9, 10]])]).targetWeight, 0);
  assert.equal(plan(11, 'b3-b4', [log(10, 'b3-b4', [[0, 5, 10]])]).targetWeight, 0);
});

// --- manual targets and steps ---
await test('a manual target is for the original exercise, not for a substitution', () => {
  const manual = { exerciseId: 'b1-b1', weekNumber: 2, targetWeight: 150, targetRepsMin: 4, targetRepsMax: 6, targetRpe: 9, isCustomOverride: true };
  const h = [log(1, 'b1-b1', [[100, 5, 9]])];
  assert.equal(plan(2, 'b1-b1', h, { manual }).targetWeight, 150);
  assert.ok(plan(2, 'b1-b1', h, { manual, sub: 'Machine Squat' }).targetWeight <= 100);
});
await test('targets that were only auto-filled do not freeze progression', () => {
  const manual = { exerciseId: 'b1-b1', weekNumber: 2, targetWeight: 30, targetRepsMin: 4, targetRepsMax: 6, targetRpe: 9, isCustomOverride: false };
  assert.equal(plan(2, 'b1-b1', [log(1, 'b1-b1', [[100, 5, 9]])], { manual }).targetWeight, 100);
});
await test('a machine substituted for a dumbbell press uses the machine’s 2.5 kg step', () => {
  const p = plan(2, 'b1-a1', [log(1, 'b1-a1', [[70, 6, 9]], 'Machine Chest Press')], { sub: 'Machine Chest Press' });
  assert.equal(p.targetWeight, 72.5);
});
