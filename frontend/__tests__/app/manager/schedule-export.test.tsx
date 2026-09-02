import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ScheduleExportPage from '@/app/manager/schedule/export/page';
import { scheduleApi } from '@/lib/api';
import { ApiError } from '@/lib/api/client';

jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children, requiredRole }: { children: React.ReactNode; requiredRole?: string }) => (
    <div data-testid="dashboard-layout" data-required-role={requiredRole}>{children}</div>
  ),
}));

jest.mock('@/lib/api', () => ({
  scheduleApi: { exportBilling: jest.fn() },
}));

function chooseCompetence(year = new Date().getFullYear(), month = 2): void {
  fireEvent.change(screen.getByLabelText('Mês'), { target: { value: String(month) } });
  fireEvent.change(screen.getByLabelText('Ano'), { target: { value: String(year) } });
}

describe('ScheduleExportPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: jest.fn(() => 'blob:export') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('mantém a rota gerencial protegida e expõe título e retorno', () => {
    render(<ScheduleExportPage />);
    expect(screen.getByTestId('dashboard-layout')).toHaveAttribute('data-required-role', 'manager');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Exportar escala para faturamento');
    expect(screen.getByRole('link', { name: 'Voltar para escala' })).toHaveAttribute('href', '/manager/schedule');
  });

  it('inicia selects vazios, oferece meses válidos e bloqueia exportação sem competência', () => {
    render(<ScheduleExportPage />);
    const month = screen.getByLabelText('Mês') as HTMLSelectElement;
    const year = screen.getByLabelText('Ano') as HTMLSelectElement;
    expect(month).toHaveValue('');
    expect(year).toHaveValue('');
    expect(Array.from(month.options).slice(1).map((option) => option.value)).toEqual(
      Array.from({ length: 12 }, (_, index) => String(index + 1)),
    );
    expect(screen.getByRole('button', { name: 'Gerar arquivo XLSX' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Selecione mês e ano para gerar o arquivo.');
    fireEvent.change(month, { target: { value: '13' } });
    fireEvent.change(year, { target: { value: String(new Date().getFullYear()) } });
    expect(screen.getByRole('button', { name: 'Gerar arquivo XLSX' })).toBeDisabled();
  });

  it('oferece a janela inicial de onze anos e respeita as bordas 1 e 9999', () => {
    render(<ScheduleExportPage />);
    const currentYear = new Date().getFullYear();
    const initialStart = Math.max(1, Math.min(currentYear - 5, 9989));
    expect(Array.from((screen.getByLabelText('Ano') as HTMLSelectElement).options).slice(1).map((option) => Number(option.value)))
      .toEqual(Array.from({ length: 11 }, (_, index) => initialStart + index));

    const previous = screen.getByRole('button', { name: 'Anos anteriores' });
    const next = screen.getByRole('button', { name: 'Próximos anos' });
    for (let index = 0; index < 1000; index += 1) fireEvent.click(previous);
    expect(previous).toBeDisabled();
    expect(screen.getByRole('option', { name: '1' })).toBeInTheDocument();
    for (let index = 0; index < 1000; index += 1) fireEvent.click(next);
    expect(next).toBeDisabled();
    expect(screen.getByRole('option', { name: '9999' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '10000' })).not.toBeInTheDocument();
  });

  it('solicita somente ano e mês, baixa arquivo válido e confirma sucesso', async () => {
    (scheduleApi.exportBilling as jest.Mock).mockResolvedValue({
      kind: 'file', blob: new Blob(['xlsx']), filename: 'escala.xlsx',
    });
    render(<ScheduleExportPage />);
    chooseCompetence();
    fireEvent.click(screen.getByRole('button', { name: 'Gerar arquivo XLSX' }));

    expect(screen.getByRole('status')).toHaveTextContent('Gerando arquivo XLSX...');
    await waitFor(() => expect(scheduleApi.exportBilling).toHaveBeenCalledWith({
      year: new Date().getFullYear(), month: 2,
    }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Arquivo XLSX gerado e download iniciado.'));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
  });

  it('não baixa arquivo quando não há dados', async () => {
    (scheduleApi.exportBilling as jest.Mock).mockResolvedValue({ kind: 'no_data' });
    render(<ScheduleExportPage />);
    chooseCompetence();
    fireEvent.click(screen.getByRole('button', { name: 'Gerar arquivo XLSX' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Não há plantões publicados para a competência selecionada.'));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError(422, 'A competência excede o limite de exportação.', undefined, 'EXPORT_ROW_LIMIT_EXCEEDED'), 'A competência excede o limite de exportação.'],
    [new ApiError(429, 'ignored'), 'Limite de exportações atingido. Tente novamente mais tarde.'],
    [new ApiError(503, 'ignored'), 'Serviço temporariamente indisponível. Tente novamente mais tarde.'],
    [new ApiError(408, 'timeout'), 'Não foi possível gerar o arquivo. Tente novamente.'],
    [new Error('failure'), 'Não foi possível gerar o arquivo. Tente novamente.'],
  ])('mostra feedback de erro sem download', async (error, message) => {
    (scheduleApi.exportBilling as jest.Mock).mockRejectedValue(error);
    render(<ScheduleExportPage />);
    chooseCompetence();
    fireEvent.click(screen.getByRole('button', { name: 'Gerar arquivo XLSX' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
