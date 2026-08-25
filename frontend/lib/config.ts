/**
 * Configurações globais do cliente frontend.
 * Centralize aqui qualquer constante que dependa de variáveis de ambiente.
 */

// Browser requests stay on the frontend origin and are forwarded by the
// /api route handler. This keeps the HttpOnly session cookie first-party in
// production instead of relying on cross-site cookies between Vercel and Railway.
export const API_URL = '';
