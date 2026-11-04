import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { z } from 'zod';
import { Toaster } from '@/components/ui/toast';
import { createQueryClient } from '@/lib/query';
import { ThemeProvider } from '@/lib/theme';
import { createAppRouter } from '@/router';
import '@/styles/globals.css';

// zod would otherwise probe `new Function` to compile validators, which the CSP forbids (it reports a violation).
z.config({ jitless: true });

const queryClient = createQueryClient();
const router = createAppRouter(queryClient);

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
