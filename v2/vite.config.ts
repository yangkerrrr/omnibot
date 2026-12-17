import {defineConfig} from 'vite';import react from '@vitejs/plugin-react';export default defineConfig({plugins:[react()],root:'portal',css:{postcss:{plugins:[]}},build:{outDir:'../public',emptyOutDir:false,rollupOptions:{input:'portal/index.html',output:{entryFileNames:'portal.js',assetFileNames:'portal.[ext]'}}}});

