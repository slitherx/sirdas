import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Önizleme (üretim çıktısı) için güvenlik başlıkları. API/WS adresleri geliştirme
// ve önizleme portlarına (4000) izin verir; üretimde reverse proxy kendi CSP'sini
// aynı-origin ('self' + ws:) ile uygulamalıdır (bkz. deploy/nginx.conf).
const previewSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "connect-src 'self' http://127.0.0.1:4000 http://localhost:4000 ws://127.0.0.1:4000 ws://localhost:4000",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '),
};

export default defineConfig({
  plugins: [react()],
  envDir: '../../',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    headers: previewSecurityHeaders,
  },
});
