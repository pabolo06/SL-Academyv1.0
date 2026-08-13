import type { UserRole } from '@/types';

export type ReleaseNote = {
  category: 'Novidades' | 'Melhorias' | 'Correções';
  items: string[];
};

export type SystemRelease = {
  version: string;
  publishedAt: string;
  title: string;
  summary: string;
  audience: UserRole[];
  notes: ReleaseNote[];
};

export const RELEASE_HISTORY: SystemRelease[] = [
  {
    version: '2.1.0',
    publishedAt: '2026-08-13',
    title: 'Mais controle sobre convites pendentes',
    summary: 'Gestores agora podem reenviar convites pendentes diretamente pela Equipe Hospitalar.',
    audience: ['manager'],
    notes: [
      {
        category: 'Novidades',
        items: [
          'Reenvio de convite disponível para profissionais que ainda não ativaram o acesso.',
        ],
      },
      {
        category: 'Melhorias',
        items: [
          'O sistema informa quando o limite temporário de reenvios foi atingido e quando a ação ficará disponível novamente.',
          'Convites reenviados mantêm validade de sete dias.',
        ],
      },
    ],
  },
  {
    version: '1.1.0',
    publishedAt: '2026-07-20',
    title: 'Uma experiência operacional mais clara',
    summary: 'Novidades para orientar o uso diário do SL Academy e tornar as informações mais fáceis de encontrar.',
    audience: ['manager', 'doctor', 'admin'],
    notes: [
      {
        category: 'Novidades',
        items: [
          'Guia rápido por perfil para médicos e gestores.',
          'Área de novidades do sistema com histórico de atualizações.',
        ],
      },
      {
        category: 'Melhorias',
        items: [
          'Comunicação mais clara sobre os fluxos de trilhas, equipes e acompanhamento.',
          'Página institucional atualizada para refletir a operação educacional hospitalar.',
        ],
      },
      {
        category: 'Correções',
        items: [
          'Mensagens de sessão expirada agora explicam o próximo passo para continuar o trabalho.',
          'Acesso ao dossiê de equipe possui recuperação visual em caso de falha inesperada.',
        ],
      },
    ],
  },
];

export function getReleaseHistory(role: UserRole | undefined): SystemRelease[] {
  if (!role) return [];
  return RELEASE_HISTORY.filter((release) => release.audience.includes(role));
}
