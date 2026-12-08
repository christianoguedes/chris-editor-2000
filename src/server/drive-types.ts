/** Google Drive shapes exchanged between the server and the browser UI. No Node imports. */

/** GET /api/drive/status. Tokens never leave the server. */
export interface DriveStatus {
  /** An OAuth client (ID + secret) is available. */
  configured: boolean;
  connected: boolean;
  email?: string;
  /** Where the OAuth client comes from: Configurações, environment variables or the installer's build. */
  source?: "settings" | "env" | "build";
  /** The client ID typed in Configurações (not secret). */
  clientId?: string;
  /** Last characters of the client secret saved in Configurações, e.g. "…a1B2". */
  clientSecretHint?: string;
  /** The Google Picker can be used (API key and app id configured). */
  picker: boolean;
  appId?: string;
  pickerApiKeyHint?: string;
  /** The consent page is open, waiting for the user. */
  pending: boolean;
  /** Last failure (expired connection, consent denied…), cleared on success. */
  error?: string;
}

/**
 * A folder of the folder browser: "app" (the "chris-editor" folder the app
 * creates in Meu Drive) or a folder id. With the drive.file scope the app only
 * sees what it created or what the user picked with the Google Picker.
 */
export type DriveFolderRef = string;

export interface DriveItem {
  id: string;
  name: string;
  kind: "folder" | "file";
  size?: number;
  modifiedTime?: string;
  mimeType: string;
}

export interface DriveListing {
  folder: DriveFolderRef;
  /** Breadcrumb from the top place to `folder`. */
  path: { id: DriveFolderRef; name: string }[];
  items: DriveItem[];
  nextPageToken?: string;
  /** Files can be created here. */
  writable: boolean;
}

/** A project the app can see in Drive (GET /api/drive/projects). */
export interface DriveProject {
  kind: "folder" | "zip";
  /** The project file (folder) or the .zip. */
  fileId: string;
  /** Folder holding the project file (kind "folder"). */
  folderId?: string;
  /** Name of the project file inside the folder. */
  projectFile?: string;
  name: string;
  modifiedTime?: string;
  size?: number;
}

/** What the user chose in the Google Picker. */
export interface DrivePickedDoc {
  id: string;
  name: string;
  mimeType: string;
  parentId?: string;
}

/** GET /api/drive/picker/:session: still open, canceled or picked. */
export type DrivePickerState = { state: "waiting" } | { state: "canceled" } | { state: "picked"; docs: DrivePickedDoc[] };

/** GET /api/drive/inspect: what importing a Drive folder would bring. */
export interface DriveInspect {
  id: string;
  name: string;
  /** Project files found (.chris or project.json), shallowest first; `rel` uses "/". */
  projects: { id: string; rel: string }[];
  /** Exported projects as .zip (top level and one level down). */
  zips: { id: string; rel: string; size: number }[];
  files: number;
  bytes: number;
  /** Google Docs/Sheets/Slides files and shortcuts, which are not downloaded. */
  skipped: string[];
  /** Local folder suggested for the download. */
  defaultDest: string;
}

/** Result of an import job (type "drive"). */
export interface DriveImportResult {
  dir: string;
  /** The project file to open. */
  project: string;
  files: number;
  bytes: number;
  warnings: string[];
}

/** Added to the export result when the export went to Google Drive. */
export interface DriveUploadResult {
  id: string;
  name: string;
  kind: "folder" | "file";
  url: string;
  files: number;
  bytes: number;
}

export const isProjectFileName = (name: string) => /\.chris$/i.test(name) || name.toLowerCase() === "project.json";
