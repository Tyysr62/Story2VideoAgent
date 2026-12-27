import { useEffect, useState } from 'react';

// Read local metadata once per preview, with at most three outstanding reads.
// A missing or unsupported file falls back to its frame instead of stalling playback.
export function useClipLengths(urls: (string | undefined)[]) {
  const key = JSON.stringify(urls);
  const [loaded, setLoaded] = useState<{ key: string; values: Map<string, number> }>();
  useEffect(() => {
    const queue = [...new Set(urls.filter((url): url is string => !!url))];
    const values = new Map<string, number>();
    const abort = new AbortController();
    async function worker() {
      while (queue.length && !abort.signal.aborted) {
        const url = queue.shift()!;
        const seconds = await new Promise<number>(resolve => {
          const video = document.createElement('video');
          const timeout = window.setTimeout(cancel, 8000);
          function cancel() { finish(0); }
          function finish(value: number) {
            clearTimeout(timeout);
            abort.signal.removeEventListener('abort', cancel);
            video.onloadedmetadata = video.onerror = null;
            video.removeAttribute('src');
            video.load();
            resolve(value);
          }
          abort.signal.addEventListener('abort', cancel);
          video.onloadedmetadata = () => finish(Number.isFinite(video.duration) ? video.duration : 0);
          video.onerror = cancel;
          video.preload = 'metadata';
          video.src = url;
        });
        if (seconds > 0) values.set(url, seconds);
      }
    }
    void Promise.all([worker(), worker(), worker()]).then(() => {
      if (!abort.signal.aborted) setLoaded({ key, values });
    });
    return () => abort.abort();
  }, [key]);
  return loaded?.key === key ? loaded.values : undefined;
}
