/**
 * Graphics card (GPU) or processor (CPU) for video encoding.
 *
 * The user's choice ("gpu" by default: the graphics card when this computer
 * has a usable one, else the processor) is set by the server from the user
 * settings. Which hardware H.264 encoder works is found once per process
 * with a real one-frame test encode of each candidate (an encoder listed by
 * `ffmpeg -encoders` may still have no device or driver behind it).
 *
 * A hardware encode that fails at run time is done again with libx264, with
 * a warning: the GPU never makes a render fail.
 *
 * Tests replace the probe (setEncoderProbe): no GPU needed.
 */
import { ENCODER_LABEL, h264OutputArgs, hwCandidates, type H264Encoder, type HwEncoder } from "./encoders.js";
import { ffmpegPath, run } from "./ffmpeg.js";
import { t } from "../i18n/index.js";

export type Acceleration = "gpu" | "cpu";

export function isAcceleration(v: unknown): v is Acceleration {
  return v === "gpu" || v === "cpu";
}

let preference: Acceleration = "gpu";
/** The user's choice (Configurações › Desempenho). */
export function setAcceleration(a: Acceleration): void {
  preference = a;
}
export function getAcceleration(): Acceleration {
  return preference;
}

/** True when `enc` encodes a frame on this computer. */
export type EncoderProbe = (enc: HwEncoder) => Promise<boolean>;

/** One-frame test encode with the same options the renders use. */
export const ffmpegEncoderProbe: EncoderProbe = async (enc) => {
  try {
    await run(
      ffmpegPath(),
      [
        "-hide_banner", "-nostdin", "-loglevel", "error",
        "-f", "lavfi", "-i", "color=c=gray:s=320x240:r=30:d=1",
        "-frames:v", "1",
        ...h264OutputArgs(enc, { crf: 23, preset: "medium" }),
        "-f", "null", "-",
      ],
      { signal: AbortSignal.timeout(20_000) },
    );
    return true;
  } catch {
    return false;
  }
};

let probe: EncoderProbe = ffmpegEncoderProbe;
let platform: string = process.platform;
let detected: Promise<HwEncoder | null> | undefined;

/** Replaces the test encode (tests); also forgets what was detected. */
export function setEncoderProbe(p: EncoderProbe = ffmpegEncoderProbe, plat: string = process.platform): void {
  probe = p;
  platform = plat;
  detected = undefined;
}

/** The first hardware encoder that works here, or null (cached for the process). */
export function detectHwEncoder(): Promise<HwEncoder | null> {
  detected ??= (async () => {
    for (const enc of hwCandidates(platform)) if (await probe(enc).catch(() => false)) return enc;
    return null;
  })();
  return detected;
}

/** The encoder a render uses with this acceleration choice. */
export async function chooseEncoder(acc: Acceleration = preference): Promise<H264Encoder> {
  if (acc === "cpu") return "libx264";
  return (await detectHwEncoder()) ?? "libx264";
}

/** What Configurações shows. */
export interface AccelerationStatus {
  preference: Acceleration;
  /** Hardware encoder found on this computer (null: none works). */
  encoder: HwEncoder | null;
  /** E.g. "NVIDIA (NVENC)". */
  label: string | null;
}

export async function accelerationStatus(): Promise<AccelerationStatus> {
  const encoder = await detectHwEncoder();
  return { preference, encoder, label: encoder ? ENCODER_LABEL[encoder] : null };
}

export interface EncodeOutcome<T> {
  value: T;
  /** Encoder that made the file. */
  encoder: H264Encoder;
  /** Set when the graphics card failed and the processor did it instead. */
  warning?: string;
}

/**
 * Runs an encode with the chosen encoder; when a hardware one fails (not a
 * cancel), runs it again with libx264 and returns a warning.
 */
export async function withH264Encoder<T>(
  o: { acceleration?: Acceleration; signal?: AbortSignal; encoder?: H264Encoder },
  encode: (enc: H264Encoder) => Promise<T>,
): Promise<EncodeOutcome<T>> {
  const enc = o.encoder ?? (await chooseEncoder(o.acceleration));
  try {
    return { value: await encode(enc), encoder: enc };
  } catch (e) {
    if (enc === "libx264" || o.signal?.aborted) throw e;
    const value = await encode("libx264");
    // The line of ffmpeg's error that says what went wrong (not the stream mapping around it).
    const why = (e as Error).message
      .split("\n")
      .map((l) => l.trim())
      .find((l) => !/exited with code/.test(l) && /error|unknown|cannot|can't|failed|not (found|supported|available)|no (device|capable)|unsupported|invalid/i.test(l));
    return {
      value,
      encoder: "libx264",
      warning: t("gpu.fellBack", { encoder: ENCODER_LABEL[enc], why: why ? ` (${why.slice(0, 160)})` : "" }),
    };
  }
}
