import { render, screen } from '@testing-library/react';
import { RecertificationCard } from '@/components/doctor-home/RecertificationCard';
import type { MyRecertificationTask } from '@/types';

function task(overrides: Partial<MyRecertificationTask>): MyRecertificationTask {
  return {
    id: 'task-1',
    track_id: 'track-1',
    status: 'pending',
    due_date: '2999-12-31',
    created_at: '2026-10-01T00:00:00Z',
    tracks: { title: 'Sepse no PA' },
    ...overrides,
  };
}

describe('RecertificationCard', () => {
  it('não aparece sem reciclagem pendente', () => {
    const { container } = render(<RecertificationCard tasks={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('não aparece enquanto os dados não chegam', () => {
    const { container } = render(<RecertificationCard tasks={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lista a trilha com link para refazer o pós-teste', () => {
    render(<RecertificationCard tasks={[task({})]} />);

    expect(screen.getByRole('heading', { name: 'Reciclagem pendente' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Sepse no PA/ })).toHaveAttribute('href', '/tracks/track-1');
    expect(screen.getByText(/Refaça até 31\/12\/2999/)).toBeInTheDocument();
  });

  it('destaca o prazo vencido', () => {
    render(<RecertificationCard tasks={[task({ due_date: '2020-01-10' })]} />);

    expect(screen.getByText(/Prazo vencido em 10\/01\/2020/)).toBeInTheDocument();
  });
});
