import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import { invalidateAdmin } from './admin';
import {
  MultipartUpload,
  validateFile,
  type UploadKind,
  type UploadProgress,
  type UploadResult,
  type UploadState,
} from './multipart';

export interface UploadItem {
  id: string;
  file: File;
  state: UploadState | 'queued' | 'rejected';
  progress: UploadProgress | null;
  error?: string;
  result?: UploadResult;
}

/** At most this many files send at once (each already sends three parts at a time). */
const MAX_ACTIVE_FILES = 2;

/**
 * The state of a list of uploads: add files (invalid ones are listed with the reason), start them two at a time,
 * pause, resume, cancel and retry. `onDone` runs after each file is on the server.
 */
export function useUploads(options: {
  kind: UploadKind;
  videoId?: string | undefined;
  onDone?: ((result: UploadResult, file: File) => void) | undefined;
}) {
  const { kind, videoId } = options;
  const client = useQueryClient();
  const [items, setItems] = useState<UploadItem[]>([]);
  const uploads = useRef(new Map<string, MultipartUpload>());
  const started = useRef(new Set<string>());
  const onDone = useRef(options.onDone);
  useEffect(() => {
    onDone.current = options.onDone;
  });
  const counter = useRef(0);

  const patch = useCallback((id: string, change: Partial<UploadItem>) => {
    setItems((all) => all.map((i) => (i.id === id ? { ...i, ...change } : i)));
  }, []);

  const run = useCallback(
    (item: UploadItem) => {
      started.current.add(item.id);
      const upload = new MultipartUpload({
        file: item.file,
        kind,
        videoId,
        onProgress: (progress) => patch(item.id, { state: progress.state, progress }),
      });
      uploads.current.set(item.id, upload);
      upload.start().then(
        (result) => {
          patch(item.id, { state: 'done', result });
          void invalidateAdmin(client);
          onDone.current?.(result, item.file);
        },
        (err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          patch(item.id, {
            state: 'error',
            error:
              err instanceof ApiError ? err.message : 'The upload stopped. Try again to continue.',
          });
        },
      );
    },
    [client, kind, videoId, patch],
  );

  // Start queued files while fewer than the limit are running.
  useEffect(() => {
    const running = items.filter((i) =>
      ['starting', 'uploading', 'paused', 'completing'].includes(i.state),
    ).length;
    let room = MAX_ACTIVE_FILES - running;
    for (const item of items) {
      if (room <= 0) break;
      if (item.state === 'queued' && !started.current.has(item.id)) {
        room -= 1;
        run(item);
      }
    }
  }, [items, run]);

  const add = useCallback(
    (files: readonly File[]) => {
      setItems((all) => [
        ...all,
        ...files.map((file): UploadItem => {
          counter.current += 1;
          const id = `u${counter.current}`;
          const problem = validateFile(file, kind);
          return problem
            ? { id, file, state: 'rejected', progress: null, error: problem }
            : { id, file, state: 'queued', progress: null };
        }),
      ]);
    },
    [kind],
  );

  const forget = (id: string) => {
    uploads.current.delete(id);
    started.current.delete(id);
    setItems((all) => all.filter((i) => i.id !== id));
  };

  return {
    items,
    add,
    pause: (id: string) => uploads.current.get(id)?.pause(),
    resume: (id: string) => uploads.current.get(id)?.resume(),
    cancel: (id: string) => {
      const upload = uploads.current.get(id);
      if (upload) void upload.cancel();
      forget(id);
    },
    retry: (id: string) => {
      const item = items.find((i) => i.id === id);
      if (!item) return;
      started.current.delete(id);
      uploads.current.delete(id);
      patch(id, { state: 'queued', error: '' });
    },
    dismiss: forget,
  };
}
