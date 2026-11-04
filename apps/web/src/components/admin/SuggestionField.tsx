import { Check, Sparkles } from 'lucide-react';
import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/cn';
import type { Term } from '@/lib/library';

const NONE = '__none';

/** The AI's suggestion as a capsule with an Accept button; the choice itself is always made in the control. */
function Suggestion({
  text,
  accepted,
  matchable,
  onAccept,
}: {
  text: string;
  accepted: boolean;
  matchable: boolean;
  onAccept: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 font-medium text-accent-foreground">
        <Sparkles className="size-3.5" aria-hidden="true" />
        AI suggests: {text}
      </span>
      {accepted ? (
        <span className="inline-flex items-center gap-1 text-success-text">
          <Check className="size-4" aria-hidden="true" />
          Accepted
        </span>
      ) : matchable ? (
        <Button size="sm" variant="secondary" onClick={onAccept}>
          Accept<span className="sr-only"> suggestion: {text}</span>
        </Button>
      ) : (
        <span className="text-muted-foreground">Not in the list. Choose one below.</span>
      )}
    </div>
  );
}

export interface SuggestionFieldProps {
  label: string;
  options: readonly Term[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** What the AI wrote, as text. */
  suggestion?: string | undefined;
  /** The list entry that text matches, when there is one. */
  suggestedId?: string | null | undefined;
}

/** One single-choice detail (service line, offer, language) with the AI's suggestion beside the control. */
export function SuggestionField({
  label,
  options,
  value,
  onChange,
  suggestion,
  suggestedId = null,
}: SuggestionFieldProps) {
  const id = useId();
  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className="mb-0">
        {label}
      </Label>
      {suggestion ? (
        <Suggestion
          text={suggestion}
          accepted={suggestedId !== null && value === suggestedId}
          matchable={suggestedId !== null}
          onAccept={() => onChange(suggestedId)}
        />
      ) : null}
      <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Not set" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Not set</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.id} value={o.id}>
              {o.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export interface MultiSuggestionFieldProps {
  label: string;
  options: readonly Term[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  suggestion?: readonly string[] | undefined;
  suggestedIds?: readonly string[] | undefined;
}

/** Use cases: any number of entries, toggled as capsules. */
export function MultiSuggestionField({
  label,
  options,
  value,
  onChange,
  suggestion = [],
  suggestedIds = [],
}: MultiSuggestionFieldProps) {
  const groupId = useId();
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  const allAccepted = suggestedIds.length > 0 && suggestedIds.every((s) => value.includes(s));
  return (
    <div className="grid gap-2">
      <p id={groupId} className="text-sm font-medium">
        {label}
      </p>
      {suggestion.length > 0 ? (
        <Suggestion
          text={suggestion.join(', ')}
          accepted={allAccepted}
          matchable={suggestedIds.length > 0}
          onAccept={() => onChange([...new Set([...value, ...suggestedIds])])}
        />
      ) : null}
      {options.length === 0 ? (
        <p className="text-sm text-muted-foreground">No entries yet. Add them in Settings.</p>
      ) : null}
      <div role="group" aria-labelledby={groupId} className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = value.includes(o.id);
          return (
            <button
              key={o.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(o.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                on
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-input bg-card text-foreground hover:border-primary hover:bg-accent',
              )}
            >
              {on ? <Check className="size-4" aria-hidden="true" /> : null}
              {o.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
