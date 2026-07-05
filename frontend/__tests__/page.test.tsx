/**
 * Unit tests for Landing Page (frontend/app/page.tsx)
 *
 * Tests verify the current landing page rendering, including:
 * - Hero headline and subtitle
 * - CTA buttons (Acesso Médico / Acesso Gestor) with correct hrefs
 * - Bento grid feature cards (Protocolos de Elite section)
 * - Footer links
 * - Responsive layout structure
 *
 * Atualizado para refletir o redesign da landing page:
 * - CTAs: "Acesso Médico" → /login, "Acesso Gestor" → /login-gestor
 * - Cards: "Cognição Aumentada", "Blindagem SecOps", "Sobrevivência Offline"
 * - Seção: "Protocolos de Elite"
 * - Footer: links "Termos" e "Privacidade" apontam para "#" (placeholder)
 */

import { render, screen } from '@testing-library/react';
import Home from '@/app/page';

describe('Landing Page', () => {
  describe('Hero section', () => {
    it('renders the main headline', () => {
      render(<Home />);
      const h1 = screen.getByRole('heading', { level: 1 });
      expect(h1).toBeInTheDocument();
      expect(h1.textContent).toMatch(/Educa[çc][ãa]o M[ée]dica/i);
    });

    it('renders the subtitle paragraph', () => {
      render(<Home />);
      expect(
        screen.getByText(/Plataforma completa para hospitais/i)
      ).toBeInTheDocument();
    });
  });

  describe('CTA buttons', () => {
    it('renders the Médico login link', () => {
      render(<Home />);
      const link = screen.getByRole('link', { name: /Médico/i });
      expect(link).toBeInTheDocument();
    });

    it('Acesso Médico aponta para /login', () => {
      render(<Home />);
      const link = screen.getByRole('link', { name: /Médico/i });
      expect(link).toHaveAttribute('href', '/login');
    });

    it('renders the Gestor login link', () => {
      render(<Home />);
      const link = screen.getByRole('link', { name: /Gestor/i });
      expect(link).toBeInTheDocument();
    });

    it('Acesso Gestor aponta para /login-gestor', () => {
      render(<Home />);
      const link = screen.getByRole('link', { name: /Gestor/i });
      expect(link).toHaveAttribute('href', '/login-gestor');
    });

    it('renders both buttons inside a flex container', () => {
      const { container } = render(<Home />);
      const flexRow = container.querySelector('.flex.flex-col.sm\\:flex-row');
      expect(flexRow).toBeInTheDocument();
    });
  });

  describe('Features section (Bento Grid — Protocolos de Elite)', () => {
    it('renders "Cognição Aumentada" feature card', () => {
      render(<Home />);
      expect(screen.getByText('Cognição Aumentada')).toBeInTheDocument();
    });

    it('renders "Blindagem SecOps" feature card', () => {
      render(<Home />);
      expect(screen.getByText('Blindagem SecOps')).toBeInTheDocument();
    });

    it('renders "Sobrevivência Offline" feature card', () => {
      render(<Home />);
      expect(screen.getByText('Sobrevivência Offline')).toBeInTheDocument();
    });

    it('renders "Protocolos de Elite" section heading', () => {
      render(<Home />);
      expect(screen.getByText(/Protocolos de Elite/i)).toBeInTheDocument();
    });
  });

  describe('Footer links', () => {
    it('renders a Termos link', () => {
      render(<Home />);
      const links = screen.getAllByRole('link', { name: /Termos/i });
      expect(links.length).toBeGreaterThan(0);
    });

    it('renders a Privacidade link', () => {
      render(<Home />);
      const links = screen.getAllByRole('link', { name: /Privacidade/i });
      expect(links.length).toBeGreaterThan(0);
    });

    it('Termos link está presente no rodapé', () => {
      render(<Home />);
      const links = screen.getAllByRole('link', { name: /Termos/i });
      // Link de Termos é placeholder (#) até a página /terms ser criada
      const termsLink = links.find((l) => l.getAttribute('href') !== null);
      expect(termsLink).toBeDefined();
    });

    it('Privacidade link está presente no rodapé', () => {
      render(<Home />);
      const links = screen.getAllByRole('link', { name: /Privacidade/i });
      // Link de Privacidade é placeholder (#) até a página /privacy ser criada
      const privacyLink = links.find((l) => l.getAttribute('href') !== null);
      expect(privacyLink).toBeDefined();
    });
  });

  describe('Page does not contain removed elements', () => {
    it('does not have a link to /docs', () => {
      const { container } = render(<Home />);
      const docsLinks = container.querySelectorAll('a[href*="/docs"]');
      expect(docsLinks).toHaveLength(0);
    });
  });
});
