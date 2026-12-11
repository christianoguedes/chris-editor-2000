/**
 * "This project needs a newer ChrisCut": the button that takes the person to the
 * releases page. Shown wherever a project fails to open with the
 * "project_too_new" code (the editor's message bar, the Google Drive import).
 * A link with target=_blank: the browser opens a tab, the desktop app the
 * default browser (setWindowOpenHandler).
 */
import { APP_RELEASES_URL } from "../../../src/schema/doc-version.js";
import { t } from "../../../src/i18n/index.js";
import { h } from "./dom.js";

export const PROJECT_TOO_NEW = "project_too_new";

export function updateButton(): HTMLElement {
  return h("a", { class: "btn sm primary update-app", href: APP_RELEASES_URL, target: "_blank", rel: "noreferrer" }, t("docVersion.download"));
}

/** A message followed by the update button. */
export function updateRequiredView(message: string, cls = "update-required"): HTMLElement {
  return h("div", { class: cls }, h("p", {}, message), updateButton());
}
