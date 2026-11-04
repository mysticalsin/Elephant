import { Check, Gauge, ListVideo, Settings2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';

export interface MenuItem {
  key: string;
  label: string;
  /** Right-aligned, e.g. a chapter's start time. */
  detail?: string;
  checked?: boolean;
  onSelect: () => void;
}

const ICONS = { chapters: ListVideo, quality: Settings2, speed: Gauge } as const;

export interface MenuProps {
  /** Names the button and the menu: "Quality", "Playback speed", "Chapters". */
  label: string;
  icon: keyof typeof ICONS;
  /** Shown on the button instead of the icon (the speed: `1×`). */
  triggerText?: string;
  items: MenuItem[];
  /** `menuitemradio` for a choice that stays selected; `menuitem` for a list of places to jump to. */
  role?: 'menuitem' | 'menuitemradio';
  wide?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** A button that opens a small menu above it. Keyboard: arrows, Home, End, Escape; closes on outside click. */
export function Menu({
  label,
  icon,
  triggerText,
  items,
  role = 'menuitemradio',
  wide = false,
  onOpenChange,
}: MenuProps) {
  const [open, setOpenState] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const Icon = ICONS[icon];

  // A menu that unmounts while open (the controls go away on a fatal error) must not leave the player thinking
  // a menu is open: that would keep the controls on screen for good.
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const openRef = useRef(false);
  openRef.current = open;
  useEffect(
    () => () => {
      if (openRef.current) onOpenChangeRef.current?.(false);
    },
    [],
  );

  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (!open) return;
    const rows = list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]');
    const start =
      [...(rows ?? [])].find((r) => r.getAttribute('aria-checked') === 'true') ?? rows?.[0];
    start?.focus();
    const away = (e: globalThis.PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      rows[(i + rows.length) % rows.length]?.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        return go(at + 1);
      case 'ArrowUp':
        return go(at - 1);
      case 'Home':
        return go(0);
      case 'End':
        return go(rows.length - 1);
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        trigger.current?.focus();
        return;
      case 'Tab':
        setOpen(false);
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-label={triggerText ? `${label}, ${triggerText}` : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className={cn(
          'inline-flex h-11 min-w-11 items-center justify-center rounded-full px-2.5 text-sm font-medium tabular-nums text-white transition-colors duration-150 hover:bg-white/15 aria-expanded:bg-white/15 motion-reduce:transition-none',
        )}
      >
        {triggerText ?? <Icon className="size-5" aria-hidden="true" />}
      </button>
      {open ? (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
          className={cn(
            'absolute bottom-full right-0 z-30 mb-2 max-h-60 overflow-y-auto rounded-2xl border border-white/15 bg-[#17121a]/95 p-1.5 shadow-pop backdrop-blur',
            wide ? 'w-72 max-w-[calc(100vw-2rem)]' : 'min-w-36',
          )}
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role={role}
              {...(role === 'menuitemradio' ? { 'aria-checked': !!item.checked } : {})}
              aria-current={role === 'menuitem' && item.checked ? 'true' : undefined}
              tabIndex={-1}
              onClick={() => {
                item.onSelect();
                setOpen(false);
                trigger.current?.focus();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-white transition-colors duration-150 hover:bg-white/10 focus:bg-white/10 motion-reduce:transition-none"
            >
              <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                {item.checked ? <Check className="size-4 text-yellow" /> : null}
              </span>
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.detail ? (
                <span className="shrink-0 tabular-nums text-white/70">{item.detail}</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
