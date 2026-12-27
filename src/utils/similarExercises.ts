// Which exercises resemble each other, and roughly how their loads compare. Used only to
// suggest a starting weight the first time an exercise is done; the owner adjusts from there.
//
// `ratio` compares estimated 1RMs within a pattern, in the weight the app logs (dumbbells: one
// dumbbell; machines: the stack; dips/pull-ups: added weight only).
// ASSUMPTION: ratios come from the owner's own cycle-1 logs where both exercises were done (e.g. slight
// incline vs flat DB press, Bulgarian split squat vs lunge); the rest are rule-of-thumb, set light.
// Machines differ between gyms, so an estimate can be off by a few steps.

export interface SimilarityProfile {
  /** Broad movement; estimates never cross patterns. */
  pattern: string;
  /** Closest relatives, tried before the rest of the pattern. */
  group: string;
  /** null = bodyweight exercise: starts at 0 kg added and is never a source. */
  ratio: number | null;
}

/** Same exercise regardless of "(Heavy)/(Back off)", hyphens, spaces and case. */
export function exerciseKey(name: string): string {
  return name.replace(/\s*\((heavy|back ?off)\)\s*$/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

type Row = [name: string, group: string, ratio: number | null];
const TABLE: Record<string, Row[]> = {
  press: [
    ['Flat DB Press', 'flat', 1],
    ['Slight Incline DB Press', 'flat', 0.95],
    ['Machine Chest Press', 'flat', 1.5],
    ['Weighted Dip', 'flat', null],
    ['Incline DB Press', 'incline', 0.9],
    ['Incline Machine Press', 'incline', 1.4],
    ['Incline Smith Machine Press', 'incline', 1.4],
    ['Seated DB Shoulder Press', 'overhead', 0.65],
    ['Standing DB Arnold Press', 'overhead', 0.6],
    ['Machine Shoulder Press', 'overhead', 1.1],
    ['Pec Deck', 'fly', 0.75],
    ['Cable Flye', 'fly', 0.45],
    ['DB Flye', 'fly', 0.45],
  ],
  squat: [
    ['Hack Squat', 'bilateral', 1],
    ['Machine Squat', 'bilateral', 0.95],
    ['Leg Press', 'bilateral', 1.5],
    ['Single-Leg Leg Press', 'bilateral', 0.7],
    ['Goblet Squat', 'lunge', 0.35],
    ['DB Walking Lunge', 'lunge', 0.25],
    ['DB Step Up', 'lunge', 0.15],
    ['DB Bulgarian Split Squat', 'lunge', 0.12],
    ['Smith Machine Lunge', 'lunge', 0.55],
  ],
  hinge: [
    ['Romanian Deadlift', 'hinge', 1],
    ['DB Romanian Deadlift', 'hinge', 0.4],
    ['45° Hyperextension', 'hinge', null],
  ],
  hamCurl: [
    ['Seated Hamstring Curl', 'curl', 1],
    ['Lying Leg Curl', 'curl', 0.85],
    ['Nordic Ham Curl', 'curl', null],
    ['Glute-Ham Raise', 'curl', null],
  ],
  pull: [
    ['2-Grip Lat Pulldown', 'vertical', 1],
    ['Machine Pulldown', 'vertical', 1],
    ['2-Grip Pull-up', 'vertical', null],
    ['Weighted Pullup', 'vertical', null],
    ['T-Bar Row', 'row', 0.75],
    ['Pendlay Row', 'row', 0.75],
    ['Seated Cable Row', 'row', 0.8],
    ['Chest-Supported Machine Row', 'row', 0.73],
    ['Helms DB Row', 'row', 0.4],
    ['Single-Arm DB Row', 'row', 0.5],
    ['Meadows Row', 'row', 0.45],
  ],
  lateral: [
    ['DB Lateral Raise', 'lateral', 1],
    ['Cable Lateral Raise', 'lateral', 0.8],
    ['Machine Lateral Raise', 'lateral', 0.8],
  ],
  triceps: [
    ['Triceps Pressdown', 'triceps', 1],
    ['Overhead Cable Triceps Extension', 'triceps', 0.95],
    ['Cable Triceps Kickback', 'triceps', 1],
    ['DB Triceps Kickback', 'triceps', 0.35],
    ['DB Skull Crusher', 'triceps', 0.58],
    ['DB French Press', 'triceps', 0.7],
  ],
  biceps: [
    ['EZ Bar Curl', 'biceps', 1],
    ['Cable EZ-Curl', 'biceps', 1],
    ['Spider Curl', 'biceps', 0.75],
    ['DB Curl', 'biceps', 0.58],
    ['Hammer Curl', 'biceps', 0.58],
    ['Inverse Zottman Curl', 'biceps', 0.5],
    ['DB Preacher Curl', 'biceps', 0.5],
    ['Bayesian Cable Curl', 'biceps', 1],
  ],
  calves: [
    ['Seated Calf Raise', 'calves', 1],
    ['Standing Calf Raise', 'calves', 1.1],
    ['Leg Press Toe Press', 'calves', 2.3],
  ],
  abs: [
    ['Cable Crunch', 'abs', 1],
    ['Machine Crunch', 'abs', 1],
    ['Plate-weighted Crunch', 'abs', 0.95],
    ['Hanging Leg Raise', 'abs', null],
    ['Roman Chair Crunch', 'abs', null],
    ['Reverse Crunch', 'abs', null],
  ],
};

const PROFILES = new Map<string, SimilarityProfile>(
  Object.entries(TABLE).flatMap(([pattern, rows]) =>
    rows.map(([name, group, ratio]): [string, SimilarityProfile] => [exerciseKey(name), { pattern, group, ratio }])
  )
);

export const profileFor = (name: string): SimilarityProfile | undefined => PROFILES.get(exerciseKey(name));
