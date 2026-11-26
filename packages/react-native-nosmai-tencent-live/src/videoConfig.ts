/** Portrait encoding resolutions for the broadcast, by their long side. */
export type NosmaiLiveResolution = 'p360' | 'p540' | 'p720' | 'p1080';

/** Height of a portrait frame, in pixels. */
export const resolutionLongSide: Readonly<Record<NosmaiLiveResolution, number>> = {
  p360: 640,
  p540: 960,
  p720: 1280,
  p1080: 1920,
};

/** Tencent's recommended bitrates for each resolution: `[target, minimum]` in kbps. */
export const defaultBitrates: Readonly<Record<NosmaiLiveResolution, readonly [number, number]>> = {
  p360: [550, 200],
  p540: [1200, 400],
  p720: [1800, 600],
  p1080: [3000, 1000],
};

/**
 * How the broadcaster encodes Nosmai's processed video. Nosmai renders at 720x1280; Tencent scales that to
 * `resolution`.
 */
export interface NosmaiLiveVideoConfig {
  resolution: NosmaiLiveResolution;
  /** 1-30. */
  fps: number;
  /** Target bitrate in kbps (100-8000); defaults to the recommendation for `resolution`. */
  bitrateKbps?: number;
  /** Lowest bitrate Tencent may drop to on a poor network (kbps); defaults to the recommendation. */
  minBitrateKbps?: number;
  /** Lowers the frame rate while the phone reports serious heat, so a long broadcast does not overheat it. */
  adaptToThermalState: boolean;
  /** Lets Tencent lower the resolution when bandwidth is short. */
  adaptResolutionToNetwork: boolean;
}

/** 540p at 24 FPS: the default balance of quality, heat and bandwidth. */
export const standardVideo: NosmaiLiveVideoConfig = Object.freeze({
  resolution: 'p540',
  fps: 24,
  adaptToThermalState: true,
  adaptResolutionToNetwork: true,
});

/** 360p at 15 FPS: weak networks and older phones. */
export const lowVideo: NosmaiLiveVideoConfig = Object.freeze({ ...standardVideo, resolution: 'p360', fps: 15 });

/** 720p at 30 FPS. */
export const hdVideo: NosmaiLiveVideoConfig = Object.freeze({ ...standardVideo, resolution: 'p720', fps: 30 });

/** Presets: `NosmaiLiveVideo.low / standard / hd`. */
export const NosmaiLiveVideo = { low: lowVideo, standard: standardVideo, hd: hdVideo } as const;

/** Fills in the defaults and checks the values. Throws `RangeError` for invalid ones. */
export function resolveVideoConfig(partial: Partial<NosmaiLiveVideoConfig> = {}): NosmaiLiveVideoConfig {
  const config = { ...standardVideo, ...partial };
  if (!Number.isFinite(config.fps) || config.fps < 1 || config.fps > 30) {
    throw new RangeError('fps must be between 1 and 30');
  }
  if (!(config.resolution in resolutionLongSide)) {
    throw new RangeError(`Unknown resolution "${config.resolution}"`);
  }
  for (const key of ['bitrateKbps', 'minBitrateKbps'] as const) {
    const value = config[key];
    if (value != null && (!Number.isFinite(value) || value < 100 || value > 8000)) {
      throw new RangeError(`${key} must be between 100 and 8000`);
    }
  }
  return config;
}
