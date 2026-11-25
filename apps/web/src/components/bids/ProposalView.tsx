export interface ProposalSectionView {
  id: string;
  label: string;
  value: string;
}

export interface ProposalMediaView {
  id: string;
  kind: 'image' | 'video';
  name: string;
  url: string;
}

function Picture({ item }: { item: ProposalMediaView }) {
  return (
    <figure className="grid gap-2">
      <img src={item.url} alt={item.name} className="w-full rounded-xl bg-muted" />
      <figcaption className="text-sm text-muted-foreground">{item.name}</figcaption>
    </figure>
  );
}

function Clip({ item, poster }: { item: ProposalMediaView; poster?: string | undefined }) {
  return (
    <figure className="grid gap-2">
      <video
        controls
        playsInline
        preload="metadata"
        poster={poster}
        aria-label={item.name}
        src={item.url}
        className="aspect-video w-full rounded-xl bg-black"
      />
      <figcaption className="text-sm text-muted-foreground">{item.name}</figcaption>
    </figure>
  );
}

/** The same answer, laid out as a page, a deck, or a document. */
export function ProposalView({
  layout,
  title,
  company,
  sections,
  media,
}: {
  layout: 'page' | 'slides' | 'document';
  title: string;
  company: string;
  sections: readonly ProposalSectionView[];
  media: readonly ProposalMediaView[];
}) {
  const poster = media.find((item) => item.kind === 'image')?.url;
  const images = media.filter((item) => item.kind === 'image');
  const videos = media.filter((item) => item.kind === 'video');

  if (layout === 'slides') {
    const slides = [
      { key: 'title', label: title, body: company },
      ...sections.map((section) => ({
        key: section.id,
        label: section.label,
        body: section.value,
      })),
    ];
    return (
      <ol data-testid="proposal-slides" className="grid gap-6">
        {slides.map((slide, index) => (
          <li
            key={slide.key}
            className="grid min-h-64 content-start gap-3 rounded-3xl border border-border bg-card p-8 shadow-(--shadow-card)"
          >
            <p className="text-sm tabular-nums text-muted-foreground">Slide {index + 1}</p>
            <h2 className="text-2xl text-heading">{slide.label}</h2>
            <p className="max-w-2xl whitespace-pre-wrap text-base leading-relaxed">{slide.body}</p>
          </li>
        ))}
        {images.map((item, index) => (
          <li
            key={item.id}
            className="grid gap-4 rounded-3xl border border-border bg-card p-8 shadow-(--shadow-card)"
          >
            <p className="text-sm tabular-nums text-muted-foreground">
              Slide {slides.length + index + 1}
            </p>
            <h2 className="text-2xl text-heading">Picture</h2>
            <Picture item={item} />
          </li>
        ))}
        {videos.map((item, index) => (
          <li
            key={item.id}
            className="grid gap-4 rounded-3xl border border-border bg-card p-8 shadow-(--shadow-card)"
          >
            <p className="text-sm tabular-nums text-muted-foreground">
              Slide {slides.length + images.length + index + 1}
            </p>
            <h2 className="text-2xl text-heading">Video</h2>
            <Clip item={item} poster={poster} />
          </li>
        ))}
      </ol>
    );
  }

  const body = (
    <div className="grid gap-8">
      {layout === 'document' ? (
        <header>
          <h2 className="text-3xl text-heading">{title}</h2>
          <p className="mt-2 text-base text-muted-foreground">{company}</p>
        </header>
      ) : null}
      {sections.map((section) => (
        <section key={section.id} className="grid gap-2">
          <h2 className="text-xl text-heading">{section.label}</h2>
          <p className="whitespace-pre-wrap text-base leading-relaxed">{section.value}</p>
        </section>
      ))}
      {images.map((item) => (
        <section key={item.id} className="grid gap-3">
          <h2 className="text-xl text-heading">Picture</h2>
          <Picture item={item} />
        </section>
      ))}
      {videos.map((item) => (
        <section key={item.id} className="grid gap-3">
          <h2 className="text-xl text-heading">Video</h2>
          <Clip item={item} poster={poster} />
        </section>
      ))}
    </div>
  );

  if (layout === 'document') {
    return (
      <article
        data-testid="proposal-document"
        className="rounded-3xl border border-border bg-card px-8 py-10 shadow-(--shadow-card) sm:px-12"
      >
        {body}
      </article>
    );
  }

  return (
    <div data-testid="proposal-page" className="grid gap-8">
      {body}
    </div>
  );
}
