'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Send, X, Loader2, MessageCircle } from 'lucide-react';
import { aiApi } from '@/lib/api';
import type { ManagerAiChatMessage } from '@/lib/manager-ai-chat';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface AIAssistantProps {
  onClose?: () => void;
  context?: string;
  forwardedMessages?: readonly ManagerAiChatMessage[];
}

const ASSISTANT_FAILURE_MESSAGE = 'A IA não conseguiu processar a solicitação';
const ASSISTANT_TIMEOUT_MESSAGE = 'A resposta da IA demorou mais que o esperado';

export default function AIAssistant({ onClose, context, forwardedMessages = [] }: AIAssistantProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pollControllerRef = useRef<AbortController | null>(null);
  const sessionExpiredRef = useRef(false);
  const forwardedMessageIdsRef = useRef(new Set<string>());

  useEffect(() => {
    const unseen = forwardedMessages.filter(
      (message) => !forwardedMessageIdsRef.current.has(message.id),
    );
    if (unseen.length === 0) return;

    unseen.forEach((message) => forwardedMessageIdsRef.current.add(message.id));
    setMessages((current) => [
      ...current,
      ...unseen.map((message) => ({ role: 'assistant' as const, content: message.content })),
    ]);
  }, [forwardedMessages]);

  useEffect(() => {
    const handleSessionExpired = () => {
      sessionExpiredRef.current = true;
      pollControllerRef.current?.abort();
      setLoading(false);
    };
    window.addEventListener('sl-academy:session-expired', handleSessionExpired);
    return () => {
      window.removeEventListener('sl-academy:session-expired', handleSessionExpired);
      pollControllerRef.current?.abort();
    };
  }, []);

  // Auto-scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const waitForAssistantResponse = async (taskId: string, signal: AbortSignal) => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (signal.aborted) return null;
      const task = await aiApi.getTask(taskId, signal);
      if (task.status === 'SUCCESS' && task.result?.response) return task.result.response;
      if (task.status === 'FAILURE') {
        throw new Error(task.error || ASSISTANT_FAILURE_MESSAGE);
      }
      await new Promise<void>((resolve, reject) => {
        // The listener must be detached on the happy path too, otherwise every
        // poll leaves one more closure attached to the signal for the whole run.
        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException('Polling cancelled', 'AbortError'));
        };
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        }, 1500);
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }
    throw new Error(ASSISTANT_TIMEOUT_MESSAGE);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!input.trim()) return;

    // Add user message to state
    const userMessage: Message = {
      role: 'user',
      content: input,
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setError('');
    setLoading(true);
    sessionExpiredRef.current = false;
    const pollController = new AbortController();
    pollControllerRef.current = pollController;

    try {
      const queued = await aiApi.sendMessage({
        messages: [...messages, userMessage],
        context: context,
      });

      if (!queued.task_id) {
        throw new Error('A solicitação não retornou uma tarefa de IA');
      }

      const response = await waitForAssistantResponse(queued.task_id, pollController.signal);
      if (!response || sessionExpiredRef.current) return;

      const assistantMessage: Message = {
        role: 'assistant',
        content: response,
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      if (sessionExpiredRef.current || (err instanceof Error && err.name === 'AbortError')) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Falha ao obter resposta do assistente'
      );
      // Remove last user message on error
      setMessages((prev) => prev.slice(0, -1));
      setInput(userMessage.content); // Restore input
    } finally {
      if (pollControllerRef.current === pollController) pollControllerRef.current = null;
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#0a0e1a] rounded-lg overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-blue-600 to-blue-700 px-4 py-3 flex items-center justify-between">
        <h3 className="text-white font-semibold">Assistente IA do Gestor</h3>
        {onClose && (
          <button
            onClick={onClose}
            className="text-white hover:bg-blue-800 rounded p-1 transition"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        )}
      </div>

      {/* Messages Container */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 && (
          <div className="flex items-center justify-center h-full">
            <div className="text-center">
              <MessageCircle size={36} className="text-blue-400 mx-auto mb-3" />
              <p className="text-gray-400 text-sm">Use a IA para estruturar simulações, equipes e indicadores</p>
            </div>
          </div>
        )}

        {messages.map((msg, idx) => (
          <div
            key={idx}
            className={`flex ${
              msg.role === 'user' ? 'justify-end' : 'justify-start'
            }`}
          >
            <div
              className={`max-w-xs whitespace-pre-wrap px-4 py-2 rounded-lg ${
                msg.role === 'user'
                  ? 'bg-blue-600 text-white rounded-br-none'
                  : 'bg-gray-800 text-gray-100 rounded-bl-none'
              }`}
            >
              <p className="text-sm leading-relaxed">{msg.content}</p>
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex justify-start">
            <div className="bg-gray-800 text-gray-100 px-4 py-2 rounded-lg rounded-bl-none flex items-center gap-2">
              <Loader2 size={16} className="animate-spin" />
              <span className="text-sm">Processando...</span>
            </div>
          </div>
        )}

        {error && (
          <div className="flex justify-start">
            <div className="bg-red-900/30 border border-red-700 text-red-200 px-4 py-2 rounded-lg text-sm max-w-xs">
              {error}
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Form */}
      <form
        onSubmit={handleSendMessage}
        className="border-t border-gray-700 px-4 py-3 flex gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Digite sua solicitação de gestão..."
          disabled={loading}
          className="flex-1 bg-gray-800 text-white rounded px-3 py-2 text-sm placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 text-white rounded px-3 py-2 transition flex items-center gap-1"
          aria-label="Send message"
        >
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
