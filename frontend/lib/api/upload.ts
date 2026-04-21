import { API_URL, getAuthHeaders } from './client';
import { apiFetch } from '../fetch';

export const uploadApi = {
  image: async (file: File): Promise<{ url: string; filename: string }> => {
    const formData = new FormData();
    formData.append('file', file);
    const authHeaders = await getAuthHeaders();
    return apiFetch<{ url: string; filename: string }>(`${API_URL}/api/upload/image`, {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders,
      body: formData,
      timeoutMs: 30000,
    });
  },

  spreadsheet: async (file: File): Promise<any> => {
    const formData = new FormData();
    formData.append('file', file);
    const authHeaders = await getAuthHeaders();
    return apiFetch<any>(`${API_URL}/api/upload/spreadsheet`, {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders,
      body: formData,
      timeoutMs: 30000,
    });
  },
};
