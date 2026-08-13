import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AIAssistantButton from '@/components/AIAssistantButton';
import { MANAGER_AI_CHAT_EVENT } from '@/lib/manager-ai-chat';

jest.mock('@/components/AIAssistant', () => ({
  __esModule: true,
  default: ({ forwardedMessages }: { forwardedMessages: Array<{ content: string }> }) => (
    <div>{forwardedMessages.map((message) => message.content).join('\n')}</div>
  ),
}));

describe('AIAssistantButton', () => {
  it('opens the chat and presents a forwarded manager suggestion', () => {
    render(<AIAssistantButton />);

    fireEvent(
      window,
      new CustomEvent(MANAGER_AI_CHAT_EVENT, {
        detail: {
          id: 'suggestion-1',
          content: 'Sugestão de intervenção\n\nTítulo: Reforço educacional',
        },
      }),
    );

    expect(screen.getByText(/Título: Reforço educacional/)).toBeInTheDocument();
  });
});
