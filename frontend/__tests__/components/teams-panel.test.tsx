import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TeamsPanel } from '@/components/Users/TeamsPanel';

describe('TeamsPanel', () => {
  it('cria uma equipe já vinculada ao setor selecionado', async () => {
    const onCreateTeam = jest.fn().mockResolvedValue({});

    render(
      <TeamsPanel
        teams={[]}
        sectors={[{ id: 'sector-1', name: 'UTI', description: null, isActive: true }]}
        loading={false}
        error=""
        onCreateTeam={onCreateTeam}
        onUpdateTeam={jest.fn()}
        onDeleteTeam={jest.fn()}
        onChanged={jest.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Nome da nova equipe'), {
      target: { value: 'Equipe UTI' },
    });
    fireEvent.change(screen.getByLabelText('Setor da nova equipe'), {
      target: { value: 'sector-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar equipe' }));

    await waitFor(() => {
      expect(onCreateTeam).toHaveBeenCalledWith({ name: 'Equipe UTI', sectorId: 'sector-1' });
    });
  });

  it('cria o setor junto quando essa opção é escolhida', async () => {
    const onCreateTeam = jest.fn().mockResolvedValue({});

    render(
      <TeamsPanel
        teams={[]}
        sectors={[]}
        loading={false}
        error=""
        onCreateTeam={onCreateTeam}
        onUpdateTeam={jest.fn()}
        onDeleteTeam={jest.fn()}
        onChanged={jest.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Nome da nova equipe'), {
      target: { value: 'Equipe Emergencia' },
    });
    fireEvent.change(screen.getByLabelText('Setor da nova equipe'), {
      target: { value: 'new' },
    });
    fireEvent.change(screen.getByLabelText('Nome do novo setor'), {
      target: { value: 'Emergencia' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar equipe' }));

    await waitFor(() => {
      expect(onCreateTeam).toHaveBeenCalledWith({
        name: 'Equipe Emergencia',
        newSectorName: 'Emergencia',
      });
    });
  });

  const renderTeam = (
    overrides: Partial<{ isActive: boolean; activeDoctorsCount: number }>,
    handlers: Partial<{
      onDeleteTeam: jest.Mock;
      onUpdateTeam: jest.Mock;
      onChanged: jest.Mock;
    }> = {}
  ) => {
    const props = {
      onDeleteTeam: handlers.onDeleteTeam ?? jest.fn().mockResolvedValue({}),
      onUpdateTeam: handlers.onUpdateTeam ?? jest.fn().mockResolvedValue({}),
      onChanged: handlers.onChanged ?? jest.fn(),
    };

    render(
      <TeamsPanel
        teams={[
          {
            id: 'team-1',
            sectorId: null,
            sectorName: null,
            name: 'Equipe UTI',
            description: null,
            isActive: overrides.isActive ?? false,
            activeDoctorsCount: overrides.activeDoctorsCount ?? 0,
            members: [],
          },
        ]}
        sectors={[]}
        loading={false}
        error=""
        onCreateTeam={jest.fn()}
        onUpdateTeam={props.onUpdateTeam}
        onDeleteTeam={props.onDeleteTeam}
        onChanged={props.onChanged}
      />
    );

    return props;
  };

  it('não permite excluir enquanto a equipe estiver ativa', () => {
    const { onDeleteTeam } = renderTeam({ isActive: true });

    const deleteButton = screen.getByLabelText('Excluir equipe');

    expect(deleteButton).toBeDisabled();
    fireEvent.click(deleteButton);
    expect(onDeleteTeam).not.toHaveBeenCalled();
  });

  it('exclui a equipe inativa somente após o clique de confirmação', async () => {
    const { onDeleteTeam, onChanged } = renderTeam({ isActive: false });

    fireEvent.click(screen.getByLabelText('Excluir equipe'));
    expect(onDeleteTeam).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('Confirmar exclusão da equipe'));

    await waitFor(() => {
      expect(onDeleteTeam).toHaveBeenCalledWith('team-1');
      expect(onChanged).toHaveBeenCalled();
    });
  });

  it('desativa sem confirmação quando a equipe não tem médicos', async () => {
    const { onUpdateTeam } = renderTeam({ isActive: true, activeDoctorsCount: 0 });

    fireEvent.click(screen.getByLabelText('Desativar equipe'));

    await waitFor(() => {
      expect(onUpdateTeam).toHaveBeenCalledWith('team-1', { isActive: false });
    });
  });

  it('exige confirmação para desativar equipe com médicos vinculados', async () => {
    // Desativar encerra os vínculos: com gente na equipe, é destrutivo demais
    // para um clique só.
    const { onUpdateTeam } = renderTeam({ isActive: true, activeDoctorsCount: 35 });

    fireEvent.click(screen.getByLabelText('Desativar equipe'));

    expect(onUpdateTeam).not.toHaveBeenCalled();
    expect(screen.getByText(/encerra o vínculo de 35 médicos/i)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Confirmar desativação da equipe'));

    await waitFor(() => {
      expect(onUpdateTeam).toHaveBeenCalledWith('team-1', { isActive: false });
    });
  });
});
