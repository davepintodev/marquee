export const DESCRIPTIONS: Record<string, string> = {
  aiostreams_manifest_url: "Where releases are searched for.",
  tmdb_key: "Looks up titles, posters and episode lists.",
  omdb_key: "Adds IMDb and Rotten Tomatoes marks to a title page.",
  jellyfin_url: "Your Jellyfin server, refreshed when a file arrives.",
  jellyfin_key: "The key used to ask Jellyfin to refresh.",
  subfit_url: "The subtitle service that adds subtitles to what is downloaded.",
  subfit_token: "Lets subfit look up what each file is.",
  torbox_api_key:
    "Turns on the TorBox fallback for releases that are not cached.",
  torbox_max_active: "How many uncached releases TorBox may fetch at once.",
  torbox_stall_timeout:
    "Give up on a torrent whose progress has not moved for this long.",
  torbox_max_lifetime:
    "Give up on a torrent that is still not ready after this long.",
  torbox_delete_on_complete:
    "Remove the torrent from TorBox once its file is in the library.",
  rescan_interval:
    "How often the library folders are checked for new files; 0 means never.",
  dry_run: "Search and choose, but download nothing.",
  default_movie_profile: "The quality profile a movie gets when it names none.",
  default_series_profile:
    "The quality profile a series gets when it names none.",
  movies_path: "Where finished movies are moved to.",
  series_path: "Where finished series are moved to.",
  temp_path: "Where downloads land before the move into the library.",
  listen: "The address this server listens on.",
  data_dir: "Where the database lives.",
  api_token: "When set, each browser asks for it once.",
};

export const envName = (key: string) => `MARQUEE_${key.toUpperCase()}`;
