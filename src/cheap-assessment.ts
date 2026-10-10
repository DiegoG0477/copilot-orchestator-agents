/** Describes task difficulty. It does not estimate a model's failure probability. */
export const DIFFICULTY_DIMENSIONS = [
  'surface', 'interdependence', 'context', 'mutableState',
  'ambiguity', 'subjectiveJudgment', 'irreversibility', 'oracleGap',
] as const;
export type DifficultyDimension = typeof DIFFICULTY_DIMENSIONS[number];
export type DifficultyFeatures = Record<DifficultyDimension, number | null>;

export function assessCheapTaskDifficulty(
  features: DifficultyFeatures,
  weights: Record<DifficultyDimension, number> = Object.fromEntries(DIFFICULTY_DIMENSIONS.map(k => [k, 1])) as Record<DifficultyDimension, number>,
) {
  for (const [name, values] of [['features', features], ['weights', weights]] as const) {
    if (!values || typeof values !== 'object' || Array.isArray(values) ||
      Object.keys(values).length !== DIFFICULTY_DIMENSIONS.length ||
      Object.keys(values).some(k => !DIFFICULTY_DIMENSIONS.includes(k as DifficultyDimension))) {
      throw Error('CHEAP_ASSESSMENT_INVALID: '+name+' must explicitly contain all eight canonical dimensions');
    }
  }
  let lower = 0, upper = 0, denominator = 0;
  const unknown: DifficultyDimension[] = [];
  for (const key of DIFFICULTY_DIMENSIONS) {
    const value = features[key], weight = weights[key];
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > 3))
      throw Error('CHEAP_ASSESSMENT_INVALID: '+key+' must be an integer 0..3 or null (unknown)');
    if (!Number.isFinite(weight) || weight <= 0)
      throw Error('CHEAP_ASSESSMENT_INVALID: weights must be finite and positive');
    denominator += 3 * weight;
    if (value === null) { unknown.push(key); upper += 3 * weight; }
    else { lower += value * weight; upper += value * weight; }
  }
  if (!Number.isFinite(denominator) || !Number.isFinite(lower) || !Number.isFinite(upper))
    throw Error('CHEAP_ASSESSMENT_INVALID: weights overflow');
  return {
    features: {...features}, weights: {...weights}, unknown,
    range: {min: lower / denominator, max: upper / denominator},
    score: unknown.length ? null : lower / denominator,
    calibrated: false, use: 'difficulty-and-uncertainty-only',
    modelSelection: false, automaticEscalation: false,
    exploration: unknown.length ? 'Consider a bounded read-only inspection when it can resolve decision-relevant unknowns; preserve this initial assessment.' : 'No unknown dimensions recorded.',
  };
}
