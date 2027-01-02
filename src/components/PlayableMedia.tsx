import type { AnchorHTMLAttributes, ImgHTMLAttributes, VideoHTMLAttributes } from 'react';
import { buildMediaDownloadUrl } from '../lib/api.ts';
import { usePlayableMediaUrl } from '../lib/usePlayableMediaUrl.ts';

interface PlayableVideoProps extends Omit<VideoHTMLAttributes<HTMLVideoElement>, 'src'> {
  src: string;
}

export function PlayableVideo({ src, ...rest }: PlayableVideoProps) {
  const playableUrl = usePlayableMediaUrl(src);
  return <video src={playableUrl} {...rest} />;
}

interface PlayableImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string;
}

export function PlayableImage({ src, ...rest }: PlayableImageProps) {
  const playableUrl = usePlayableMediaUrl(src);
  return <img src={playableUrl} {...rest} />;
}

interface PlayableOpenLinkProps
  extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  mediaUrl: string;
}

export function PlayableOpenLink({ mediaUrl, ...rest }: PlayableOpenLinkProps) {
  const playableUrl = usePlayableMediaUrl(mediaUrl);
  const href =
    mediaUrl.startsWith('data:') || mediaUrl.startsWith('blob:')
      ? playableUrl
      : buildMediaDownloadUrl(playableUrl);
  return <a href={href} target="_blank" rel="noopener noreferrer" {...rest} />;
}
