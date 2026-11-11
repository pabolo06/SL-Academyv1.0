import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import OnCallPage from '@/app/on-call/page';
import { onCallApi } from '@/lib/api';

jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
jest.mock('@/lib/api', () => ({
  onCallApi: { getNow: jest.fn(), getRoster: jest.fn() },
  formatPhone: (phone: string) => phone,
  whatsappLink: (phone: string) => `https://wa.me/${phone}`,
}));

it('flags inactive coverage now and upcoming without hiding contacts', async () => {
  const assignment = {
    id: 'current', specialty_id: 'specialty', specialty_name: 'Pediatria',
    specialty_is_active: false, contact_id: 'contact', contact_name: 'Dra. Ana',
    contact_is_active: false, phone: '+5511999998888',
    starts_at: '2026-11-11T07:00:00Z', ends_at: '2026-11-12T07:00:00Z',
  };
  jest.mocked(onCallApi.getNow).mockResolvedValue({
    as_of: '2026-11-11T12:00:00Z', timezone: 'America/Sao_Paulo',
    specialties: [{ specialty_id: 'specialty', specialty_name: 'Pediatria',
      specialty_is_active: false, on_call: [assignment] }],
  });
  jest.mocked(onCallApi.getRoster).mockResolvedValue({
    start: assignment.starts_at, end: assignment.ends_at, timezone: 'America/Sao_Paulo',
    assignments: [assignment, { ...assignment, id: 'upcoming', contact_name: 'Dr. Bruno' }],
  });
  render(<OnCallPage />);
  await screen.findByText('Dra. Ana');
  expect(screen.getByText('Dr. Bruno')).toBeInTheDocument();
  expect(screen.getAllByText('Especialidade inativa')).toHaveLength(2);
  expect(screen.getByText('Contato inativo. Confirme a cobertura com a gestão.')).toBeInTheDocument();
  expect(screen.getByText('Contato inativo')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Ligar' })).toHaveAttribute('href', 'tel:+5511999998888');
});
