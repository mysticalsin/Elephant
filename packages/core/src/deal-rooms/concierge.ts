/**
 * "Ask This Room" Scoped AI Concierge (#13).
 * Answers buyer questions strictly from the artifacts attached to THAT Deal Room
 * (video transcripts/chapters, document titles/notes, milestones, and approved company facts).
 * Zero cross-room leakage.
 */

export interface RoomConciergeSource {
  kind: 'video_chapter' | 'video_transcript' | 'document' | 'milestone' | 'company_fact';
  id: string;
  title: string;
  locator: string;
  text: string;
}

export interface RoomConciergeCitation {
  kind: RoomConciergeSource['kind'];
  id: string;
  title: string;
  locator: string;
  excerpt: string;
  score: number;
}

export interface RoomConciergeAnswer {
  answered: boolean;
  answer: string;
  citations: RoomConciergeCitation[];
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'what', 'when',
  'where', 'how', 'does', 'your', 'our', 'can', 'you', 'are', 'about', 'into',
  'was', 'were', 'will', 'would', 'could', 'should',
]);

function queryTerms(raw: string): string[] {
  return [
    ...new Set(
      raw
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ),
  ];
}

function snippetAround(text: string, terms: readonly string[]): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= 240) return clean;
  const low = clean.toLowerCase();
  let hit = -1;
  for (const term of terms) {
    const idx = low.indexOf(term);
    if (idx >= 0 && (hit < 0 || idx < hit)) hit = idx;
  }
  const start = Math.max(0, hit - 70);
  const slice = clean.slice(start, start + 240).trim();
  return `${start > 0 ? '…' : ''}${slice}${start + 240 < clean.length ? '…' : ''}`;
}

export function answerRoomQuestion(
  question: string,
  sources: readonly RoomConciergeSource[],
  maxCitations = 4,
): RoomConciergeAnswer {
  const terms = queryTerms(question);
  if (terms.length === 0 || sources.length === 0) {
    return {
      answered: false,
      answer:
        'I can only answer using the videos, documents, milestones, and verified facts attached to this Deal Room. Try asking about a specific topic, file, timeline step, or metric shown in this room.',
      citations: [],
    };
  }

  const ranked = sources
    .map((source) => {
      const hay = `${source.title} ${source.locator} ${source.text}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (hay.includes(term)) {
          score += source.title.toLowerCase().includes(term) ? 4 : 2;
        }
      }
      return { source, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxCitations);

  if (ranked.length === 0) {
    return {
      answered: false,
      answer:
        'Nothing attached to this Deal Room directly mentions that topic yet. Leave an annotation or question in the room so the account team can attach the relevant clip or document.',
      citations: [],
    };
  }

  const citations: RoomConciergeCitation[] = ranked.map(({ source, score }) => ({
    kind: source.kind,
    id: source.id,
    title: source.title,
    locator: source.locator,
    excerpt: snippetAround(source.text, terms),
    score,
  }));

  const summaryBullets = citations.map(
    (c, idx) => `[${idx + 1}] ${c.title} (${c.locator}): ${c.excerpt}`,
  );

  return {
    answered: true,
    answer: `Based strictly on the materials in this Deal Room:\n\n${summaryBullets.join('\n')}`,
    citations,
  };
}
