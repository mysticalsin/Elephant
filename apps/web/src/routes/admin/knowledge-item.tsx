import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ConfirmDialog } from '@/components/admin/ConfirmDialog';
import { KnowledgeText } from '@/components/admin/KnowledgeText';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { formatDateTimeWithZone } from '@/lib/format';
import { useDeleteKnowledge, useKnowledgeItem } from '@/lib/knowledge';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-base break-words">{value}</dd>
    </>
  );
}

/** One knowledge item: provenance, and the extracted text as text. */
export default function KnowledgeItemPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const query = useKnowledgeItem(id);
  const remove = useDeleteKnowledge();
  const [confirm, setConfirm] = useState(false);
  const item = query.data?.item;

  return (
    <>
      <PageHeader
        title={item?.title ?? 'Knowledge'}
        actions={
          item ? (
            <Button variant="danger" onClick={() => setConfirm(true)}>
              Delete
            </Button>
          ) : null
        }
      />
      {query.isError ? <p className="text-danger">Not found</p> : null}
      {item ? (
        <div className="grid max-w-3xl gap-8">
          <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-2">
            <Row label="Kind" value={item.kind.replaceAll('_', ' ')} />
            <Row label="Label" value={item.label.replaceAll('_', ' ')} />
            <Row label="Confidentiality" value={item.confidentiality.replaceAll('_', ' ')} />
            <Row label="Region" value={item.region ?? ''} />
            <Row label="Client" value={item.client ?? ''} />
            <Row label="Sector" value={item.sector ?? ''} />
            <Row label="Year" value={item.year === null ? '' : String(item.year)} />
            <Row label="Source" value={item.provenance.sourceId} />
            <Row label="Adapter" value={item.provenance.adapter} />
            <Row label="Author" value={item.provenance.author ?? ''} />
            <Row label="Retrieved" value={formatDateTimeWithZone(item.provenance.retrievedAt)} />
            <Row label="Hash" value={item.provenance.contentSha256} />
          </dl>
          <KnowledgeText text={query.data?.preview ?? ''} />
          <p>
            <Link to="/admin/knowledge" className="text-link">
              Knowledge
            </Link>
          </p>
          <ConfirmDialog
            open={confirm}
            onOpenChange={setConfirm}
            title="Delete"
            description={item.title}
            confirmLabel="Delete this item"
            danger
            pending={remove.isPending}
            onConfirm={() => {
              remove.mutate(item.id, { onSuccess: () => navigate('/admin/knowledge') });
            }}
          />
        </div>
      ) : null}
    </>
  );
}
