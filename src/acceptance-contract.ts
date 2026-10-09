/** An ambiguity check, never a rewrite or waiver of submitted requirements. */
export function publicationAcceptanceIssues(criteria:string[], scope?:'product-test') {
  if(scope==='product-test')return [];
  return criteria.flatMap((criterion,index)=>{
    const value=criterion.replace(/[`*_]/g,'').toLowerCase();
    const publication=/workpublish|work_publish/.test(value);
    const finalized=/finalized\s*(?:=|:|is|es|sea)\s*true/.test(value);
    return publication&&finalized ? [{path:`acceptanceCriteria.${index}`,criterion,reason:'publication_assertion_scope_required'}] : [];
  });
}
