import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig({
  plugins: [basicSsl({ name: 'domino-scanner-dev', ttlDays: 30 })],
  server: {
    https: true,
    host: true, // listen on 0.0.0.0 so the phone can reach it over LAN
  },
});
