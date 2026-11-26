/**
 * Tencent RTC identity for one user. Generate `userSig` on your backend with the SDKSecretKey, for exactly this
 * `userId`. Never ship the secret key inside a mobile app.
 *
 * Two devices must never share a `userId`: Tencent removes the older login.
 */
export class NosmaiLiveCredentials {
  /** Your Tencent RTC application's SDKAppID. */
  readonly sdkAppId: number;
  readonly userId: string;
  readonly userSig: string;

  constructor(init: { sdkAppId: number; userId: string; userSig: string }) {
    this.sdkAppId = init.sdkAppId;
    this.userId = init.userId;
    this.userSig = init.userSig;
  }

  /** A human-readable problem, or null when the values are usable. */
  validate(): string | null {
    if (!Number.isInteger(this.sdkAppId) || this.sdkAppId <= 0 || this.sdkAppId > 4294967295) {
      return 'sdkAppId must be your Tencent RTC application SDKAppID.';
    }
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(this.userId)) {
      return 'userId must be 1-32 letters, digits, underscores or hyphens.';
    }
    if (this.userSig.trim().length === 0) {
      return 'userSig is empty. Generate it on your server for this userId.';
    }
    return null;
  }

  /** Never includes the UserSig. */
  toString(): string {
    return `NosmaiLiveCredentials(sdkAppId: ${this.sdkAppId}, userId: ${this.userId})`;
  }
}

/**
 * A Tencent RTC room, identified by number or by name. Every participant must use the same kind of identifier: a
 * numeric room and a named room with the same digits are different rooms.
 */
export class NosmaiLiveRoom {
  /** Set for a numeric room (1 to 4294967294). */
  readonly numericId?: number;
  /** Set for a named room: up to 64 letters, digits and `_-.!#$%&()+:;<=>?@[]^{}|~, `. */
  readonly name?: string;

  constructor(id: number | string) {
    if (typeof id === 'number') this.numericId = id;
    else this.name = id;
  }

  /** A numeric room. */
  static numeric(id: number): NosmaiLiveRoom {
    return new NosmaiLiveRoom(id);
  }

  /** A named room. */
  static named(name: string): NosmaiLiveRoom {
    return new NosmaiLiveRoom(String(name));
  }

  validate(): string | null {
    if (this.numericId != null) {
      return Number.isInteger(this.numericId) && this.numericId >= 1 && this.numericId <= 4294967294
        ? null
        : 'Room ID must be between 1 and 4294967294.';
    }
    return /^[A-Za-z0-9 _\-.!#$%&()+:;<=>?@[\]^{}|~,]{1,64}$/.test(this.name ?? '')
      ? null
      : 'Room name must be 1-64 characters from the allowed set.';
  }

  toString(): string {
    return this.numericId != null ? `room ${this.numericId}` : `room "${this.name}"`;
  }
}
