import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { ApiError, api } from '@/lib/api';

export interface StudioSkillRecord {
  id: string;
  name: string;
  summary: string;
  builtin: boolean;
  prompt: string;
}

export interface HiggsfieldStatus {
  connected: boolean;
  source: 'studio' | 'env' | null;
  keyId: string | null;
}

export interface HeroMedia {
  kind: 'image' | 'video';
  url: string;
}

interface SkillListResponse {
  activeId: string;
  skills: StudioSkillRecord[];
}

interface GenerateStart {
  requestId: string;
  status: string;
}

interface GenerateStatus {
  status: string;
  requestId: string;
  imageUrl: string | null;
  videoUrl: string | null;
}

const EMPTY_STATUS: HiggsfieldStatus = { connected: false, source: null, keyId: null };

export function StudioCraft({
  onHeroMedia,
}: {
  onHeroMedia: (media: HeroMedia | null) => void;
}) {
  const [skills, setSkills] = useState<StudioSkillRecord[]>([]);
  const [activeId, setActiveId] = useState('');
  const [skillName, setSkillName] = useState('');
  const [skillPrompt, setSkillPrompt] = useState('');
  const [higgsfield, setHiggsfield] = useState<HiggsfieldStatus>(EMPTY_STATUS);
  const [keyId, setKeyId] = useState('');
  const [secret, setSecret] = useState('');
  const [prompt, setPrompt] = useState(
    'Cinematic still of an executive operations review, natural studio daylight, no text, no logo',
  );
  const [requestId, setRequestId] = useState<string | null>(null);
  const stillUrl = useRef<string | null>(null);
  const onHeroMediaRef = useRef(onHeroMedia);
  onHeroMediaRef.current = onHeroMedia;
  const [mediaStatus, setMediaStatus] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void api<SkillListResponse>('/api/landing-pages/studio/skills').then(
      (body) => {
        if (!live) return;
        setSkills(body.skills);
        setActiveId(body.activeId);
      },
      () => {
        if (!live) return;
        setMessage('Skills could not be loaded.');
      },
    );
    void api<HiggsfieldStatus>('/api/landing-pages/studio/higgsfield').then(
      (body) => {
        if (live) setHiggsfield(body);
      },
      () => {
        if (live) setHiggsfield(EMPTY_STATUS);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (requestId === null) return;
    let live = true;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (attempts > 20) {
        window.clearInterval(timer);
        if (live) setMediaStatus('Still working. Check Higgsfield, then try again.');
        return;
      }
      void api<GenerateStatus>(`/api/landing-pages/studio/higgsfield/generate/${requestId}`).then(
        (body) => {
          if (!live) return;
          setMediaStatus(body.status);
          const url = body.videoUrl ?? body.imageUrl;
          if (body.imageUrl) stillUrl.current = body.imageUrl;
          if (body.status === 'completed' && url) {
            window.clearInterval(timer);
            const kind = body.videoUrl ? 'video' : 'image';
            if (kind === 'image') stillUrl.current = url;
            onHeroMediaRef.current({ kind, url });
            setMediaStatus(kind === 'video' ? 'Clip attached to the next page.' : 'Still attached to the next page.');
          }
          if (body.status === 'failed' || body.status === 'nsfw' || body.status === 'canceled') {
            window.clearInterval(timer);
          }
        },
        () => {
          if (!live) return;
          window.clearInterval(timer);
          setMediaStatus('Higgsfield could not be reached.');
        },
      );
    }, 2000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [requestId]);

  async function selectSkill(id: string) {
    setMessage('');
    try {
      const body = await api<SkillListResponse>('/api/landing-pages/studio/skills', {
        method: 'PUT',
        body: { activeId: id },
      });
      setSkills(body.skills);
      setActiveId(body.activeId);
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : 'That skill could not be selected.');
    }
  }

  async function addSkill(event: FormEvent) {
    event.preventDefault();
    setMessage('');
    try {
      const body = await api<SkillListResponse>('/api/landing-pages/studio/skills', {
        method: 'PUT',
        body: { add: { name: skillName, prompt: skillPrompt }, activeId },
      });
      setSkills(body.skills);
      setActiveId(body.activeId);
      setSkillName('');
      setSkillPrompt('');
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : 'That skill could not be added.');
    }
  }

  async function connect(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const body = await api<HiggsfieldStatus>('/api/landing-pages/studio/higgsfield', {
        method: 'PUT',
        body: { keyId, secret },
      });
      setHiggsfield(body);
      setSecret('');
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : 'Higgsfield could not be connected.');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setMessage('');
    try {
      const body = await api<HiggsfieldStatus>('/api/landing-pages/studio/higgsfield', {
        method: 'DELETE',
      });
      setHiggsfield(body);
      onHeroMedia(null);
      setRequestId(null);
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : 'Higgsfield could not be disconnected.');
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    setBusy(true);
    setMessage('');
    try {
      await api('/api/landing-pages/studio/higgsfield/test', { method: 'POST', body: {} });
      setMessage('Higgsfield accepted the key.');
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : 'Higgsfield could not be reached.');
    } finally {
      setBusy(false);
    }
  }

  async function generate(kind: 'image' | 'video') {
    setBusy(true);
    setMessage('');
    setMediaStatus('');
    try {
      const body = await api<GenerateStart>('/api/landing-pages/studio/higgsfield/generate', {
        method: 'POST',
        body: {
          kind,
          prompt,
          ...(kind === 'video' && stillUrl.current ? { imageUrl: stillUrl.current } : {}),
        },
      });
      setRequestId(body.requestId);
      setMediaStatus(body.status);
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : 'Higgsfield did not start that generation.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-craft" data-testid="studio-craft-panel">
      <section className="studio-panel" aria-labelledby="studio-skills-heading">
        <div className="studio-panel-head">
          <h3 id="studio-skills-heading" className="studio-panel-title">
            Landing skills
          </h3>
          <p className="studio-panel-subtitle">
            The active skill is added to every page this studio generates.
          </p>
        </div>
        <ul className="studio-skill-list">
          {skills.map((skill) => (
            <li key={skill.id}>
              <label>
                <input
                  type="radio"
                  name="landing-skill"
                  checked={skill.id === activeId}
                  onChange={() => void selectSkill(skill.id)}
                />
                <span>{skill.name}</span>
              </label>
              <p>{skill.summary}</p>
            </li>
          ))}
        </ul>
        <form className="studio-skill-add" onSubmit={(event) => void addSkill(event)}>
          <Label htmlFor="studio-skill-name">New skill</Label>
          <Input
            id="studio-skill-name"
            value={skillName}
            onChange={(event) => setSkillName(event.target.value)}
            placeholder="Name"
          />
          <textarea
            id="studio-skill-prompt"
            value={skillPrompt}
            onChange={(event) => setSkillPrompt(event.target.value)}
            placeholder="How should this skill shape the page?"
            aria-label="Skill prompt"
          />
          <Button type="submit" variant="secondary">
            Add skill
          </Button>
        </form>
      </section>

      <section className="studio-panel" aria-labelledby="studio-higgsfield-heading">
        <div className="studio-panel-head">
          <h3 id="studio-higgsfield-heading" className="studio-panel-title">
            Higgsfield
          </h3>
          <p className="studio-panel-subtitle">
            {higgsfield.connected
              ? `Connected${higgsfield.source === 'env' ? ' from the server' : ''}.`
              : 'Connect Higgsfield to generate cinematic heroes'}
          </p>
        </div>
        {higgsfield.connected ? (
          <div className="studio-higgsfield-actions">
            <p>{higgsfield.keyId}</p>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void testConnection()}>
              Test
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void disconnect()}>
              Disconnect
            </Button>
          </div>
        ) : (
          <form onSubmit={(event) => void connect(event)}>
            <Label htmlFor="higgsfield-key-id">Key ID</Label>
            <Input
              id="higgsfield-key-id"
              value={keyId}
              autoComplete="off"
              onChange={(event) => setKeyId(event.target.value)}
            />
            <Label htmlFor="higgsfield-secret">Secret</Label>
            <Input
              id="higgsfield-secret"
              type="password"
              value={secret}
              autoComplete="off"
              onChange={(event) => setSecret(event.target.value)}
            />
            <Button type="submit" disabled={busy}>
              Connect
            </Button>
          </form>
        )}
        <Label htmlFor="higgsfield-prompt">Hero prompt</Label>
        <textarea
          id="higgsfield-prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
        <div className="studio-higgsfield-actions">
          <Button type="button" disabled={busy || !higgsfield.connected} onClick={() => void generate('image')}>
            Generate a still
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busy || !higgsfield.connected}
            onClick={() => void generate('video')}
            title="Uses the latest still"
          >
            Generate a clip
          </Button>
        </div>
        {mediaStatus ? <p role="status">{mediaStatus}</p> : null}
      </section>
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
