import { fetchApi } from './client';

export const uploadApi = {
  image: async (file: File): Promise<{ url: string; filename: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    return fetchApi<{ url: string; filename: string }>('/api/upload/image', {
      method: 'POST',
      body: formData,
      timeoutMs: 30000,
    });
  },

  spreadsheet: async (file: File): Promise<unknown> => {
    const formData = new FormData();
    formData.append('file', file);
    return fetchApi<unknown>('/api/upload/spreadsheet', {
      method: 'POST',
      body: formData,
      timeoutMs: 30000,
    });
  },
};
