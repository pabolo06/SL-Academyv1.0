import { render, screen } from '@testing-library/react';
import Home from '@/app/page';

describe('Landing page', () => {
  it('apresenta o SL Academy como plataforma de educação hospitalar operacional', () => {
    render(<Home />);

    expect(screen.getByRole('heading', { level: 1, name: 'SL Academy' })).toBeInTheDocument();
    expect(
      screen.getByText(/treinamento clínico que acompanha a rotina de cada equipe/i)
    ).toBeInTheDocument();
  });

  it('direciona médicos e gestores para os portais corretos', () => {
    render(<Home />);

    expect(screen.getAllByRole('link', { name: /acesso médico/i })[0]).toHaveAttribute(
      'href',
      '/login'
    );
    expect(screen.getAllByRole('link', { name: /acesso gestor/i })[0]).toHaveAttribute(
      'href',
      '/login-gestor'
    );
  });

  it('explica os fluxos reais de trilhas, equipes e escala', () => {
    render(<Home />);

    expect(screen.getByText('Trilhas que chegam à rotina')).toBeInTheDocument();
    expect(screen.getByText('Acompanhamento por equipe')).toBeInTheDocument();
    expect(screen.getByText('Educação conectada à escala')).toBeInTheDocument();
  });

  it('não apresenta as promessas genéricas removidas', () => {
    render(<Home />);

    expect(screen.queryByText(/Cognição Aumentada/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Blindagem SecOps/i)).not.toBeInTheDocument();
  });
});
