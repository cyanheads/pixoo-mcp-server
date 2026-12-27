/**
 * @fileoverview PixooService — wraps PixooClient with pacing, result mapping, and status helpers.
 * @module services/pixoo/pixoo-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { invalidParams, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import {
  type Canvas,
  Channel,
  type PixooClient,
  type PixooFailure,
  type PixooResult,
} from '@cyanheads/pixoo-toolkit';
import { getServerConfig } from '@/config/server-config.js';
import { encodePanelGif } from '@/renderer/preview.js';
import { openGifHost } from '@/services/pixoo/gif-host.js';
import type { DeviceAction } from './device-action.js';
import { createPixooClient } from './device-client.js';
import {
  DEVICE_FAILURE_MESSAGES,
  HOUR_FORMATS,
  ROTATIONS,
  TEMPERATURE_UNITS,
} from './device-settings.js';
import { type Discovery, discoverPanels } from './discovery.js';

/**
 * Most frames an animation pushes as one `Draw/SendHttpGif` request each — the device
 * turns unstable past about 40. A longer one plays as a GIF the device downloads.
 */
export const MAX_FRAME_PUSH = 40;

/** Device state snapshot returned after operations. */
export interface DeviceStateSnapshot {
  brightness?: number;
  channel?: string;
  clockId?: number;
  failure?: { reason: keyof typeof DEVICE_FAILURE_MESSAGES; message: string };
  hourFormat?: (typeof HOUR_FORMATS)[number];
  mirror?: boolean;
  previousChannel?: string;
  reachable: boolean;
  rotation?: (typeof ROTATIONS)[number];
  screenOn?: boolean;
  temperatureUnit?: (typeof TEMPERATURE_UNITS)[number];
}

/** Channel name ↔ enum mapping. */
const CHANNEL_NAMES: Record<string, Channel> = {
  faces: Channel.Faces,
  cloud: Channel.Cloud,
  visualizer: Channel.Visualizer,
  custom: Channel.Custom,
};

const CHANNEL_ENUM_TO_NAME: Record<number, string> = {
  [Channel.Faces]: 'faces',
  [Channel.Cloud]: 'cloud',
  [Channel.Visualizer]: 'visualizer',
  [Channel.Custom]: 'custom',
};

function unreachable(reason: keyof typeof DEVICE_FAILURE_MESSAGES): DeviceStateSnapshot {
  return { reachable: false, failure: { reason, message: DEVICE_FAILURE_MESSAGES[reason] } };
}

function channelName(index: number) {
  return Number.isInteger(index) ? CHANNEL_ENUM_TO_NAME[index] : undefined;
}

/** Error-contract reasons a failed device call maps to. */
export type DeviceFailureReason =
  'device_unreachable' | 'device_http_error' | 'device_rejected' | 'device_invalid_response';

/** HTTP statuses a later attempt can clear — the device busy, rate-limited, or restarting. */
const TRANSIENT_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

/**
 * Classify a failed device call into its error-contract reason and retryability.
 * `retryable` is absent for a firmware rejection, which makes no claim either way.
 * Every `PixooErrorKind` has its own case, so a kind the toolkit adds fails typecheck
 * here instead of reading as one of these.
 *
 * Services cannot call `ctx.fail`, the only path that fills `data.retryable` from a
 * tool's contract, so every throw site writes the value this returns.
 */
export function classifyDeviceFailure(fail: PixooFailure): {
  reason: DeviceFailureReason;
  retryable?: boolean;
} {
  switch (fail.kind) {
    case 'network':
    case 'timeout':
      return { reason: 'device_unreachable', retryable: true };
    case 'http':
      return {
        reason: 'device_http_error',
        retryable: TRANSIENT_HTTP_STATUSES.has(fail.status ?? 0),
      };
    case 'device':
      return { reason: 'device_rejected' };
    // A reply that is not a Pixoo's: another server holds PIXOO_IP, and asking again reaches it again.
    case 'response':
      return { reason: 'device_invalid_response', retryable: false };
    default:
      throw new Error(`classifyDeviceFailure has no case for kind "${fail.kind satisfies never}"`);
  }
}

/** Wait `ms`, or reject with the signal's reason the moment it aborts — at once if it already has. */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Settle once `turn` does, or reject with the signal's reason the moment it aborts. `turn` never rejects. */
async function awaitTurn(turn: Promise<void>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const onAbort = () => reject(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await Promise.race([turn, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Map a PixooResult failure to the appropriate MCP error. The throw carries the reason
 * and retryability; the framework fills in the calling tool's declared recovery.
 */
function mapFailure(fail: PixooFailure): never {
  const { reason, retryable } = classifyDeviceFailure(fail);
  switch (reason) {
    case 'device_unreachable':
      throw serviceUnavailable(`Device unreachable: ${fail.message}`, { reason, retryable });
    case 'device_http_error':
      throw serviceUnavailable(`Device HTTP error: ${fail.message}`, { reason, retryable });
    case 'device_invalid_response':
      throw serviceUnavailable(`Invalid device response: ${fail.message}`, { reason, retryable });
    case 'device_rejected':
      throw serviceUnavailable(
        `Device rejected command (code ${fail.deviceCode ?? '?'}): ${fail.message}`,
        { reason, deviceCode: fail.deviceCode },
      );
  }
}

export class PixooService {
  private client: PixooClient | undefined;
  private lastPushTime = 0;
  private pushQueue: Promise<void> = Promise.resolve();

  /** Get or lazily create the PixooClient. Throws no_device_configured if PIXOO_IP is absent. */
  private getClient(): PixooClient {
    this.client ??= createPixooClient(1);
    return this.client;
  }

  /** A valid channel read stays useful even if the separate configuration read fails. */
  async getStatus(ctx: Context, includeSettings = false): Promise<DeviceStateSnapshot> {
    ctx.signal.throwIfAborted();
    if (!getServerConfig().pixooIp) return unreachable('no_device_configured');
    const client = this.getClient();
    const channelRes = await client.getChannel();
    ctx.signal.throwIfAborted();
    if (!channelRes.ok) return unreachable(classifyDeviceFailure(channelRes).reason);
    const snapshot: DeviceStateSnapshot = {
      reachable: true,
      channel: channelName(channelRes.data.SelectIndex) ?? 'unknown',
    };
    const config = await client.getConfig();
    if (!config.ok) return snapshot;
    const {
      Brightness,
      LightSwitch,
      CurClockId,
      Time24Flag,
      TemperatureMode,
      GyrateAngle,
      MirrorFlag,
    } = config.data;
    if (typeof Brightness === 'number' && Brightness >= 0 && Brightness <= 100)
      snapshot.brightness = Brightness;
    if (LightSwitch === 1 || LightSwitch === 0) snapshot.screenOn = LightSwitch === 1;
    if (typeof CurClockId === 'number' && Number.isSafeInteger(CurClockId) && CurClockId >= 0)
      snapshot.clockId = CurClockId;
    if (includeSettings) {
      if (Time24Flag === 0 || Time24Flag === 1) snapshot.hourFormat = HOUR_FORMATS[Time24Flag];
      if (TemperatureMode === 0 || TemperatureMode === 1)
        snapshot.temperatureUnit = TEMPERATURE_UNITS[TemperatureMode];
      if (GyrateAngle === 0 || GyrateAngle === 1 || GyrateAngle === 2 || GyrateAngle === 3)
        snapshot.rotation = ROTATIONS[GyrateAngle];
      if (MirrorFlag === 0 || MirrorFlag === 1) snapshot.mirror = MirrorFlag === 1;
    }
    return snapshot;
  }

  /** Push a single canvas frame, respecting the minimum interval pacing. */
  async pushFrame(canvas: Canvas, ctx: Context): Promise<DeviceStateSnapshot> {
    const client = this.getClient();
    return await this.pacedPush(() => client.push(canvas, undefined, { signal: ctx.signal }), ctx);
  }

  /**
   * Push an animation. Up to {@link MAX_FRAME_PUSH} frames go one `Draw/SendHttpGif`
   * request each. Past that, the device downloads and loops the panel-size GIF from a
   * one-shot listener on this host: `gif` when the caller already encoded it from these
   * frames with `encodePanelGif`, so a caller that also saves it encodes once. The push
   * then succeeds only once the device has accepted the play and requested the file, and
   * the whole file has been handed to the OS to send — not confirmed receipt; a listener
   * that cannot open, a URL over 255 bytes, or a transfer that never completes fails
   * `gif_serve_failed` — unless the call was cancelled, which rejects with its reason.
   */
  async pushAnimation(
    frames: Canvas[],
    speed: number,
    ctx: Context,
    gif?: Uint8Array,
  ): Promise<DeviceStateSnapshot> {
    const client = this.getClient();
    if (frames.length <= MAX_FRAME_PUSH) {
      return await this.pacedPush(
        () => client.pushAnimation(frames, speed, { signal: ctx.signal }),
        ctx,
      );
    }
    const panelGif = gif ?? encodePanelGif(frames, speed);
    const cfg = getServerConfig();
    return await this.queued(ctx.signal, async () => {
      try {
        // Opened before any device command, so a failed bind or an overlong URL sends none.
        const host = await openGifHost(panelGif, {
          deviceIp: client.ip,
          serveHost: cfg.pixooServeHost,
          servePort: cfg.pixooServePort,
          signal: ctx.signal,
        });
        try {
          return await this.pushNow(async () => {
            const played = await client.playGifUrl(host.url, { signal: ctx.signal });
            // The device accepts the play before it downloads, even from a dead URL.
            if (played.ok) await host.served();
            return played;
          }, ctx);
        } finally {
          host.close();
        }
      } catch (err) {
        // The listener reports an abort as gif_serve_failed; the caller's cancellation wins.
        ctx.signal.throwIfAborted();
        throw err;
      }
    });
  }

  /** Serialized, paced device push with Custom channel enforcement. */
  private pacedPush(fn: () => Promise<PixooResult>, ctx: Context): Promise<DeviceStateSnapshot> {
    return this.queued(ctx.signal, () => this.pushNow(fn, ctx));
  }

  /**
   * Run `task` once every push queued before it has settled — one device push at a time.
   * Aborted while it waits, it rejects with the signal's reason and gives up its place at
   * once, so the pushes queued behind it wait only on the ones ahead of it.
   */
  private async queued<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    const { promise: token, resolve } = Promise.withResolvers<void>();
    const prev = this.pushQueue;
    this.pushQueue = prev.then(() => token);

    try {
      await awaitTurn(prev, signal);
      return await task();
    } finally {
      resolve();
    }
  }

  /** Pace, switch to the Custom channel, run the push, and read back device state. */
  private async pushNow(
    fn: () => Promise<PixooResult>,
    ctx: Context,
  ): Promise<DeviceStateSnapshot> {
    // Enforce the minimum interval; a cancellation ends the wait and sends nothing.
    ctx.signal.throwIfAborted();
    const wait = this.lastPushTime + getServerConfig().pixooPushMinIntervalMs - Date.now();
    if (wait > 0) await delay(wait, ctx.signal);

    // Ensure Custom channel
    const previousChannel = await this.ensureCustomChannel(ctx);

    // Cancelled during the channel switch, whose commands take no signal: send no push command.
    ctx.signal.throwIfAborted();
    const pushResult = await fn().catch((err: unknown) => {
      // Cut short by a cancellation, the push may have sent commands already: pace from now.
      if (ctx.signal.aborted) this.lastPushTime = Date.now();
      throw err;
    });
    if (!pushResult.ok) {
      mapFailure(pushResult);
    }
    this.lastPushTime = Date.now();

    // Read back device state (degrade gracefully on failure)
    const state = await this.getStatus(ctx);
    if (previousChannel !== undefined) state.previousChannel = previousChannel;
    return state;
  }

  /**
   * Switch to Custom channel if not already there. The channel commands take no signal,
   * so a cancellation that arrives during one rejects with its reason before the next.
   */
  async ensureCustomChannel(ctx: Context): Promise<string | undefined> {
    const client = this.getClient();
    const channelRes = await client.getChannel();
    if (!channelRes.ok) {
      ctx.log.warning('Could not read channel before push — proceeding anyway', {
        kind: channelRes.kind,
      });
      return;
    }
    if (channelRes.data.SelectIndex !== Channel.Custom) {
      ctx.signal.throwIfAborted();
      const switchRes = await client.setChannel(Channel.Custom);
      if (!switchRes.ok) {
        ctx.log.warning('Channel switch failed — push may not display on Custom channel', {
          kind: switchRes.kind,
        });
      } else {
        ctx.signal.throwIfAborted();
        const verifyRes = await client.getChannel();
        if (verifyRes.ok && verifyRes.data.SelectIndex !== Channel.Custom) {
          ctx.log.warning('Channel verification failed after switch');
        }
      }
    }
    return channelName(channelRes.data.SelectIndex);
  }

  /** Set brightness on the device. */
  setBrightness(brightness: number, ctx: Context): Promise<PixooResult> {
    const client = this.getClient();
    ctx.log.debug('Setting brightness', { brightness });
    return client.setBrightness(brightness);
  }

  /** Set screen on/off. */
  setScreen(on: boolean, ctx: Context): Promise<PixooResult> {
    const client = this.getClient();
    ctx.log.debug('Setting screen', { on });
    return client.setScreen(on);
  }

  /** Set channel. */
  setChannel(channelName: string, ctx: Context): Promise<PixooResult> {
    const client = this.getClient();
    const ch = CHANNEL_NAMES[channelName.toLowerCase()];
    if (ch === undefined) {
      throw invalidParams(
        `Unknown channel "${channelName}". Valid values: faces, cloud, visualizer, custom.`,
      );
    }
    ctx.log.debug('Setting channel', { channel: channelName });
    return client.setChannel(ch);
  }

  /** Set clock face. */
  setClock(clockFaceId: number, ctx: Context): Promise<PixooResult> {
    const client = this.getClient();
    ctx.log.debug('Setting clock face', { clockFaceId });
    return client.setClock(clockFaceId);
  }

  /** Send a text overlay. */
  sendText(opts: Parameters<PixooClient['sendText']>[0], ctx: Context): Promise<PixooResult> {
    const client = this.getClient();
    ctx.log.debug('Sending text overlay', { id: opts.id });
    return client.sendText(opts);
  }

  /** The documented clear has no slot selector. */
  clearText(ctx: Context): Promise<PixooResult> {
    return this.getClient().send('Draw/ClearHttpText', {}, { signal: ctx.signal });
  }

  /** Send a firmware-updated clock or weather overlay, with no URL or user-provided text. */
  sendItem(
    item: {
      TextId: number;
      type: number;
      x: number;
      y: number;
      TextWidth: number;
      Textheight: number;
      dir: number;
      align: number;
      font: number;
      speed: number;
      color: string;
    },
    ctx: Context,
  ): Promise<PixooResult> {
    return this.getClient().send(
      'Draw/SendHttpItemList',
      { ItemList: [item] },
      { signal: ctx.signal },
    );
  }

  /** Each display setting uses a zero-based Mode value. */
  setMode(
    command:
      | 'Device/SetTime24Flag'
      | 'Device/SetDisTempMode'
      | 'Device/SetScreenRotationAngle'
      | 'Device/SetMirrorMode',
    mode: number,
    ctx: Context,
  ): Promise<PixooResult> {
    return this.getClient().send(command, { Mode: mode }, { signal: ctx.signal });
  }

  /** Never retry time-sensitive commands. A lost acknowledgement can follow a successful start. */
  async runDeviceTool(action: DeviceAction, ctx: Context): Promise<DeviceStateSnapshot> {
    ctx.signal.throwIfAborted();
    const client = createPixooClient(0);
    let result: PixooResult;
    switch (action.tool) {
      case 'timer': {
        const seconds = action.action === 'start' ? action.seconds : 0;
        result = await client.setTimer(
          Math.floor(seconds / 60),
          seconds % 60,
          action.action === 'start',
        );
        break;
      }
      case 'stopwatch':
        result = await client.setStopwatch(action.action);
        break;
      case 'scoreboard':
        result = await client.setScoreboard(action.blue, action.red);
        break;
      case 'noise_meter':
        result = await client.setNoise(action.action === 'start');
        break;
      case 'buzzer':
        result = await client.playBuzzer(action.onMs, action.offMs, action.totalMs);
        break;
    }
    ctx.signal.throwIfAborted();
    if (!result.ok) mapFailure(result);
    return this.getStatus(ctx);
  }

  /** Discover panels and their hardware generation. */
  discoverDevices(timeoutMs: number, ctx: Context): Promise<Discovery> {
    return discoverPanels(timeoutMs, ctx.signal);
  }
}

// --- Init/accessor pattern ---

let _service: PixooService | undefined;

export function initPixooService(_config: AppConfig, _storage: StorageService): void {
  _service = new PixooService();
}

export function getPixooService(): PixooService {
  if (!_service) {
    throw new Error('PixooService not initialized — call initPixooService() in setup()');
  }
  return _service;
}
