import { fireEvent, render, screen } from '@testing-library/react';
import type { PAVersion } from '@/types';
import { HistoryFilters } from '@/app/manager/pa-results/history/HistoryFilters';
import {
  VersionChainTable,
  formatPAValue,
  sanitizeCreatedByName,
  versionTypeLabel,
} from '@/app/manager/pa-results/history/VersionChainTable';
import { VersionReadOnlyDetail } from '@/app/manager/pa-results/history/VersionReadOnlyDetail';

const version: PAVersion = {
  entryId: 'entry-1',
  versionId: 'version-2',
  previousVersionId: 'version-1',
  versionType: 'correction',
  status: 'active',
  sectorId: 'sector-1',
  insurancePlanId: 'plan-1',
  competenceMonth: '2026-06-01',
  paVisits: 0,
  paOriginatedAdmissions: null,
  wardOriginatedRequests: 3,
  wardDenials: 0,
  icuOriginatedRequests: 2,
  icuAsWardCases: null,
  reason: 'Ajuste operacional',
  createdBy: 'manager-1',
  createdByName: 'Gestor <manager@example.test>',
  createdAt: '2026-06-03T12:00:00Z',
  changedFields: [
    { field: 'pa_visits', previousValue: 1, newValue: 0 },
    { field: 'ward_denials', previousValue: 0, newValue: 0 },
  ],
};

describe('histórico de versões do PA', () => {
  it('sanitiza autoria sem expor email, HTML ou metadados técnicos', () => {
    expect(sanitizeCreatedByName('manager-1', 'manager-1')).toBe('Gestor responsável');
    expect(sanitizeCreatedByName('manager@example.test', 'manager-1')).toBe('Gestor responsável');
    expect(sanitizeCreatedByName('<Gestor>', 'manager-1')).toBe('Gestor');
    expect(sanitizeCreatedByName('Gestor Operacional', 'manager-1')).toBe('Gestor Operacional');
  });

  it('formata null, zero e tipos de versão sem colapsar valores', () => {
    expect(formatPAValue(null)).toBe('null');
    expect(formatPAValue(0)).toBe('0');
    expect(formatPAValue(undefined)).toBe('Ausente');
    expect(versionTypeLabel('initial')).toBe('Inicial');
    expect(versionTypeLabel('correction')).toBe('Correção');
    expect(versionTypeLabel('void')).toBe('Anulação');
    expect(versionTypeLabel('reopen')).toBe('Reabertura');
  });

  it('renderiza cadeia, autoria sanitizada, valores nulos e seleção de detalhe', () => {
    const onSelect = jest.fn();
    render(<VersionChainTable versions={[version]} selectedVersionId="version-2" onSelect={onSelect} />);

    expect(screen.getByTestId('version-chain-table')).toBeInTheDocument();
    expect(screen.getByText('Gestor responsável')).toBeInTheDocument();
    expect(screen.getAllByText('0')).not.toHaveLength(0);
    expect(screen.getAllByText('null')).not.toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Ver detalhes da versão version-2' }));
    expect(onSelect).toHaveBeenCalledWith('version-2');
  });

  it('exibe a cadeia de campos alterados e mantém a autoria sanitizada no detalhe', () => {
    render(<VersionReadOnlyDetail version={version} />);

    expect(screen.getByLabelText('Detalhes da versão version-2')).toBeInTheDocument();
    expect(screen.getByText('Campos alterados')).toBeInTheDocument();
    expect(screen.getByText('Gestor responsável')).toBeInTheDocument();
    expect(screen.getAllByText('pa_visits')).not.toHaveLength(0);
    expect(screen.getByText('Ajuste operacional')).toBeInTheDocument();
  });

  it('mantém filtros obrigatórios e emite competência no formato do backend', () => {
    const onChange = jest.fn();
    render(<HistoryFilters sectorName="UTI" insurancePlanName="SUS" competence="" versionType="" status="" onChange={onChange} onClear={jest.fn()} />);

    fireEvent.change(screen.getByLabelText('Competência'), { target: { value: '2026-06' } });
    fireEvent.change(screen.getByLabelText('Tipo de versão'), { target: { value: 'correction' } });

    expect(onChange).toHaveBeenNthCalledWith(1, 'competence_month', '2026-06-01');
    expect(onChange).toHaveBeenNthCalledWith(2, 'version_type', 'correction');
    expect(screen.getByText('UTI')).toBeInTheDocument();
    expect(screen.getByText('SUS')).toBeInTheDocument();
  });
});
