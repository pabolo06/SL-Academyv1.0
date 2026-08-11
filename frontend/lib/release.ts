export type ReleaseNote = {
  category: 'Novidades' | 'Melhorias' | 'Correções';
  items: string[];
};

export type SystemRelease = {
  version: string;
  publishedAt: string;
  title: string;
  summary: string;
  notes: ReleaseNote[];
};

export const RELEASE_HISTORY: SystemRelease[] = [
  {
    version: '1.1.0',
    publishedAt: '2026-07-20',
    title: 'Uma experiência operacional mais clara',
    summary: 'Novidades para orientar o uso diário do SL Academy e tornar as informações mais fáceis de encontrar.',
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

export const CURRENT_RELEASE = RELEASE_HISTORY[0];
