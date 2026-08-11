import type { ApiRiskLevel, Criticality, RiskLevel } from '@/types';

const CRITICALITY_LABELS: Record<Criticality, string> = {
  Critica: 'Crítica',
  Alta: 'Alta',
  Media: 'Média',
  Baixa: 'Baixa',
};

export function formatCriticality(value?: Criticality | null): string {
  return CRITICALITY_LABELS[value ?? 'Media'];
}

const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  Alto: 'Alto',
  Medio: 'Médio',
  Baixo: 'Baixo',
};

const API_RISK_LEVEL_LABELS: Record<ApiRiskLevel, string> = {
  high: 'Alto',
  medium: 'Médio',
  low: 'Baixo',
};

export function formatRiskLevel(value: RiskLevel | ApiRiskLevel): string {
  return value in RISK_LEVEL_LABELS
    ? RISK_LEVEL_LABELS[value as RiskLevel]
    : API_RISK_LEVEL_LABELS[value as ApiRiskLevel];
}
