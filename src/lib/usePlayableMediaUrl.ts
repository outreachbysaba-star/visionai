import { useEffect, useState } from 'react';
import { dataUrlToBlob } from './api.ts';

/**
 * Converts large inline `data:` media URLs (e.g., `data:video/mp4;base64,...`) into
 * lightweight browser `blob:` Object URLs so desktop and mobile `<video>`, `<audio>`,
 * `<img>`, and "Open File" links render, seek, and open smoothly without hitting
 * browser limits on giant `data:` URIs.
 */
export function usePlayableMediaUrl(mediaUrl: string | undefined): string {
  const [objectUrl, setObjectUrl] = useState<string>('');

  useEffect(() => {
    if (!mediaUrl || !mediaUrl.startsWith('data:')) {
      setObjectUrl('');
      return;
    }

    let created = '';
    try {
      const blob = dataUrlToBlob(mediaUrl);
      created = URL.createObjectURL(blob);
      setObjectUrl(created);
    } catch {
      setObjectUrl('');
    }

    return () => {
      if (created) {
        URL.revokeObjectURL(created);
      }
    };
  }, [mediaUrl]);

  if (!mediaUrl) return '';
  if (mediaUrl.startsWith('data:')) {
    return objectUrl || mediaUrl;
  }
  return mediaUrl;
}
