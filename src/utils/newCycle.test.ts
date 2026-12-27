import assert from 'node:assert/strict';
import { test } from './testkit';
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};
const { getDefaultProfile, startNewCycle, updateStreakAndBadges } = await import('./storage');

const full = () => {
  const p = getDefaultProfile();
  for (let w = 1; w <= 12; w++) for (const dayType of ['Full Body A', 'Full Body B'] as const)
    p.completedWorkouts.push({ id: `${w}${dayType}`, weekNumber: w, dayType, dateCompleted: '2026-12-27T10:00:00Z', durationMinutes: 45,
      exercises: [{ exerciseId: 'x', exerciseName: 'x', sets: Array.from({ length: 5 }, (_, i) => ({ id: `${i}`, setNumber: i, isWarmup: false, weight: 1, reps: 1, rpe: 10, rir: 0, completed: true })) }] });
  // Twice: XP for a newly earned badge is counted on the next evaluation.
  return updateStreakAndBadges(updateStreakAndBadges(p).profile).profile;
};
await test('a new cycle archives the workouts and starts at week 1 with streak, XP and badges kept', () => {
  const before = full();
  const after = startNewCycle(before);
  assert.deepEqual([after.currentCycle, after.currentWeek, after.completedWorkouts.length, after.pastCycles!.length], [2, 1, 0, 1]);
  assert.equal(after.pastCycles![0].completedWorkouts.length, 24);
  assert.equal(before.streakWeeks, 12);
  assert.equal(after.streakWeeks, 12);
  assert.equal(after.totalXp, before.totalXp);
  for (const b of Object.values(after.badges)) if (b.unlockedAt) assert.equal(b.progress, 100, `${b.title} shows ${b.progress}%`);
});
await test('a skipped week in the last cycle still breaks the streak', () => {
  const p = full();
  p.completedWorkouts = p.completedWorkouts.filter((w) => w.weekNumber !== 10);
  p.skippedWeeks = [10];
  assert.equal(startNewCycle(p).streakWeeks, 2);
});
