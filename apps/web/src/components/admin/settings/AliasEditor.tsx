import { X } from 'lucide-react';
import { useId, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';

export const MAX_ALIASES = 20;
export const MAX_ALIAS_LENGTH = 120;

/** The list with `raw` added, or the reason it cannot be: empty, too long, already there, or the list is full. */
export function addAlias(
  list: readonly string[],
  raw: string,
): { ok: true; list: string[] } | { ok: false; reason: string } {
  const alias = raw.trim();
  if (alias === '') return { ok: false, reason: 'Type an alias first.' };
  if (alias.length > MAX_ALIAS_LENGTH)
    return { ok: false, reason: `An alias is at most ${MAX_ALIAS_LENGTH} characters.` };
  if (list.length >= MAX_ALIASES)
    return { ok: false, reason: `A customer has at most ${MAX_ALIASES} aliases.` };
  if (list.some((a) => a.toLowerCase() === alias.toLowerCase()))
    return { ok: false, reason: 'That alias is already on the list.' };
  return { ok: true, list: [...list, alias] };
}

/** Other names a customer goes by, as removable chips. Enter (or Add) adds the typed alias. */
export function AliasEditor({
  aliases,
  onChange,
}: {
  aliases: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const full = aliases.length >= MAX_ALIASES;

  const add = () => {
    const result = addAlias(aliases, text);
    if (!result.ok) return setProblem(result.reason);
    onChange(result.list);
    setText('');
    setProblem(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter adds the alias; it never submits the form around it.
    if (event.key !== 'Enter') return;
    event.preventDefault();
    add();
  };

  return (
    <div>
      <Label htmlFor={`${id}-alias`}>
        Aliases{' '}
        <span className="font-normal text-muted-foreground">
          ({aliases.length} of {MAX_ALIASES})
        </span>
      </Label>
      <p id={`${id}-hint`} className="-mt-1 mb-2 text-sm text-muted-foreground">
        Other spellings and names of this customer. A name found in a video that matches one is
        recognised as this customer.
      </p>
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <Input
            id={`${id}-alias`}
            value={text}
            maxLength={MAX_ALIAS_LENGTH + 20}
            disabled={full}
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
            }}
            onKeyDown={onKeyDown}
            aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ''}`}
            aria-invalid={problem ? true : undefined}
          />
        </div>
        <Button
          variant="secondary"
          onClick={add}
          disabled={full || text.trim() === ''}
          className="h-12"
        >
          Add alias
        </Button>
      </div>
      {problem ? (
        <p id={`${id}-problem`} role="alert" className="mt-1.5 text-sm text-danger">
          {problem}
        </p>
      ) : null}
      {aliases.length > 0 ? (
        <ul aria-label="Aliases" className="mt-3 flex flex-wrap gap-2">
          {aliases.map((alias) => (
            <li
              key={alias}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-accent py-1 pl-3 pr-1 text-sm text-accent-foreground"
            >
              <span className="truncate">{alias}</span>
              <button
                type="button"
                aria-label={`Remove alias ${alias}`}
                onClick={() => onChange(aliases.filter((a) => a !== alias))}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-card focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
