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

  it('exclui a equipe somente após o clique de confirmação', async () => {
    const onDeleteTeam = jest.fn().mockResolvedValue({});
    const onChanged = jest.fn();

    render(
      <TeamsPanel
        teams={[
          {
            id: 'team-1',
            sectorId: null,
            sectorName: null,
            name: 'Equipe UTI',
            description: null,
            isActive: true,
            activeDoctorsCount: 0,
            members: [],
          },
        ]}
        sectors={[]}
        loading={false}
        error=""
        onCreateTeam={jest.fn()}
        onUpdateTeam={jest.fn()}
        onDeleteTeam={onDeleteTeam}
        onChanged={onChanged}
      />
    );

    fireEvent.click(screen.getByLabelText('Excluir equipe'));
    expect(onDeleteTeam).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('Confirmar exclusão da equipe'));

    await waitFor(() => {
      expect(onDeleteTeam).toHaveBeenCalledWith('team-1');
      expect(onChanged).toHaveBeenCalled();
    });
  });
});
