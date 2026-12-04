const embedUrl = (key: string) =>
  `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&rel=0`;

// Mounted only once the trailer is asked for, so nothing is requested from YouTube before the click.
export function TrailerPlayer({
  title,
  videoKey,
}: {
  title: string;
  videoKey: string;
}) {
  return (
    <iframe
      title={`Trailer: ${title}`}
      src={embedUrl(videoKey)}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}
