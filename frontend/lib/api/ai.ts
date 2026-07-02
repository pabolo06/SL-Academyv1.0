import {
  RecommendationRequest,
  RecommendationResponse,
  AssistantRequest,
  AiTaskAccepted,
  AiTaskStatus,
  RosteringChatMessage,
  RosteringChatResponse,
  CdssResponse,
  CdssTaskAccepted,
  CdssTaskStatus,
} from '@/types';
import { fetchApi } from './client';

export const aiApi = {
  getRecommendations: (data: RecommendationRequest) =>
    fetchApi<RecommendationResponse>('/api/ai/generate-recommendations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  sendMessage: (data: AssistantRequest) =>
    fetchApi<AiTaskAccepted>('/api/ai/assistant', { method: 'POST', body: JSON.stringify(data) }),
  getTask: (taskId: string) =>
    fetchApi<AiTaskStatus>(`/api/ai/task/${taskId}`),
};

export const cdssApi = {
  ask: (question: string, chatHistory: RosteringChatMessage[] = []) =>
    fetchApi<CdssResponse>('/api/cdss/ask', {
      method: 'POST',
      body: JSON.stringify({ question, top_k: 5, chat_history: chatHistory }),
    }),
  getTask: (taskId: string) =>
    fetchApi<CdssTaskStatus>(`/api/cdss/tasks/${taskId}`),
  embedAll: () =>
    fetchApi<CdssTaskAccepted>('/api/cdss/embed-all', { method: 'POST' }),
};

export const rosteringApi = {
  chat: (messages: RosteringChatMessage[]) =>
    fetchApi<RosteringChatResponse>('/api/rostering/chat', {
      method: 'POST',
      body: JSON.stringify({
        messages: messages.map(({ role, content }) => ({ role, content })),
      }),
    }),
};
