/**
 * Remotion install and license routes, shared by the editor's server and the
 * first-run setup (onboarding):
 *
 *   GET    /api/remotion            status (installed, download progress, license kind; never the key)
 *   POST   /api/remotion/install    { license: "free" } | { license: "company", key }: saves the license, downloads Remotion
 *   PUT    /api/remotion/license    the same body: changes the license
 *   DELETE /api/remotion            removes Remotion and the license
 */
import type { Express, NextFunction, Request, Response } from "express";
import { setRemotionKit, setRemotionLicense } from "../core/remotion.js";
import { t } from "../i18n/index.js";
import type { RemotionKit } from "./remotion-kit.js";
import type { UserSettings } from "./settings.js";
import type { RemotionStatus } from "./types.js";

/** Points the compiler at the installed kit (else CHRISCUT_REMOTION_KIT: tests, development) and the renders at the license. */
export function applyRemotion(kit: RemotionKit, settings: UserSettings): void {
  setRemotionKit(kit.root() ?? (process.env.CHRISCUT_REMOTION_KIT || null));
  const l = settings.remotionLicense;
  setRemotionLicense(l?.kind === "company" ? l.key! : l?.kind === "free" ? "free-license" : null);
}

export function registerRemotionRoutes(app: Express, o: { kit: RemotionKit; settings: UserSettings; onInstalled?: () => Promise<void> }): void {
  const { kit, settings } = o;
  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => void fn(req, res).catch(next);
  const status = async (): Promise<RemotionStatus> => ({ ...(await kit.status()), license: settings.remotionLicense?.kind ?? null });
  const license = async (req: Request, res: Response): Promise<boolean> => {
    const kind = req.body?.license;
    if (kind !== "free" && kind !== "company") {
      res.status(400).json({ error: t("remotionKit.needLicense") });
      return false;
    }
    try {
      await settings.setRemotionLicense(kind === "company" ? { kind, key: String(req.body?.key ?? "") } : { kind });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
      return false;
    }
    applyRemotion(kit, settings);
    return true;
  };
  app.get("/api/remotion", wrap(async (_req, res) => res.json(await status())));
  app.post(
    "/api/remotion/install",
    wrap(async (req, res) => {
      if (!(await license(req, res))) return;
      await kit.install();
      applyRemotion(kit, settings);
      await o.onInstalled?.();
      res.json(await status());
    }),
  );
  app.put(
    "/api/remotion/license",
    wrap(async (req, res) => {
      if (await license(req, res)) res.json(await status());
    }),
  );
  app.delete(
    "/api/remotion",
    wrap(async (_req, res) => {
      await kit.uninstall();
      await settings.setRemotionLicense(null);
      applyRemotion(kit, settings);
      res.json(await status());
    }),
  );
}
