// Frozen prediction rubric for the cheap-tier decision rule (src/cheap-routing.ts decisionRule).
// Calibration artifact only: nothing in src/ routes through this module.
// Labels are assigned from the task specification text before any run and frozen in the prereg.

export const RUBRIC_FEATURES = Object.freeze([
  'ambiguous',              // intent, scope or authority is ambiguous or unknown
  'coupledInvariants',      // shared state, transactions, persisted data or cross-component contracts must be preserved
  'sharedMutableState',     // mutable state shared across modules or runs
  'expectedExtraPasses',    // a fix/verify loop is expected beyond one pass (many edge cases, unfixed oracle)
  'integrationNeeded',      // correct behaviour depends on another module's contract
  'unfixedOracle',          // the acceptance oracle is not fully specified by the spec
  'wellSpecified',          // every observable behaviour is stated
  'localized',              // change confined to one owned file
  'independentlyCheckable', // an oracle exists that does not depend on the implementation
]);

// Rules in decision order; the first rule whose condition holds fires.
// Tier names match the policy: configured, bounded, coupled.
export const RUBRIC_RULES = Object.freeze([
  {n:1, tier:'configured', when:f=>f.ambiguous===true},
  {n:2, tier:'coupled', when:f=>f.coupledInvariants===true},
  {n:3, tier:'coupled', when:f=>f.integrationNeeded===true||f.unfixedOracle===true||f.expectedExtraPasses===true},
  {n:4, tier:'bounded', when:f=>f.wellSpecified===true&&f.localized===true&&f.independentlyCheckable===true&&f.sharedMutableState!==true},
  {n:5, tier:'configured', when:()=>true},
]);

export function validateLabels(features){
  const missing=RUBRIC_FEATURES.filter(k=>typeof features[k]!=='boolean');
  if(missing.length)throw Error('RUBRIC_LABEL_MISSING: '+missing.join(','));
  return true;
}

// Returns {tier, rule} for a complete boolean feature vector. Never reads outcomes.
export function predict(features){
  validateLabels(features);
  const rule=RUBRIC_RULES.find(r=>r.when(features));
  return {tier:rule.tier,rule:rule.n};
}
