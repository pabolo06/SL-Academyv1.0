import type { ManagerAIInterventionSuggestionResult } from '@/types';

export const MANAGER_AI_CHAT_EVENT = 'sl-academy:manager-ai-chat';

export interface ManagerAiChatMessage {
  id: string;
  content: string;
}

let suggestionSequence = 0;

function formatSuggestion(result: ManagerAIInterventionSuggestionResult): string {
  const lines = [
    'Sugestão de intervenção',
    '',
    `Título: ${result.title.trim()}`,
    '',
    result.description.trim(),
  ];

  if (result.due_date) {
    lines.push('', `Prazo sugerido: ${result.due_date}`);
  }

  return lines.join('\n');
}

export function openManagerAiChat(result: ManagerAIInterventionSuggestionResult): void {
  if (typeof window === 'undefined') return;
  suggestionSequence += 1;

  window.dispatchEvent(
    new CustomEvent<ManagerAiChatMessage>(MANAGER_AI_CHAT_EVENT, {
      detail: {
        id: `manager-suggestion-${Date.now()}-${suggestionSequence}`,
        content: formatSuggestion(result),
      },
    }),
  );
}
