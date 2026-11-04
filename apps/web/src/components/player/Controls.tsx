import {
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { ChaptersMenu, chapterAt, chapterTicks, type Chapter } from './Chapters';
import { Menu } from './Menu';
import { Slider } from './Slider';
import { formatClock } from './time';
import type { QualityLevel } from './use-player-engine';
import type { VideoState } from './use-video-state';

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const SEEK_STEP_S = 5;
export const VOLUME_STEP = 0.05;

function IconButton({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex size-11 items-center justify-center rounded-full text-white transition-colors duration-150 hover:bg-white/15 motion-reduce:transition-none [&_svg]:size-5',
        className,
      )}
      {...props}
    />
  );
}

export interface ControlsProps {
  state: VideoState;
  chapters: readonly Chapter[];
  levels: readonly QualityLevel[];
  /** The level chosen by the viewer: -1 is Auto. */
  chosenLevel: number;
  activeLevel: number;
  fullscreen: boolean;
  onTogglePlay: () => void;
  onSeek: (seconds: number) => void;
  onVolume: (volume: number) => void;
  onToggleMute: () => void;
  onRate: (rate: number) => void;
  onQuality: (level: number) => void;
  onFullscreen: () => void;
  onMenuOpenChange: (open: boolean) => void;
}

/** The control bar: seek bar with buffered and chapter marks, then play, volume, time, and the menus. */
export function Controls({
  state,
  chapters,
  levels,
  chosenLevel,
  activeLevel,
  fullscreen,
  onTogglePlay,
  onSeek,
  onVolume,
  onToggleMute,
  onRate,
  onQuality,
  onFullscreen,
  onMenuOpenChange,
}: ControlsProps) {
  const { time, duration, bufferedEnd, paused, ended, volume, muted, rate } = state;
  const ticks = chapterTicks(chapters, duration * 1000);
  const chapter = chapterAt(chapters, time * 1000);
  const shownVolume = muted ? 0 : volume;
  const VolumeIcon = shownVolume === 0 ? VolumeX : shownVolume < 0.5 ? Volume1 : Volume2;
  const activeHeight = levels.find((l) => l.index === activeLevel)?.height;

  return (
    <div className="absolute inset-x-0 bottom-0 z-20 bg-linear-to-t from-black/85 via-black/45 to-transparent px-3 pb-2 pt-12 sm:px-4">
      <Slider
        label="Seek"
        value={Math.min(time, duration)}
        max={duration}
        step={SEEK_STEP_S}
        bigStep={10}
        valueText={`${formatClock(time)} of ${formatClock(duration)}`}
        onCommit={onSeek}
      >
        {({ hover }) => (
          <>
            <div
              aria-hidden="true"
              className="absolute inset-y-0 left-0 rounded-full bg-white/40"
              style={{
                width: `${duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0}%`,
              }}
            />
            {ticks.map((t) => (
              <div
                key={t}
                aria-hidden="true"
                data-testid="chapter-tick"
                className="absolute -inset-y-px z-[2] w-0.5 -translate-x-1/2 bg-[#17121a]"
                style={{ left: `${t * 100}%` }}
              />
            ))}
            {hover !== null && duration > 0 ? (
              <div
                aria-hidden="true"
                className="absolute bottom-5 z-[4] -translate-x-1/2 whitespace-nowrap rounded-full bg-[#17121a]/95 px-3 py-1 text-xs font-medium tabular-nums text-white"
                style={{ left: `${Math.min(0.94, Math.max(0.06, hover)) * 100}%` }}
              >
                {formatClock(hover * duration)}
                {chapterAt(chapters, hover * duration * 1000)
                  ? ` · ${chapterAt(chapters, hover * duration * 1000)?.title}`
                  : ''}
              </div>
            ) : null}
          </>
        )}
      </Slider>

      <div className="flex items-center gap-0.5">
        <IconButton
          aria-label={ended ? 'Replay' : paused ? 'Play' : 'Pause'}
          onClick={onTogglePlay}
        >
          {ended ? (
            <RotateCcw aria-hidden="true" />
          ) : paused ? (
            <Play aria-hidden="true" />
          ) : (
            <Pause aria-hidden="true" />
          )}
        </IconButton>

        <IconButton aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'} onClick={onToggleMute}>
          <VolumeIcon aria-hidden="true" />
        </IconButton>
        <div className="hidden w-20 px-1 sm:block">
          <Slider
            label="Volume"
            value={shownVolume}
            max={1}
            step={VOLUME_STEP}
            bigStep={0.25}
            verticalKeys
            live
            valueText={muted ? 'Muted' : `${Math.round(volume * 100)}%`}
            onCommit={onVolume}
          />
        </div>

        <span aria-hidden="true" className="ml-2 whitespace-nowrap text-sm tabular-nums text-white">
          {formatClock(time)} / {formatClock(duration)}
        </span>
        {chapter ? (
          <span
            aria-hidden="true"
            className="ml-3 hidden min-w-0 truncate text-sm text-white/70 md:block"
          >
            {chapter.title}
          </span>
        ) : null}

        <div className="flex-1" />

        {chapters.length > 0 ? (
          <ChaptersMenu
            chapters={chapters}
            positionMs={time * 1000}
            onSeek={(ms) => onSeek(ms / 1000)}
            onOpenChange={onMenuOpenChange}
          />
        ) : null}
        <Menu
          label="Playback speed"
          icon="speed"
          triggerText={`${rate}×`}
          onOpenChange={onMenuOpenChange}
          items={SPEEDS.map((r) => ({
            key: String(r),
            label: r === 1 ? 'Normal' : `${r}×`,
            checked: r === rate,
            onSelect: () => onRate(r),
          }))}
        />
        {levels.length > 0 ? (
          <Menu
            label="Quality"
            icon="quality"
            onOpenChange={onMenuOpenChange}
            items={[
              {
                key: 'auto',
                label: 'Auto',
                ...(chosenLevel === -1 && activeHeight ? { detail: `${activeHeight}p` } : {}),
                checked: chosenLevel === -1,
                onSelect: () => onQuality(-1),
              },
              ...[...levels]
                .sort((a, b) => b.height - a.height)
                .map((l) => ({
                  key: String(l.index),
                  label: `${l.height}p`,
                  checked: chosenLevel === l.index,
                  onSelect: () => onQuality(l.index),
                })),
            ]}
          />
        ) : null}
        <IconButton
          aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          onClick={onFullscreen}
        >
          {fullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
        </IconButton>
      </div>
    </div>
  );
}
