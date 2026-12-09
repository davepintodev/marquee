import type { components, operations } from "./schema";

type Schemas = components["schemas"];

export type Badge = Schemas["Badge"];
export type BadgeState = Schemas["BadgeState"];
export type TitleSummary = Schemas["TitleSummary"];
export type Title = Schemas["Title"];
export type MonitorChoice = Schemas["MonitorChoice"];
export type Wall = Schemas["Wall"];
export type Explore = Schemas["Explore"];
export type ExploreShelf = Schemas["ExploreShelf"];
export type DiscoverPage = Schemas["DiscoverPage"];
export type DiscoverGenre = Schemas["DiscoverGenre"];
export type DiscoverQuery = NonNullable<
  operations["discoverTitles"]["parameters"]["query"]
>;
export type TitleAbout = Schemas["TitleAbout"];
export type TitleSubtitles = Schemas["TitleSubtitles"];
export type SubtitleFile = Schemas["SubtitleFile"];
export type SubtitleState = Schemas["SubtitleState"];
export type Rating = Schemas["Rating"];
export type CastMember = Schemas["CastMember"];
export type Person = Schemas["Person"];
export type PersonCredit = Schemas["PersonCredit"];
export type Release = Schemas["Release"];
export type MediaFile = Schemas["MediaFile"];
export type Profiles = Schemas["Profiles"];
export type Profile = Schemas["Profile"];
export type ProfileFields = Schemas["ProfileFields"];
export type ProfileFailure = NonNullable<
  Schemas["ProfileError"]["failures"]
>[number];
export type Releases = Schemas["Releases"];
export type Download = Schemas["Download"];
export type DownloadState = Schemas["DownloadState"];
export type DownloadsEvent = Schemas["DownloadsEvent"];
export interface DownloadQueue {
  downloads: Download[];
  paused: boolean;
}
export type HistoryEntry = Schemas["HistoryEntry"];
export type ProgressEvent = Schemas["ProgressEvent"];
export type Health = Schemas["Health"];
export type Setting = Schemas["Setting"];
export type SettingFailure = Schemas["SettingFailure"];
export type SettingsPatch = Schemas["SettingsPatch"];
export type SettingsSaved = Schemas["SettingsSaved"];
export type LibraryRescan = Schemas["LibraryRescan"];
export type Episode = Schemas["Episode"];
export type Season = Schemas["Season"];
export type FailureReason = Schemas["FailureReason"];
export type TitleEvent = Schemas["TitleEvent"];

export type LiveEvent =
  | { type: "progress"; data: ProgressEvent }
  | { type: "title"; data: TitleEvent }
  | { type: "downloads"; data: DownloadsEvent }
  // The stream dropped and came back; events in between were lost.
  | { type: "reconnected" };
