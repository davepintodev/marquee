import type { MovieFile, SubtitleFile } from "./api/types";
import { subtitleLabel } from "./Subtitles";
import { ago, bytesOf, tagWord } from "./words";

interface Props {
  file: MovieFile;
  subtitle?: SubtitleFile;
  // Absent once the releases are showing, so the search is not offered twice.
  onSearch?: () => void;
}

export function OnDisk({ file, subtitle, onSearch }: Props) {
  const quality = [file.resolution, file.quality].filter(Boolean).join(" ");
  return (
    <div className="od" role="group" aria-label="File on disk">
      <div className="od-top">
        <p className="od-state">
          <i aria-hidden="true" />
          On disk
        </p>
        {onSearch && (
          <button type="button" className="ul-link" onClick={onSearch}>
            Search releases
          </button>
        )}
      </div>
      <p className="od-name">{file.name}</p>
      <dl className="ts-factlist od-facts">
        {quality && (
          <div>
            <dt>Quality</dt>
            <dd>{quality}</dd>
          </div>
        )}
        {file.tags && file.tags.length > 0 && (
          <div>
            <dt>Format</dt>
            <dd className="rl-tags od-tags">
              {file.tags.map((t) => (
                <span key={t} className="rl-tag">
                  {tagWord(t)}
                </span>
              ))}
            </dd>
          </div>
        )}
        <div>
          <dt>Size</dt>
          <dd>{bytesOf(file.sizeBytes)}</dd>
        </div>
        {subtitle && (
          <div>
            <dt>Subtitles</dt>
            <dd
              className="od-sub"
              data-sub={subtitle.state}
              title={subtitle.reason || undefined}
            >
              {subtitleLabel(subtitle)}
            </dd>
          </div>
        )}
        {file.importedAt && (
          <div>
            <dt>Imported</dt>
            <dd>
              <time
                dateTime={file.importedAt}
                title={new Date(file.importedAt).toLocaleString()}
              >
                {ago(file.importedAt)}
              </time>
            </dd>
          </div>
        )}
        {file.release && (
          <div className="od-release">
            <dt>Release</dt>
            <dd>{file.release}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}
