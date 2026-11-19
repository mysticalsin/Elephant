import { CONFIDENTIALITY, DATA_SOURCES, KNOWLEDGE_KINDS } from '@vision/core';
import { useState, type DragEvent, type FormEvent } from 'react';
import { Link } from 'react-router';
import { KnowledgeText } from '@/components/admin/KnowledgeText';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { ApiError } from '@/lib/api';
import {
  useKnowledgeItems,
  useKnowledgeSearch,
  useUploadKnowledge,
  type KnowledgeUploadFields,
} from '@/lib/knowledge';

const fieldClass =
  'h-12 w-full rounded-xl border border-input bg-card px-4 text-base text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

function words(value: string): string {
  return value.replaceAll('_', ' ');
}

function SelectField({
  id,
  label,
  value,
  options,
  onChange,
  blank = false,
}: {
  id: string;
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  blank?: boolean;
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className={fieldClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {blank ? <option value="">Any</option> : null}
        {options.map((option) => (
          <option key={option} value={option}>
            {words(option)}
          </option>
        ))}
      </select>
    </div>
  );
}

const EMPTY: KnowledgeUploadFields = {
  title: '',
  kind: 'proposal',
  label: 'sales_knowledge',
  confidentiality: 'internal',
  region: '',
  client: '',
  sector: '',
  year: '',
};

/** Upload, list and search the knowledge store. */
export default function KnowledgePage() {
  const items = useKnowledgeItems();
  const upload = useUploadKnowledge();
  const [fields, setFields] = useState(EMPTY);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [label, setLabel] = useState('');
  const [region, setRegion] = useState('');
  const [year, setYear] = useState('');
  const [submitted, setSubmitted] = useState<URLSearchParams | null>(null);
  const [over, setOver] = useState(false);
  const search = useKnowledgeSearch(submitted ?? new URLSearchParams(), submitted !== null);

  const set = (key: keyof KnowledgeUploadFields) => (value: string) =>
    setFields((current) => ({ ...current, [key]: value }));

  const send = (file: File) => {
    upload.mutate({ file, fields });
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file) send(file);
  };

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (kind) params.set('kind', kind);
    if (label) params.set('label', label);
    if (region.trim()) params.set('region', region.trim());
    if (year.trim()) params.set('year', year.trim());
    setSubmitted(params);
  };

  const hits = search.data?.hits;

  return (
    <>
      <PageHeader title="Knowledge" />
      <div className="grid max-w-3xl gap-8">
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          className={
            over
              ? 'rounded-3xl border-2 border-dashed border-primary bg-accent px-6 py-8'
              : 'rounded-3xl border-2 border-dashed border-input bg-card/60 px-6 py-8'
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="knowledge-file">Upload</Label>
              <input
                id="knowledge-file"
                type="file"
                className="block w-full text-base"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) send(file);
                  event.target.value = '';
                }}
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="knowledge-title">Title</Label>
              <Input
                id="knowledge-title"
                value={fields.title}
                onChange={(event) => set('title')(event.target.value)}
              />
            </div>
            <SelectField
              id="knowledge-kind"
              label="Kind"
              value={fields.kind}
              options={KNOWLEDGE_KINDS}
              onChange={set('kind')}
            />
            <SelectField
              id="knowledge-label"
              label="Label"
              value={fields.label}
              options={DATA_SOURCES}
              onChange={set('label')}
            />
            <SelectField
              id="knowledge-confidentiality"
              label="Confidentiality"
              value={fields.confidentiality}
              options={CONFIDENTIALITY}
              onChange={set('confidentiality')}
            />
            <div>
              <Label htmlFor="knowledge-region">Region</Label>
              <Input
                id="knowledge-region"
                value={fields.region}
                onChange={(event) => set('region')(event.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="knowledge-client">Client</Label>
              <Input
                id="knowledge-client"
                value={fields.client}
                onChange={(event) => set('client')(event.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="knowledge-sector">Sector</Label>
              <Input
                id="knowledge-sector"
                value={fields.sector}
                onChange={(event) => set('sector')(event.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="knowledge-year">Year</Label>
              <Input
                id="knowledge-year"
                inputMode="numeric"
                value={fields.year}
                onChange={(event) => set('year')(event.target.value)}
              />
            </div>
          </div>
          {upload.isSuccess ? (
            <p className="mt-4">{upload.data.created ? 'Uploaded' : 'That file is already here'}</p>
          ) : null}
          {upload.isError ? (
            <p className="mt-4 text-danger">
              {upload.error instanceof ApiError ? upload.error.message : 'Could not upload'}
            </p>
          ) : null}
        </div>

        <form onSubmit={onSearch} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="knowledge-q">Search</Label>
            <Input
              id="knowledge-q"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <SelectField
            id="filter-kind"
            label="Kind"
            value={kind}
            options={KNOWLEDGE_KINDS}
            onChange={setKind}
            blank
          />
          <SelectField
            id="filter-label"
            label="Label"
            value={label}
            options={DATA_SOURCES}
            onChange={setLabel}
            blank
          />
          <div>
            <Label htmlFor="filter-region">Region</Label>
            <Input
              id="filter-region"
              value={region}
              onChange={(event) => setRegion(event.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="filter-year">Year</Label>
            <Input
              id="filter-year"
              inputMode="numeric"
              value={year}
              onChange={(event) => setYear(event.target.value)}
            />
          </div>
          <div className="flex gap-3 sm:col-span-2">
            <Button type="submit">Search</Button>
            <Button type="button" variant="secondary" onClick={() => setSubmitted(null)}>
              Clear
            </Button>
          </div>
        </form>

        {submitted ? (
          search.isError ? (
            <p className="text-danger">Could not search</p>
          ) : search.isPending || search.isFetching ? (
            <p>Loading</p>
          ) : !hits || hits.length === 0 ? (
            <p>No results</p>
          ) : (
            <ul className="grid gap-4">
              {hits.map((hit) => (
                <li
                  key={hit.location.chunkId}
                  className="rounded-3xl border border-border bg-card p-5"
                >
                  <h2 className="text-lg">
                    <Link to={`/admin/knowledge/${hit.item.id}`} className="text-heading">
                      {hit.item.title}
                    </Link>
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {words(hit.item.kind)} · {words(hit.item.label)}
                    {hit.item.region ? ` · ${hit.item.region}` : ''}
                    {hit.item.year ? ` · ${hit.item.year}` : ''}
                  </p>
                  <div className="mt-3">
                    <KnowledgeText text={hit.text} />
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : items.isPending ? (
          <p>Loading</p>
        ) : items.isError ? (
          <p className="text-danger">Could not load knowledge</p>
        ) : (items.data?.items?.length ?? 0) === 0 ? (
          <p>No items</p>
        ) : (
          <ul className="grid gap-3">
            {items.data?.items.map((item) => (
              <li key={item.id}>
                <Link to={`/admin/knowledge/${item.id}`} className="text-lg text-heading">
                  {item.title}
                </Link>
                <p className="text-sm text-muted-foreground">
                  {words(item.kind)} · {words(item.label)}
                  {item.region ? ` · ${item.region}` : ''}
                  {item.year ? ` · ${item.year}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
