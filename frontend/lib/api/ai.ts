import { RecommendationRequest, RecommendationResponse, AssistantRequest, AssistantResponse, RosteringChatMessage, RosteringChatResponse, CdssResponse } from '@/types';
import { fetchApi } from './client';

export const aiApi = {
  getRecommendations: (data: RecommendationRequest) =>
    fetchApi<RecommendationResponse>('/api/generate-recommendations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  sendMessage: (data: AssistantRequest) =>
    fetchApi<AssistantResponse>('/api/ai/assistant', { method: 'POST', body: JSON.stringify(data) }),
};

export const cdssApi = {
  ask: (question: string, chatHistory: RosteringChatMessage[] = []) =>
    fetchApi<CdssResponse>('/api/cdss/ask', {
      method: 'POST',
      body: JSON.stringify({ question, top_k: 5, chat_history: chatHistory }),
    }),
  embedAll: () =>
    fetchApi<{ embedded: number; errors: number }>('/api/cdss/embed-all', { method: 'POST' }),
};

export const rosteringApi = {
  chat: (messages: RosteringChatMessage[]) =>
    fetchApi<RosteringChatResponse>('/api/rostering/chat', {
      method: 'POST',
      body: JSON.stringify({ messages }),
    }),
};
