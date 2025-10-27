import axios from 'axios';

export function resolveApiBaseUrl(rawUrl) {
  if (!rawUrl) return rawUrl;

  const trimmed = rawUrl.replace(/\/+$/, '');
  return /\/api(\/|$)/.test(trimmed) ? trimmed : `${trimmed}/api/v1`;
}

export function createApiClient(rawUrl, apiKey) {
  const baseURL = resolveApiBaseUrl(rawUrl);

  return axios.create({
    baseURL,
    headers: {
      'X-N8N-API-KEY': apiKey,
    },
  });
}
