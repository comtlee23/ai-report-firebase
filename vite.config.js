import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// 세 페이지(메인·학생·교사)를 모두 빌드하도록 지정한다.
export default defineConfig({
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // Firebase는 따로 묶어 두면 페이지를 옮겨 다닐 때 다시 받지 않는다.
        manualChunks: (id) => (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase') ? 'firebase' : undefined),
      },
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        student: resolve(import.meta.dirname, 'student.html'),
        teacherMonitor: resolve(import.meta.dirname, 'teacherMonitor.html'),
      },
    },
  },
});
