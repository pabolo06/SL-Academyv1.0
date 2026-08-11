import { blankPACounterDraft, parsePACounters, validatePACounterRelationships } from '@/lib/pa-results-validation';

describe('PA counter validation', () => {
  it('keeps explicit zero values and rejects missing counters', () => {
    const draft = blankPACounterDraft();
    draft.paVisits = '0';
    draft.paOriginatedAdmissions = '0';
    draft.wardOriginatedRequests = '0';
    draft.wardDenials = '0';
    draft.icuOriginatedRequests = '0';
    draft.icuAsWardCases = '0';

    expect(parsePACounters(draft)).toEqual({
      counters: {
        paVisits: 0,
        paOriginatedAdmissions: 0,
        wardOriginatedRequests: 0,
        wardDenials: 0,
        icuOriginatedRequests: 0,
        icuAsWardCases: 0,
      },
      errors: [],
    });

    draft.wardDenials = '';
    expect(parsePACounters(draft).counters).toBeNull();
  });

  it('validates all three domain relationships before submission', () => {
    expect(validatePACounterRelationships({
      paVisits: 1,
      paOriginatedAdmissions: 2,
      wardOriginatedRequests: 1,
      wardDenials: 2,
      icuOriginatedRequests: 1,
      icuAsWardCases: 2,
    })).toHaveLength(3);
  });
});
