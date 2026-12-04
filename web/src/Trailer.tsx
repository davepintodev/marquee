import { useState } from "react";
import type { Api } from "./api/client";
import { Art } from "./Art";
import { IconPlay } from "./icons";

const embedUrl = (key: string) =>
  `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&rel=0`;

function Player({ title, videoKey }: { title: string; videoKey: string }) {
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

// Nothing is requested from YouTube until the poster is clicked.
export function TrailerEmbed({
  api,
  title,
  year,
  backdropPath,
  videoKey,
}: {
  api: Api;
  title: string;
  year: number;
  backdropPath: string;
  videoKey: string;
}) {
  const [playing, setPlaying] = useState(false);
  return (
    <div className="ts-embed">
      {playing ? (
        <Player title={title} videoKey={videoKey} />
      ) : (
        <button
          type="button"
          className="ts-embed-play"
          aria-label={`Play trailer: ${title}`}
          onClick={() => setPlaying(true)}
        >
          <Art src={api.imageUrl(backdropPath)} title="" year={year} />
          <span className="ts-embed-icon" aria-hidden="true">
            <IconPlay />
          </span>
        </button>
      )}
    </div>
  );
}
