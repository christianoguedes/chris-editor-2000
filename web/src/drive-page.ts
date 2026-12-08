/**
 * drive.html: "Abrir do Google Drive…" from the desktop app's start screen,
 * served by a small Drive-only server (no project open yet). The downloaded
 * project opens like "Abrir projeto".
 */
import { desktop } from "./desktop.js";
import { openDriveImport } from "./ui/drive.js";

const message = (text: string, kind: "error" | "warn" | "info" = "info") => {
  if (kind !== "info") alert(text);
};
const back = () => void (desktop?.showStart ? desktop.showStart() : history.back());

function run(): void {
  void openDriveImport({
    message,
    open: async (file) => {
      if (desktop?.openRecent) await desktop.openRecent(file);
    },
  });
}

document.getElementById("again")!.onclick = run;
document.getElementById("back")!.onclick = back;
run();
