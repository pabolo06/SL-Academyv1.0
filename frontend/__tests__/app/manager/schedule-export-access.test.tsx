import React from 'react';
import { render, screen } from '@testing-library/react';
import SchedulePage from '@/app/manager/schedule/page';

jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('@/components/KanbanBoard', () => function MockKanbanBoard() {
  return <div />;
});
jest.mock('@/components/schedule/ShiftSettingsPanel', () => function MockShiftSettingsPanel() {
  return <div />;
});
jest.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: { div: ({ children }: { children: React.ReactNode }) => <div>{children}</div> },
}));
jest.mock('@/lib/cache', () => ({
  cacheGet: jest.fn(() => null),
  cacheSet: jest.fn(),
  TTL: { DOCTORS: 60, SCHEDULE: 60 },
}));
jest.mock('@/lib/api', () => ({
  scheduleApi: { getSchedule: jest.fn(() => new Promise(() => {})), getDoctors: jest.fn(() => new Promise(() => {})) },
  shiftsApi: { listShifts: jest.fn(() => new Promise(() => {})) },
  teamsApi: { listTeams: jest.fn(() => new Promise(() => {})) },
}));

describe('SchedulePage export access', () => {
  it('exibe o acesso local à exportação para faturamento', () => {
    render(<SchedulePage />);
    const link = screen.getByRole('link', { name: 'Exportar para faturamento' });
    expect(link).toHaveAttribute('href', '/manager/schedule/export');
  });
});
