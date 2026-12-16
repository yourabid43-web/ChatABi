import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['firebase', '@firebase/app', '@firebase/auth']
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3001'
    }
  }
})
