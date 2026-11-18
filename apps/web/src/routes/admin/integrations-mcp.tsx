import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CONNECTION_STATUS_LABELS, type ConnectionStatus } from '@vision/core';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { PageHeader } from '@/components/shell/PageHeader';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useStaff } from '@/lib/portal';

interface ConnectionItem {
  id: string;
  name: string;
  description: string;
  serverUrl: string;
  status: ConnectionStatus;
  permission: 'read_only';
  clientFacingAllowed: false;
  dataSources: string[];
  allowedUses: string[];
  responsible: { id: string; name: string };
  credential: { set: false } | { set: true; setAt: number };
  lastSuccessAt: number | null;
  lastRequestAt: number | null;
  lastErrorClass: string | null;
  tools: string[];
}

interface TestResult {
  elapsedMs: number;
  outcome: string;
  toolCount: number;
  toolNames: string[];
  errorClass: string | null;
  attribution: {
    title: string | null;
    sourceDate: string | null;
    sourceUrl: string | null;
    missing: string[];
  };
}

const DATA_SOURCES = [
  ['sales_knowledge', 'Sales knowledge'],
  ['client_references', 'Client references'],
  ['case_studies', 'Case studies'],
  ['recruitment', 'Recruitment'],
  ['internal_processes', 'Internal processes'],
  ['project_records', 'Project records'],
  ['marketing', 'Marketing'],
  ['confidential_customer', 'Confidential customer folders'],
] as const;

const USES = [
  ['meeting_prep', 'Meeting prep'],
  ['live_assistance', 'Live assistance'],
  ['post_meeting', 'Post meeting'],
  ['knowledge_ingestion', 'Knowledge ingestion'],
  ['recruitment', 'Recruitment'],
  ['analytics', 'Analytics'],
] as const;

function when(ms: number | null): string {
  return ms === null ? 'Never' : formatDateTime(ms);
}

function cited(value: string | null): string {
  return value === null ? 'not returned' : value;
}

export default function McpConnectionsPage() {
  const client = useQueryClient();
  const connections = useQuery({
    queryKey: ['admin', 'connections'],
    queryFn: ({ signal }) => api<{ items: ConnectionItem[] }>('/api/admin/connections', { signal }),
    retry: false,
  });
  const [token, setToken] = useState('');
  const [origin, setOrigin] = useState('');
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [serverType, setServerType] = useState<'outline' | 'http' | 'other'>('http');
  const [sources, setSources] = useState<string[]>([]);
  const [uses, setUses] = useState<string[]>([]);
  const [active, setActive] = useState(true);
  const [responsibleUserId, setResponsibleUserId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [allowlistError, setAllowlistError] = useState<string | null>(null);
  const allowlist = useQuery({
    queryKey: ['admin', 'connections', 'allowlist'],
    queryFn: ({ signal }) =>
      api<{ items: { origin: string; createdAt: number }[] }>('/api/admin/connections/allowlist', {
        signal,
      }),
    retry: false,
  });
  const staff = useStaff();
  const admins = staff.items.filter(
    (person) => person.role === 'admin' && person.disabledAt === null,
  );
  const responsible = responsibleUserId || admins[0]?.id || '';
  const [results, setResults] = useState<Record<string, TestResult>>({});

  const create = useMutation({
    mutationFn: () =>
      api<ConnectionItem>('/api/admin/connections', {
        method: 'POST',
        body: {
          name,
          description,
          serverType,
          serverUrl,
          authMethod: 'token',
          token,
          permission: 'read_only',
          clientFacingAllowed: false,
          dataSources: sources,
          allowedUses: uses,
          responsibleUserId: responsible,
          active,
        },
      }),
    onSuccess: async () => {
      setToken('');
      setFormError(null);
      await client.invalidateQueries({ queryKey: ['admin', 'connections'] });
    },
    onError: (err) =>
      setFormError(err instanceof Error ? err.message : 'Could not add the connection'),
  });

  const test = useMutation({
    mutationFn: (id: string) =>
      api<{ connection: ConnectionItem; result: TestResult }>(`/api/admin/connections/${id}/test`, {
        method: 'POST',
      }),
    onSuccess: async (body) => {
      setResults((current) => ({ ...current, [body.connection.id]: body.result }));
      await client.invalidateQueries({ queryKey: ['admin', 'connections'] });
    },
  });

  const move = useMutation({
    mutationFn: (input: { id: string; action: 'enable' | 'disable' }) =>
      api(`/api/admin/connections/${input.id}/${input.action}`, { method: 'POST' }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'connections'] });
    },
  });

  const replaceCredential = useMutation({
    mutationFn: (input: { id: string; token: string }) =>
      api(`/api/admin/connections/${input.id}/credential`, {
        method: 'PUT',
        body: { token: input.token },
      }),
    onSuccess: async (_saved, input) => {
      setReplacements((current) => ({ ...current, [input.id]: '' }));
      await client.invalidateQueries({ queryKey: ['admin', 'connections'] });
    },
  });

  const addOrigin = useMutation({
    mutationFn: () => api('/api/admin/connections/allowlist', { method: 'POST', body: { origin } }),
    onSuccess: async () => {
      setOrigin('');
      setAllowlistError(null);
      await client.invalidateQueries({ queryKey: ['admin', 'connections', 'allowlist'] });
    },
    onError: (err) =>
      setAllowlistError(err instanceof Error ? err.message : 'Could not add the origin'),
  });

  const removeOrigin = useMutation({
    mutationFn: (value: string) =>
      api(`/api/admin/connections/allowlist/${encodeURIComponent(value)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'connections', 'allowlist'] });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate();
  };

  const items = connections.data?.items ?? [];

  return (
    <>
      <PageHeader title="MCP Connections" />
      {connections.isPending ? (
        <p>Loading</p>
      ) : connections.isError ? (
        <EmptyState
          title="The list could not be loaded"
          action={
            <Button type="button" onClick={() => void connections.refetch()}>
              Retry
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState title="No connections" />
      ) : (
        <ul className="grid gap-4">
          {items.map((item) => {
            const result = results[item.id];
            return (
              <li key={item.id} className="grid gap-3 rounded-3xl border border-border bg-card p-6">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <h2 className="text-xl">{item.name}</h2>
                  <p>{CONNECTION_STATUS_LABELS[item.status]}</p>
                </div>
                <p>{item.description}</p>
                <p>{item.serverUrl}</p>
                <p>Read only</p>
                <p>Client-facing: not available</p>
                <p>Credential: {item.credential.set ? 'Stored' : 'Not stored'}</p>
                <p>
                  Last success: <span>{when(item.lastSuccessAt)}</span>
                </p>
                <p>
                  Last request: <span>{when(item.lastRequestAt)}</span>
                </p>
                {item.lastErrorClass ? <p>Last error: {item.lastErrorClass}</p> : null}
                <p>
                  Data sources:{' '}
                  {item.dataSources.length === 0 ? 'None' : item.dataSources.join(', ')}
                </p>
                <p>Responsible: {item.responsible.name}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={item.status === 'disabled' || test.isPending}
                    onClick={() => test.mutate(item.id)}
                  >
                    Test
                  </Button>
                  {item.status === 'disabled' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => move.mutate({ id: item.id, action: 'enable' })}
                    >
                      Enable
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => move.mutate({ id: item.id, action: 'disable' })}
                    >
                      Disable
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <Label htmlFor={`replace-${item.id}`}>New token</Label>
                    <Input
                      id={`replace-${item.id}`}
                      type="password"
                      autoComplete="off"
                      value={replacements[item.id] ?? ''}
                      onChange={(event) =>
                        setReplacements((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      const next = replacements[item.id] ?? '';
                      if (next === '') return;
                      replaceCredential.mutate({ id: item.id, token: next });
                    }}
                  >
                    Replace token
                  </Button>
                </div>
                {result ? (
                  <div aria-live="polite" className="grid gap-1 text-sm">
                    <p>{result.elapsedMs} ms</p>
                    <p>Outcome: {result.outcome}</p>
                    <p>Tools: {result.toolCount === 0 ? 'None' : result.toolNames.join(', ')}</p>
                    <p>Title: {cited(result.attribution.title)}</p>
                    <p>Source date: {cited(result.attribution.sourceDate)}</p>
                    <p>Source URL: {cited(result.attribution.sourceUrl)}</p>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          addOrigin.mutate();
        }}
        className="mt-10 grid max-w-xl gap-4"
      >
        <h2 className="text-xl">Allowlist</h2>
        {allowlist.data && allowlist.data.items.length === 0 ? <p>No origins</p> : null}
        {allowlist.data && allowlist.data.items.length > 0 ? (
          <ul className="grid gap-2">
            {allowlist.data.items.map((item) => (
              <li key={item.origin} className="flex items-center justify-between gap-3">
                <span>{item.origin}</span>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => removeOrigin.mutate(item.origin)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <div>
          <Label htmlFor="allowlist-origin">Origin</Label>
          <Input
            id="allowlist-origin"
            value={origin}
            onChange={(event) => setOrigin(event.target.value)}
          />
        </div>
        {allowlistError ? (
          <p role="alert" className="text-sm text-danger">
            {allowlistError}
          </p>
        ) : null}
        <div>
          <Button type="submit">Add origin</Button>
        </div>
      </form>

      <form onSubmit={submit} className="mt-10 grid max-w-xl gap-4">
        <h2 className="text-xl">Add connection</h2>
        <div>
          <Label htmlFor="connection-name">Name</Label>
          <Input
            id="connection-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="connection-description">Description</Label>
          <Input
            id="connection-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="connection-type">Server type</Label>
          <select
            id="connection-type"
            className="h-12 w-full rounded-xl border border-input bg-card px-4"
            value={serverType}
            onChange={(event) => setServerType(event.target.value as typeof serverType)}
          >
            <option value="outline">Outline</option>
            <option value="http">HTTP</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div>
          <Label htmlFor="connection-url">Server URL</Label>
          <Input
            id="connection-url"
            value={serverUrl}
            onChange={(event) => setServerUrl(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="connection-token">Token</Label>
          <Input
            id="connection-token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Data sources</legend>
          {DATA_SOURCES.map(([value, label]) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={sources.includes(value)}
                onChange={(event) =>
                  setSources((current) =>
                    event.target.checked
                      ? [...current, value]
                      : current.filter((item) => item !== value),
                  )
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Allowed uses</legend>
          {USES.map(([value, label]) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={uses.includes(value)}
                onChange={(event) =>
                  setUses((current) =>
                    event.target.checked
                      ? [...current, value]
                      : current.filter((item) => item !== value),
                  )
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
        <div>
          <Label htmlFor="connection-responsible">Responsible</Label>
          <select
            id="connection-responsible"
            className="h-12 w-full rounded-xl border border-input bg-card px-4"
            value={responsible}
            onChange={(event) => setResponsibleUserId(event.target.value)}
          >
            <option value="">Select</option>
            {admins.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
          Active
        </label>
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <div>
          <Button type="submit" loading={create.isPending}>
            Add connection
          </Button>
        </div>
      </form>
    </>
  );
}
