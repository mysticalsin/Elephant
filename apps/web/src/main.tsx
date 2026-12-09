import '@/zod-jitless';
import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { StudioTooltipProvider } from '@/components/ui/tooltip';
import { LUXURY_DURATIONS, LUXURY_EASE } from '@/lib/motion';
import { createQueryClient } from '@/lib/query';
import { ThemeProvider } from '@/lib/theme';
import { createAppRouter } from '@/router';
import '@/styles/globals.css';

const queryClient = createQueryClient();
const router = createAppRouter(queryClient);

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <MotionConfig
        reducedMotion="user"
        transition={{ duration: LUXURY_DURATIONS.enterMs / 1000, ease: LUXURY_EASE }}
      >
        <StudioTooltipProvider>
          <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
          </QueryClientProvider>
        </StudioTooltipProvider>
      </MotionConfig>
    </ThemeProvider>
  </StrictMode>,
);
