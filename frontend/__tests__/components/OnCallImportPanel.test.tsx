import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OnCallImportPanel } from '@/components/manager/OnCallImportPanel';
import { ApiError, onCallApi } from '@/lib/api';
import type { ImportPreview, ImportValidLine } from '@/types/on_call';

jest.mock('@/lib/api', () => {
  const client = jest.requireActual('@/lib/api/client');
  const onCall = jest.requireActual('@/lib/api/on_call');
  return {
    ApiError: client.ApiError,
    isImportTimeoutError: onCall.isImportTimeoutError,
    onCallApi: {
      downloadImportTemplate: jest.fn(),
      requestImportPreview: jest.fn(),
      confirmImport: jest.fn(),
      retryImportPreview: jest.fn(),
    },
  };
});

const api = onCallApi as jest.Mocked<typeof onCallApi>;

function validLine(index: number): ImportValidLine {
  const day = String((index % 28) + 1).padStart(2, '0');
  return {
    sourceLine: index + 2,
    specialty: 'Cardiologia',
    contact: `Contato ${index + 1}`,
    phone: null,
    dateShort: `${day}/10/2026`,
    dateLong: `quinta-feira, ${Number(day)} de outubro de 2026`,
    shift: null,
    startsAt: `2026-10-${day}T16:00:00-03:00`,
    endsAt: `2026-10-${day}T22:00:00-03:00`,
    notes: null,
  };
}

function buildPreview(overrides: Partial<ImportPreview> = {}, lines = 1): ImportPreview {
  const validLines = Array.from({ length: lines }, (_, index) => validLine(index));
  return {
    status: 'preview_ready',
    fileType: 'csv',
    interpretation: { sheetName: null, encoding: 'utf-8', delimiter: ';' },
    totalRows: validLines.length,
    validRows: validLines.length,
    errorRows: 0,
    validLines,
    lineErrors: [],
    errorGroups: [],
    missingSpecialties: [],
    missingContacts: [],
    previewReceipt: 'receipt-1',
    ...overrides,
  };
}

const errorPreview = buildPreview({
  totalRows: 2,
  validRows: 1,
  errorRows: 1,
  lineErrors: [{
    sourceLine: 3,
    field: 'contato',
    code: 'CONTACT_NOT_FOUND',
    message: 'Contato não encontrado',
    receivedValue: 'Dr. Ninguém',
  }],
  errorGroups: [{
    code: 'CONTACT_NOT_FOUND',
    message: 'Contato não encontrado',
    sourceLines: [3],
    receivedValues: ['Dr. Ninguém'],
  }],
  missingSpecialties: ['Neurologia'],
  missingContacts: [{ specialty: 'Cardiologia', contact: 'Dr. Ninguém' }],
});

const csvFile = () => new File(['especialidade;contato'], 'escala.csv', { type: 'text/csv' });

async function selectFileAndPreview(user: ReturnType<typeof userEvent.setup>, file = csvFile()) {
  await user.upload(screen.getByLabelText('Arquivo da escala de sobreaviso'), file);
  await user.click(screen.getByRole('button', { name: 'Conferir arquivo' }));
  return file;
}

function renderPanel() {
  const onImportSuccess = jest.fn();
  render(<OnCallImportPanel onImportSuccess={onImportSuccess} />);
  return onImportSuccess;
}

describe('OnCallImportPanel', () => {
  beforeEach(() => jest.clearAllMocks());

  it('explains accepted formats and requires a file before checking', () => {
    renderPanel();
    expect(screen.getByText(/\.csv e \.xlsx de até 10 MB/)).toBeInTheDocument();
    expect(screen.getByText(/conferido antes de qualquer gravação/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conferir arquivo' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Confirmar importação' })).not.toBeInTheDocument();
  });

  it('shows the CSV interpretation, totals, period summary and enables confirmation without errors', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(buildPreview({}, 2));
    renderPanel();
    const file = await selectFileAndPreview(user);

    expect(api.requestImportPreview).toHaveBeenCalledWith(file, undefined);
    expect(await screen.findByText('Codificação: utf-8 · Separador: ponto e vírgula')).toBeInTheDocument();
    const totals = screen.getByTestId('import-totals');
    expect(within(totals).getByText('Linhas').nextSibling).toHaveTextContent('2');
    expect(within(totals).getByText('Com erro').nextSibling).toHaveTextContent('0');
    expect(screen.getByText('Período: 01/10/2026 (quinta-feira) a 02/10/2026 (quinta-feira)')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Linhas válidas' });
    expect(within(table).getByText('01/10/2026 - quinta-feira, 1 de outubro de 2026')).toBeInTheDocument();
    expect(within(table).getAllByText('16:00 – 22:00')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Confirmar importação' })).toBeEnabled();
  });

  it('lists XLSX sheets without preselecting one and sends only the explicit choice', async () => {
    const user = userEvent.setup();
    api.requestImportPreview
      .mockResolvedValueOnce({ status: 'sheet_selection_required', sheetNames: ['Vazia', 'Escala'], fileType: 'xlsx' })
      .mockResolvedValueOnce(buildPreview({
        fileType: 'xlsx',
        interpretation: { sheetName: 'Escala', encoding: null, delimiter: null },
      }));
    renderPanel();
    const file = await selectFileAndPreview(
      user,
      new File(['x'], 'escala.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    );

    const select = await screen.findByLabelText('Aba da planilha') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(Array.from(select.options).map((option) => option.textContent))
      .toEqual(['Selecione a aba', 'Vazia', 'Escala']);
    expect(screen.getByRole('button', { name: 'Conferir arquivo' })).toBeDisabled();

    await user.selectOptions(select, 'Escala');
    await user.click(screen.getByRole('button', { name: 'Conferir arquivo' }));

    expect(api.requestImportPreview).toHaveBeenLastCalledWith(file, 'Escala');
    expect(await screen.findByText('Aba importada: Escala')).toBeInTheDocument();
  });

  it('paginates valid lines by 50 and returns to page 1 on every new preview', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(buildPreview({}, 120));
    renderPanel();
    await selectFileAndPreview(user);

    const table = await screen.findByRole('table', { name: 'Linhas válidas' });
    expect(within(table).getAllByRole('row')).toHaveLength(51);
    expect(screen.getByText('Página 1 de 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Próxima' }));
    await user.click(screen.getByRole('button', { name: 'Próxima' }));
    expect(screen.getByText('Página 3 de 3')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Linhas válidas' })).getAllByRole('row')).toHaveLength(21);
    expect(screen.getByRole('button', { name: 'Próxima' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Conferir arquivo' }));
    await waitFor(() => expect(screen.getByText('Página 1 de 3')).toBeInTheDocument());
  });

  it('renders a 200 preview with errors, says nothing was saved and blocks confirmation', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(errorPreview);
    renderPanel();
    await selectFileAndPreview(user);

    expect(await screen.findByText(/Nada foi gravado/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Grupos de erro' })).getByText(/linha\(s\) 3/)).toBeInTheDocument();
    const errors = screen.getByRole('table', { name: 'Erros por linha' });
    expect(within(errors).getByText('Dr. Ninguém')).toBeInTheDocument();
    expect(within(errors).getByText('Contato não encontrado')).toBeInTheDocument();
    const missing = screen.getByRole('table', { name: 'Cadastros não encontrados' });
    expect(within(missing).getByText('Neurologia')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Linhas válidas' })).not.toBeInTheDocument();

    const confirm = screen.getByRole('button', { name: 'Confirmar importação' });
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(api.confirmImport).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Mostrar linhas válidas (1)' }));
    expect(screen.getByRole('table', { name: 'Linhas válidas' })).toBeInTheDocument();
  });

  it('confirms with the file and receipt only, reports the count and clears the panel', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(buildPreview());
    api.confirmImport.mockResolvedValue({ status: 'confirmed', createdCount: 3 });
    const onImportSuccess = renderPanel();
    const file = await selectFileAndPreview(user);

    await user.click(await screen.findByRole('button', { name: 'Confirmar importação' }));

    expect(api.confirmImport).toHaveBeenCalledWith(file, 'receipt-1');
    await waitFor(() => expect(onImportSuccess).toHaveBeenCalledWith(3));
    expect(screen.queryByRole('button', { name: 'Confirmar importação' })).not.toBeInTheDocument();
    expect((screen.getByLabelText('Arquivo da escala de sobreaviso') as HTMLInputElement).files).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Conferir arquivo' })).toBeDisabled();
  });

  it('on an expired receipt keeps the file, blocks confirmation and offers only a new check', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(buildPreview());
    api.confirmImport.mockRejectedValue(new ApiError(410, 'expirado', undefined, 'PREVIEW_RECEIPT_EXPIRED'));
    renderPanel();
    const file = await selectFileAndPreview(user);
    await user.click(await screen.findByRole('button', { name: 'Confirmar importação' }));

    expect(await screen.findByText(/A conferência expirou e nada foi gravado/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar importação' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /importar mesmo assim/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refazer conferência' }));
    await waitFor(() => expect(api.requestImportPreview).toHaveBeenCalledTimes(2));
    expect(api.requestImportPreview).toHaveBeenLastCalledWith(file, undefined);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar importação' })).toBeEnabled());
    expect(api.confirmImport).toHaveBeenCalledTimes(1);
  });

  it('on a divergence never offers the post-409 recovery action', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(buildPreview());
    api.confirmImport.mockRejectedValue(new ApiError(409, 'divergiu', undefined, 'PREVIEW_DIVERGED'));
    renderPanel();
    await selectFileAndPreview(user);
    await user.click(await screen.findByRole('button', { name: 'Confirmar importação' }));

    expect(await screen.findByText(/mudaram desde a conferência/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /importar mesmo assim/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar importação' })).toBeDisabled();
  });

  it('on a pending operation offers only the explicit recovery, which never confirms by itself', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(buildPreview());
    api.confirmImport.mockRejectedValue(new ApiError(409, 'pendente', undefined, 'IMPORT_OPERATION_PENDING'));
    api.retryImportPreview.mockResolvedValue(buildPreview({ previewReceipt: 'receipt-2' }));
    renderPanel();
    const file = await selectFileAndPreview(user);
    await user.click(await screen.findByRole('button', { name: 'Confirmar importação' }));

    expect(await screen.findByText(/pode já ter sido gravada/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refazer conferência' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar importação' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Conferi a escala, importar mesmo assim' }));

    expect(api.retryImportPreview).toHaveBeenCalledWith(file, 'receipt-1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar importação' })).toBeEnabled());
    expect(api.confirmImport).toHaveBeenCalledTimes(1);
  });

  it('treats a completed recovery as success and a missing one as a new check', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(buildPreview());
    api.confirmImport.mockRejectedValue(new ApiError(409, 'pendente', undefined, 'IMPORT_OPERATION_PENDING'));
    api.retryImportPreview
      .mockResolvedValueOnce({ status: 'not_found', code: 'IMPORT_OPERATION_NOT_FOUND', message: 'x' })
      .mockResolvedValueOnce({ status: 'completed', code: 'IMPORT_OPERATION_COMPLETED', createdCount: 5 });
    const onImportSuccess = renderPanel();
    await selectFileAndPreview(user);

    await user.click(await screen.findByRole('button', { name: 'Confirmar importação' }));
    await user.click(await screen.findByRole('button', { name: 'Conferi a escala, importar mesmo assim' }));
    expect(await screen.findByText(/Nenhuma importação anterior foi encontrada/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refazer conferência' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refazer conferência' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar importação' }));
    await user.click(await screen.findByRole('button', { name: 'Conferi a escala, importar mesmo assim' }));
    await waitFor(() => expect(onImportSuccess).toHaveBeenCalledWith(5));
  });

  it('reports a client timeout as an unknown result and a transport error inline', async () => {
    const user = userEvent.setup();
    api.requestImportPreview
      .mockRejectedValueOnce(new ApiError(503, 'Serviço indisponível'))
      .mockResolvedValue(buildPreview());
    api.confirmImport.mockRejectedValue(new ApiError(408, 'Request timeout'));
    renderPanel();
    await selectFileAndPreview(user);

    expect(await screen.findByRole('alert')).toHaveTextContent('Serviço indisponível');
    expect(screen.queryByRole('button', { name: 'Confirmar importação' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Conferir arquivo' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar importação' }));
    expect(await screen.findByText(/o resultado é desconhecido/)).toBeInTheDocument();
    expect(screen.getByText(/Atualize e confira a escala antes de qualquer nova tentativa/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar importação' })).toBeDisabled();
  });

  it('replacing the file clears sheet, preview, receipt, page and blocked state', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(errorPreview);
    renderPanel();
    await selectFileAndPreview(user);
    expect(await screen.findByText(/Nada foi gravado/)).toBeInTheDocument();

    await user.upload(
      screen.getByLabelText('Arquivo da escala de sobreaviso'),
      new File(['outro'], 'outra.csv', { type: 'text/csv' }),
    );

    expect(screen.queryByText(/Nada foi gravado/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmar importação' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conferir arquivo' })).toBeEnabled();
  });

  it('stacks actions and totals below 640 px and scrolls tables horizontally only there', async () => {
    const user = userEvent.setup();
    api.requestImportPreview.mockResolvedValue(errorPreview);
    renderPanel();
    await selectFileAndPreview(user);
    await screen.findByText(/Nada foi gravado/);

    expect(screen.getByTestId('import-actions')).toHaveClass('flex-col', 'sm:flex-row');
    expect(screen.getByTestId('import-totals')).toHaveClass('grid-cols-1', 'sm:grid-cols-3');
    for (const name of ['Erros por linha', 'Cadastros não encontrados']) {
      expect(screen.getByRole('table', { name }).parentElement).toHaveClass('max-sm:overflow-x-auto');
    }
  });
});
