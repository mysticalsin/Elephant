import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { StudioTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { useTheme, type AccentTheme, type DensityMode, type Theme } from '@/lib/theme';

const ACCENT_OPTIONS: ReadonlyArray<{ id: AccentTheme; label: string; swatch: string }> = [
  { id: 'forest', label: 'Rain Forest', swatch: '#174e43' },
  { id: 'graphite', label: 'Graphite', swatch: '#2a2926' },
  { id: 'teal', label: 'Teal', swatch: '#1a7f7a' },
  { id: 'slate', label: 'Slate Blue', swatch: '#2f6cd4' },
];

export function ThemeToggle() {
  const { theme, resolved, setTheme, accent, setAccent, density, setDensity } = useTheme();
  const Icon = resolved === 'dark' ? Moon : Sun;

  return (
    <DropdownMenu>
      <StudioTooltip content="Appearance, accent & density" side="bottom">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Theme: ${theme}`} className="studio-press">
            <Icon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </StudioTooltip>
      <DropdownMenuContent className="w-56">
        <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          Appearance
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
          <DropdownMenuRadioItem value="light">
            <Sun aria-hidden="true" /> Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon aria-hidden="true" /> Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <Monitor aria-hidden="true" /> System
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          Accent
        </DropdownMenuLabel>
        <div className="grid grid-cols-2 gap-1 px-2 py-1.5">
          {ACCENT_OPTIONS.map((opt) => {
            const active = accent === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAccent(opt.id)}
                className={cn(
                  'studio-press flex items-center gap-2 rounded-md border px-2 py-1 text-left text-xs font-medium',
                  active
                    ? 'border-border-strong bg-surface-subtle text-heading'
                    : 'border-transparent text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
                )}
              >
                <span
                  className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full"
                  style={{ backgroundColor: opt.swatch }}
                >
                  {active ? <Check className="size-2.5 text-white" aria-hidden="true" /> : null}
                </span>
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          Density
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={density}
          onValueChange={(v) => setDensity(v as DensityMode)}
        >
          <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="compact">Compact</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
