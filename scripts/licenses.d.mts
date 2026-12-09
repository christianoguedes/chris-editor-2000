// Types of scripts/licenses.mjs (imported by the tests).
import type { LicenseItem, LicensesView } from "../src/server/types.js";

export function npmPackages(root?: string): (LicenseItem & { texts: string[] })[];
export function components(root?: string, packages?: (LicenseItem & { texts: string[] })[]): (LicenseItem & { texts: string[] })[];
export function generate(opts?: { root?: string; outDir?: string }): LicensesView;
