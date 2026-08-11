/**
 * Testes de navegação e labels gerenciais (Sidebar)
 *
 * Verifica:
 * - Presença de labels aprovados para gestores
 * - Ausência de fluxos inativos (CDSS, Watcher, Occupational, Burnout)
 * - Ausência de labels proibidos
 * - Links apontam para os destinos corretos
 * - Isolamento: itens gerenciais não aparecem para médicos
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { Sidebar } from '@/components/Sidebar';

// ─── Mocks ───────────────────────────────────────────────────────────────────

jest.mock('next/navigation', () => ({
  usePathname: jest.fn().mockReturnValue('/manager/dashboard'),
  useRouter: jest.fn().mockReturnValue({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: jest.fn().mockReturnValue(new URLSearchParams()),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: jest.fn(),
}));

// ─── Fixtures ────────────────────────────────────────────────────────────────

import { useAuth } from '@/lib/hooks/useAuth';

const mockManagerUser = {
  id: 'manager-1',
  email: 'gestor@hospital.com',
  role: 'manager' as const,
  hospital_id: 'hospital-1',
};

const mockDoctorUser = {
  id: 'doctor-1',
  email: 'medico@hospital.com',
  role: 'doctor' as const,
  hospital_id: 'hospital-1',
};

function setupManagerAuth() {
  (useAuth as jest.Mock).mockReturnValue({
    user: mockManagerUser,
    logout: jest.fn(),
    initializing: false,
  });
}

function setupDoctorAuth() {
  (useAuth as jest.Mock).mockReturnValue({
    user: mockDoctorUser,
    logout: jest.fn(),
    initializing: false,
  });
}

// ─── Gestor: labels aprovados ─────────────────────────────────────────────────

describe('Sidebar — gestor: presença de labels aprovados', () => {
  beforeEach(setupManagerAuth);

  it('exibe o cockpit como entrada gerencial principal', () => {
    render(<Sidebar />);
    expect(screen.getByText('Cockpit Gerencial')).toBeInTheDocument();
  });

  it('não exibe item separado de campanhas obrigatórias', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Campanhas obrigatórias')).not.toBeInTheDocument();
  });

  it('exibe "Painel de Escala IA"', () => {
    render(<Sidebar />);
    expect(screen.getByText('Painel de Escala IA')).toBeInTheDocument();
  });

  it('exibe "Escala Operacional"', () => {
    render(<Sidebar />);
    expect(screen.getByText('Escala Operacional')).toBeInTheDocument();
  });

  it('exibe "Trocas de Plantão"', () => {
    render(<Sidebar />);
    expect(screen.getByText('Trocas de Plantão')).toBeInTheDocument();
  });

  it('exibe "Trilhas"', () => {
    render(<Sidebar />);
    expect(screen.getByText('Trilhas')).toBeInTheDocument();
  });

  it('exibe "Equipe Hospitalar"', () => {
    render(<Sidebar />);
    expect(screen.getByText('Equipe Hospitalar')).toBeInTheDocument();
  });

  it('nao exibe uma entrada separada para equipes e setores', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Equipes e Setores')).not.toBeInTheDocument();
  });

  it('exibe "Central de Dúvidas"', () => {
    render(<Sidebar />);
    expect(screen.getByText('Central de Dúvidas')).toBeInTheDocument();
  });

  it('exibe Resultados do PA apontando para a área gerencial', () => {
    render(<Sidebar />);
    const link = screen.getByText('Resultados do PA').closest('a');
    expect(link).toHaveAttribute('href', '/manager/pa-results');
  });
});

// ─── Gestor: links apontam para rotas corretas ────────────────────────────────

describe('Sidebar — gestor: hrefs das rotas ativas', () => {
  beforeEach(setupManagerAuth);

  it('"Painel de Escala IA" aponta para /manager/rostering', () => {
    render(<Sidebar />);
    const link = screen.getByText('Painel de Escala IA').closest('a');
    expect(link).toHaveAttribute('href', '/manager/rostering');
  });

  it('"Escala Operacional" aponta para /manager/schedule', () => {
    render(<Sidebar />);
    const link = screen.getByText('Escala Operacional').closest('a');
    expect(link).toHaveAttribute('href', '/manager/schedule');
  });

  it('"Trocas de Plantão" aponta para /manager/shift-swaps', () => {
    render(<Sidebar />);
    const link = screen.getByText('Trocas de Plantão').closest('a');
    expect(link).toHaveAttribute('href', '/manager/shift-swaps');
  });

  it('"Trilhas" aponta para /manager/tracks', () => {
    render(<Sidebar />);
    const link = screen.getByText('Trilhas').closest('a');
    expect(link).toHaveAttribute('href', '/manager/tracks');
  });

  it('"Equipe Hospitalar" aponta para /manager/users', () => {
    render(<Sidebar />);
    const link = screen.getByText('Equipe Hospitalar').closest('a');
    expect(link).toHaveAttribute('href', '/manager/users');
  });

  it('"Central de Dúvidas" aponta para /manager/doubts', () => {
    render(<Sidebar />);
    const link = screen.getByText('Central de Dúvidas').closest('a');
    expect(link).toHaveAttribute('href', '/manager/doubts');
  });
});

// ─── Gestor: ausência de fluxos inativos ─────────────────────────────────────

describe('Sidebar — gestor: ausência de fluxos inativos', () => {
  beforeEach(setupManagerAuth);

  it('não exibe "CDSS" na navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText(/CDSS/i)).not.toBeInTheDocument();
  });

  it('não exibe "Watcher" na navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText(/Watcher/i)).not.toBeInTheDocument();
  });

  it('não exibe "Saúde Ocupacional" na navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText(/Saúde Ocupacional/i)).not.toBeInTheDocument();
  });

  it('não exibe "Occupational" na navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText(/Occupational/i)).not.toBeInTheDocument();
  });

  it('não exibe "Ocupacional" na navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText(/Ocupacional/i)).not.toBeInTheDocument();
  });

  it('não exibe "Burnout" na navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText(/Burnout/i)).not.toBeInTheDocument();
  });
});

// ─── Gestor: ausência de labels proibidos ─────────────────────────────────────

describe('Sidebar — gestor: ausência de labels proibidos', () => {
  beforeEach(setupManagerAuth);

  it('não exibe "Rostering IA" como item de navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Rostering IA')).not.toBeInTheDocument();
  });

  it('não exibe "Usuários" como item de navegação', () => {
    render(<Sidebar />);
    // "Equipe Hospitalar" é o label aprovado; "Usuários" está proibido
    expect(screen.queryByText('Usuários')).not.toBeInTheDocument();
  });

  it('não exibe "Utilizadores" como item de navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Utilizadores')).not.toBeInTheDocument();
  });

  it('não exibe "Dúvidas Médicas" como item de navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Dúvidas Médicas')).not.toBeInTheDocument();
  });

  it('não exibe "Gerenciar Aulas" como item de navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Gerenciar Aulas')).not.toBeInTheDocument();
  });

  it('não exibe "Protocolos de Treinamento" como item de navegação', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Protocolos de Treinamento')).not.toBeInTheDocument();
  });
});

// ─── Médico: isolamento dos itens gerenciais ──────────────────────────────────

describe('Sidebar — médico: isolamento de itens gerenciais', () => {
  beforeEach(setupDoctorAuth);

  it('não exibe "Painel de Escala IA" para médico', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Painel de Escala IA')).not.toBeInTheDocument();
  });

  it('não exibe Resultados do PA para médico', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Resultados do PA')).not.toBeInTheDocument();
  });

  it('exibe apenas a navegação operacional do médico', () => {
    render(<Sidebar />);
    expect(screen.getByText('Dashboard operacional')).toBeInTheDocument();
    expect(screen.getByText('Trilhas')).toBeInTheDocument();
    expect(screen.getByText('Escala')).toBeInTheDocument();
    expect(screen.getByText('Dúvidas')).toBeInTheDocument();
    expect(screen.queryByText('Campanhas obrigatórias')).not.toBeInTheDocument();
  });

  it('não exibe "Escala Operacional" para médico', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Escala Operacional')).not.toBeInTheDocument();
  });

  it('não exibe "Equipe Hospitalar" para médico', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Equipe Hospitalar')).not.toBeInTheDocument();
  });

  it('não exibe "Central de Dúvidas" para médico', () => {
    render(<Sidebar />);
    expect(screen.queryByText('Central de Dúvidas')).not.toBeInTheDocument();
  });

  it('não exibe "Trocas de Plantão" (label gerencial) para médico', () => {
    render(<Sidebar />);
    // médico tem "Troca de Plantão" (singular), não "Trocas de Plantão"
    expect(screen.queryByText('Trocas de Plantão')).not.toBeInTheDocument();
  });
});
