import type { PACounters } from '@/types';

export const PA_COUNTER_KEYS: Array<keyof PACounters> = [
  'paVisits',
  'paOriginatedAdmissions',
  'wardOriginatedRequests',
  'wardDenials',
  'icuOriginatedRequests',
  'icuAsWardCases',
];

export type PACounterDraft = Record<keyof PACounters, string>;

// The backend stores the counters as PostgreSQL INTEGER, so anything above this
// is rejected with a 422 instead of reaching the entry.
const PA_COUNTER_MAX = 2_147_483_647;

export function blankPACounterDraft(): PACounterDraft {
  return {
    paVisits: '',
    paOriginatedAdmissions: '',
    wardOriginatedRequests: '',
    wardDenials: '',
    icuOriginatedRequests: '',
    icuAsWardCases: '',
  };
}

export function counterDraftFromValues(values: PACounters): PACounterDraft {
  return PA_COUNTER_KEYS.reduce((draft, key) => {
    draft[key] = String(values[key]);
    return draft;
  }, blankPACounterDraft());
}

export function parsePACounters(draft: PACounterDraft): { counters: PACounters | null; errors: string[] } {
  const errors: string[] = [];
  const counters = {} as PACounters;

  PA_COUNTER_KEYS.forEach((key) => {
    const value = draft[key].trim();
    if (!value || !/^\d+$/.test(value)) {
      errors.push('Informe os seis contadores como inteiros maiores ou iguais a zero.');
      return;
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed > PA_COUNTER_MAX) {
      errors.push('Os contadores devem estar dentro do limite numérico permitido.');
      return;
    }
    counters[key] = parsed;
  });

  if (errors.length > 0) return { counters: null, errors: [...new Set(errors)] };
  return { counters, errors: validatePACounterRelationships(counters) };
}

export function validatePACounterRelationships(counters: PACounters): string[] {
  const errors: string[] = [];
  if (counters.paOriginatedAdmissions > counters.paVisits) {
    errors.push('Internações originadas no PA não podem superar os atendimentos PA.');
  }
  if (counters.wardDenials > counters.wardOriginatedRequests) {
    errors.push('Glosas de enfermaria não podem superar as solicitações de enfermaria.');
  }
  if (counters.icuAsWardCases > counters.icuOriginatedRequests) {
    errors.push('UTI como enfermaria não pode superar as solicitações de UTI.');
  }
  return errors;
}
