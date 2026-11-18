import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Playlist } from '@/components/viewer/Playlist';
import { PrivacyNoticeFull, PrivacyNoticeShort } from '@/components/viewer/PrivacyNotice';
import { UpNext } from '@/components/viewer/UpNext';
import type { ReelItem } from '@/lib/viewer';

const item = (videoId: string, title: string, available = true): ReelItem => ({
  videoId,
  title,
  durationMs: available ? 125_000 : null,
  posterUrl: null,
  chapters: [],
  available,
});

describe('UpNext', () => {
  afterEach(() => vi.useRealTimers());

  it('plays the next video after five seconds, once', () => {
    vi.useFakeTimers();
    const onPlay = vi.fn();
    render(<UpNext next={item('b', 'Second')} onPlay={onPlay} onCancel={() => {}} />);
    act(() => vi.advanceTimersByTime(4_000));
    expect(onPlay).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(3_000));
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('moves focus to Cancel and gives it back to where it was when it goes away', async () => {
    const user = userEvent.setup();
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button onClick={() => setOpen(true)}>Replay</button>
          {open ? (
            <UpNext next={item('b', 'Second')} onPlay={() => {}} onCancel={() => setOpen(false)} />
          ) : null}
        </div>
      );
    }
    render(<Host />);
    const replay = screen.getByRole('button', { name: 'Replay' });
    await user.click(replay);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(replay).toHaveFocus();
  });

  it('Cancel and Play now are buttons that do what they say', async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn();
    const onCancel = vi.fn();
    render(<UpNext next={item('b', 'Second')} onPlay={onPlay} onCancel={onCancel} />);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Play now' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
  });
});

describe('Playlist', () => {
  const items = [item('a', 'First'), item('b', 'Second', false), item('c', 'Third')];

  it('marks the current video, greys an unavailable one and only lets available ones be chosen', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <Playlist
        title="Board screening"
        items={items}
        currentId="a"
        watched={{ c: { ratio: 1, done: true } }}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByText('3 videos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /First/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: /First/ })).toHaveTextContent('2:05');
    const gone = screen.getByRole('button', { name: /Second/ });
    expect(gone).toBeDisabled();
    expect(gone).toHaveTextContent('No longer available');
    expect(screen.getByRole('button', { name: /Third/ })).toHaveTextContent('Watched');

    await user.click(gone);
    expect(onSelect).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Third/ }));
    expect(onSelect).toHaveBeenCalledWith('c');
  });
});

describe('privacy notice', () => {
  it('describes only what Vision records: no browser type, but the invited/forwarded record and the sender notice', () => {
    const { container } = render(<PrivacyNoticeFull contact="privacy@mantu.com" />);
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/browser type/i);
    expect(text).toMatch(/invited directly or opened a link that was forwarded/);
    expect(text).toMatch(/the person who shared it is told/);
    expect(text).toMatch(/You can withdraw that permission at any time/);
    expect(text).toMatch(/we erase the viewing activity already stored for you on that screening/);
    expect(text).toMatch(/how far you get/);
    expect(text).not.toMatch(/when you were last here/);
    expect(text).toMatch(/last visit time, kept with the access and sign-in data/);
    expect(text).toMatch(/It updates on each sign-in and, if you allow tracking, while you watch/);
    expect(text).toMatch(/we replace your last visit time with the time you said no/);
    expect(text).not.toMatch(/time of your choice/);
    expect(text).not.toMatch(/is kept if you decline or withdraw/);
    expect(text).toMatch(/a one-way hash of the viewer id/);
    expect(text).toMatch(/without your email address or the viewer id/);
  });

  it('names our sign-in provider for the sign-in step, its log, and its cookie', () => {
    const { container } = render(<PrivacyNoticeFull contact="privacy@mantu.com" />);
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toMatch(/our sign-in provider also sees your email address/);
    expect(text).toMatch(/Our sign-in provider keeps its own sign-in log/);
    expect(text).toMatch(/Three cookies, all strictly necessary/);
    expect(text).toMatch(/as long as our sign-in provider is configured to keep it/);
    expect(text).not.toMatch(/cloudflare/i);
    expect(text).not.toMatch(/30 minutes/);
  });

  it('the short version names the forwarded-link record and notification too', () => {
    const { container } = render(<PrivacyNoticeShort sender="Ann" fullHref="/privacy" />);
    expect(container.textContent).toMatch(/forwarded link \(the sender is told/);
    expect(container.textContent).not.toMatch(/browser/i);
  });

  it('the short version says what you watch is kept only after you allow it', () => {
    const { container } = render(<PrivacyNoticeShort sender="Ann" fullHref="/privacy" />);
    expect(container.textContent).toMatch(/what you watch is kept only after you allow it/);
  });
});
