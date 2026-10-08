import { fireEvent, render, screen } from '@testing-library/react';
import { PendingDoubtCard } from '@/components/doctor-home/PendingDoubtCard';
import { ShiftSwapLink } from '@/components/doctor-home/ShiftSwapLink';
import { DoctorHomeSupportCard } from '@/components/doctor-home/DoctorHomeSupportCard';
import { MyTeamsCard } from '@/components/doctor-home/MyTeamsCard';
import { NextMandatoryLessonCard } from '@/components/doctor-home/NextMandatoryLessonCard';
import { NextShiftCard } from '@/components/doctor-home/NextShiftCard';
import type { Doubt, MandatoryNextLessonResponse, NextShiftResponse } from '@/types';

const pendingDoubt: Doubt = {
  id: 'doubt-1',
  profile_id: 'doctor-1',
  lesson_id: 'lesson-1',
  text: 'Como revisar este conteúdo?',
  ai_summary: 'Resumo gerado da dúvida pendente.',
  status: 'pending',
  created_at: '2026-07-19T12:00:00Z',
  updated_at: '2026-07-19T12:00:00Z',
};

describe('PendingDoubtCard', () => {
  it('shows the pending status, existing summary and doubts link', () => {
    render(
      <PendingDoubtCard
        doubt={pendingDoubt}
        isLoading={false}
        retry={jest.fn()}
      />
    );

    expect(screen.getByText('Status: Pendente')).toBeInTheDocument();
    expect(screen.getByText('Resumo gerado da dúvida pendente.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver minhas dúvidas' })).toHaveAttribute('href', '/doubts');
  });

  it('shows the exact empty state when there is no pending doubt', () => {
    render(<PendingDoubtCard isLoading={false} retry={jest.fn()} />);

    expect(screen.getByText('Não há dúvidas aguardando resposta')).toBeInTheDocument();
  });

  it('does not render answered doubts as pending content', () => {
    render(
      <PendingDoubtCard
        doubt={{ ...pendingDoubt, status: 'answered', ai_summary: 'Resposta antiga' }}
        isLoading={false}
        retry={jest.fn()}
      />
    );

    expect(screen.queryByText('Status: Pendente')).not.toBeInTheDocument();
    expect(screen.queryByText('Resposta antiga')).not.toBeInTheDocument();
  });

  it('offers retry without affecting the rest of the card', () => {
    const retry = jest.fn();
    render(<PendingDoubtCard isLoading={false} error={new Error('failed')} retry={retry} />);

    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Abrir minhas dúvidas' })).toHaveAttribute('href', '/doubts');
  });

  it('keeps the latest pending doubt when another pending doubt is older', () => {
    const olderDoubt = { ...pendingDoubt, id: 'doubt-older', ai_summary: 'Resumo antigo', created_at: '2026-07-18T12:00:00Z' };
    const newerDoubt = { ...pendingDoubt, id: 'doubt-newer', ai_summary: 'Resumo mais recente', created_at: '2026-07-19T13:00:00Z' };

    render(
      <DoctorHomeSupportCard
        doubts={[newerDoubt, olderDoubt, { ...pendingDoubt, status: 'answered', ai_summary: 'Resposta antiga' }]}
        isLoading={false}
        retry={jest.fn()}
      />
    );

    expect(screen.getByText('Resumo mais recente')).toBeInTheDocument();
    expect(screen.queryByText('Resumo antigo')).not.toBeInTheDocument();
    expect(screen.queryByText('Resposta antiga')).not.toBeInTheDocument();
  });
});

describe('doctor home recoverable errors', () => {
  it('keeps the loaded lesson visible and provides a block retry', () => {
    const retry = jest.fn();
    const data: MandatoryNextLessonResponse = {
      lesson: {
        id: 'lesson-1',
        trackId: 'track-1',
        title: 'Aula obrigatória carregada',
        description: null,
        videoUrl: '/video',
        durationSeconds: 600,
        position: 1,
      },
      track: { id: 'track-1', title: 'Trilha principal' },
      campaignId: 'campaign-1',
      applicableDueDate: '2026-07-20',
      activatedAt: '2026-07-19T12:00:00Z',
      isOverdue: false,
      completionMethod: 'lesson_marker',
      startUrl: '/lessons/lesson-1',
    };

    render(<NextMandatoryLessonCard data={data} isLoading={false} error={new Error('failed')} retry={retry} />);

    expect(screen.getByText('Aula obrigatória carregada')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('keeps the loaded shift visible after a recoverable error', () => {
    const data: NextShiftResponse = {
      slot: {
        id: 'slot-1',
        slotDate: '2026-07-20',
        shift: 'morning',
        team: { id: 'team-1', name: 'Equipe Azul' },
        sector: { id: 'sector-1', name: 'UTI' },
      },
    };

    render(<NextShiftCard data={data} isLoading={false} error={new Error('failed')} retry={jest.fn()} />);

    expect(screen.getByText('Equipe Azul')).toBeInTheDocument();
    expect(screen.getByText(/exibindo os dados anteriores/i)).toBeInTheDocument();
  });

  it('shows the Cinderela shift by its name, not the raw key', () => {
    const data: NextShiftResponse = {
      slot: {
        id: 'slot-2',
        slotDate: '2026-07-21',
        shift: 'cinderela',
        team: { id: 'team-1', name: 'Equipe Azul' },
        sector: { id: 'sector-1', name: 'UTI' },
      },
    };

    render(<NextShiftCard data={data} isLoading={false} error={null} retry={jest.fn()} />);

    expect(screen.getByText('Cinderela')).toBeInTheDocument();
    expect(screen.queryByText('cinderela')).not.toBeInTheDocument();
  });

  it('keeps the loaded teams visible after a recoverable error', () => {
    render(
      <MyTeamsCard
        data={{ teams: [{ id: 'team-1', name: 'Equipe Azul', sectorName: 'UTI', myRole: 'member', isPrimary: true }] }}
        isLoading={false}
        error={new Error('failed')}
        retry={jest.fn()}
      />
    );

    expect(screen.getByText('Equipe Azul')).toBeInTheDocument();
    expect(screen.getByText(/exibindo os dados anteriores/i)).toBeInTheDocument();
  });

  it('keeps the loaded doubt visible after a recoverable error', () => {
    render(
      <PendingDoubtCard
        doubt={pendingDoubt}
        isLoading={false}
        error={new Error('failed')}
        retry={jest.fn()}
      />
    );

    expect(screen.getByText('Resumo gerado da dúvida pendente.')).toBeInTheDocument();
    expect(screen.getByText(/exibindo os dados anteriores/i)).toBeInTheDocument();
  });

  it('keeps the loaded empty doubt state after a recoverable error', () => {
    render(
      <DoctorHomeSupportCard
        doubts={[]}
        isLoading={false}
        error={new Error('failed')}
        retry={jest.fn()}
      />
    );

    expect(screen.getByText('Não há dúvidas aguardando resposta')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeInTheDocument();
  });
});

describe('ShiftSwapLink', () => {
  it('keeps the swap access visible and enabled', () => {
    render(<ShiftSwapLink />);

    const links = screen.getAllByRole('link', { name: /troca de plantão/i });
    expect(links.length).toBeGreaterThan(0);
    links.forEach((link) => expect(link).toHaveAttribute('href', '/shifts/swap'));
  });
});
