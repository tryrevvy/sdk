import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** The window the daily cap counts over: the last 24 hours, not a calendar day, so no midnight doubles the allowance. */
export const SPEND_WINDOW_MS = 24 * 60 * 60 * 1000;

const LOCK_WAIT_MS = 5_000;
const LOCK_STALE_MS = 30_000;
const LOCK_RETRY_MS = 50;

interface SpendEntry {
  /** the launch id the spend is for */
  id: string;
  /** epoch ms */
  at: number;
  /** wei, decimal string */
  wei: string;
}

interface LedgerFile {
  version: 1;
  spends: SpendEntry[];
}

/** The spend record cannot be read or written: the signer refuses to send rather than lose count. */
export class LedgerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LedgerError';
  }
}

/** The spend record is gone although the signer spent before: it is never counted from zero on its own. */
export class MissingRecordError extends LedgerError {
  constructor(message: string) {
    super(message);
    this.name = 'MissingRecordError';
  }
}

/** A launch would take the last 24 hours of signer spending above the daily cap. */
export class DailyCapError extends Error {
  readonly spentWei: bigint;
  readonly capWei: bigint;
  readonly askedWei: bigint;

  constructor(spentWei: bigint, askedWei: bigint, capWei: bigint) {
    super('The launch would take the last 24 hours of signer spending above the daily cap.');
    this.name = 'DailyCapError';
    this.spentWei = spentWei;
    this.capWei = capWei;
    this.askedWei = askedWei;
  }
}

function isEntry(value: unknown): value is SpendEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.id === 'string' &&
    typeof e.at === 'number' &&
    Number.isFinite(e.at) &&
    typeof e.wei === 'string' &&
    /^\d+$/.test(e.wei)
  );
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The variable that lets the human start a new spend record on purpose, once. */
export const RESET_DAILY_CAP_VAR = 'REVVY_SIGNER_RESET_DAILY_CAP';

/**
 * What the spend record looks like: `fresh` (none, and the signer never spent), `ok`, `missing` (none, although the signer
 * spent before) or `damaged` (it cannot be read).
 */
export type LedgerStatus = 'fresh' | 'ok' | 'missing' | 'damaged';

/**
 * What the local signer spent, in a file that survives restarts (and is shared by every server process using the same
 * path). A spend is reserved before the transaction is signed and released only when nothing left the wallet. Every
 * change happens under a lock file, so two servers cannot both pass the cap. A file that cannot be read stops the
 * signer: it never starts counting from zero again on its own. Before the first spend a marker is written somewhere else
 * (next to the keystore), so a record deleted after the signer spent stops the signer too, until the human resets it.
 * Nothing here holds against an agent with unrestricted shell access, which could also remove the marker.
 */
export class SpendLedger {
  readonly path: string;
  /** the marker that this signer spent; `undefined` keeps no marker (a missing record then reads as empty) */
  readonly markerPath: string | undefined;
  readonly #now: () => number;

  constructor(path: string, options: { now?: () => number; markerPath?: string } = {}) {
    this.path = path;
    this.markerPath = options.markerPath;
    this.#now = options.now ?? Date.now;
  }

  /** Whether the record can be counted, without changing anything. */
  async status(): Promise<LedgerStatus> {
    try {
      await this.#read();
      return (await this.#exists(this.path)) ? 'ok' : 'fresh';
    } catch (e) {
      if (e instanceof MissingRecordError) return 'missing';
      return 'damaged';
    }
  }

  /**
   * Starts a new, empty record on the human's word (`REVVY_SIGNER_RESET_DAILY_CAP=1`): the daily cap counts from zero. A
   * damaged record is kept next to it (`<file>.damaged-<epoch ms>`), never deleted.
   */
  async reset(): Promise<void> {
    await this.#locked(async () => {
      if ((await this.#exists(this.path)) && (await this.status()) === 'damaged') {
        try {
          await rename(this.path, `${this.path}.damaged-${this.#now()}`);
        } catch (e) {
          throw new LedgerError(`The damaged signer spend record ${this.path} cannot be moved aside.`, {
            cause: e,
          });
        }
      }
      await this.#write({ version: 1, spends: [] });
    });
  }

  /** What was spent in the last 24 hours, in wei. */
  async spentInWindow(): Promise<bigint> {
    return this.#sum(await this.#read(), this.#now());
  }

  /** Records `wei` for launch `id` when the last 24 hours plus it stay within `capWei`; throws `DailyCapError` otherwise. */
  async reserve(id: string, wei: bigint, capWei: bigint): Promise<{ spentWei: bigint }> {
    return this.#locked(async () => {
      const now = this.#now();
      const file = await this.#read();
      const spent = this.#sum(file, now);
      if (spent + wei > capWei) throw new DailyCapError(spent, wei, capWei);
      // marked before anything is recorded: a signer whose marker cannot be written does not spend
      await this.#markSpent();
      file.spends = file.spends.filter((e) => e.at > now - SPEND_WINDOW_MS);
      file.spends.push({ id, at: now, wei: wei.toString() });
      await this.#write(file);
      return { spentWei: spent + wei };
    });
  }

  /** Gives back the reservation for launch `id`: only when the transaction never left the wallet. */
  async release(id: string): Promise<void> {
    await this.#locked(async () => {
      const file = await this.#read();
      const index = file.spends.findLastIndex((e) => e.id === id);
      if (index === -1) return;
      file.spends.splice(index, 1);
      await this.#write(file);
    });
  }

  #sum(file: LedgerFile, now: number): bigint {
    return file.spends
      .filter((e) => e.at > now - SPEND_WINDOW_MS)
      .reduce((total, e) => total + BigInt(e.wei), 0n);
  }

  async #read(): Promise<LedgerFile> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new LedgerError(`The signer spend record ${this.path} cannot be read.`, { cause: e });
      }
      if (this.markerPath !== undefined && (await this.#exists(this.markerPath))) {
        throw new MissingRecordError(
          `The signer spend record ${this.path} is missing although this signer has spent before, so the daily cap cannot be counted. If you removed it on purpose, start the server once with ${RESET_DAILY_CAP_VAR}=1.`,
        );
      }
      return { version: 1, spends: [] };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    const file = parsed as Partial<LedgerFile> | null;
    if (file?.version !== 1 || !Array.isArray(file.spends) || !file.spends.every(isEntry)) {
      throw new LedgerError(
        `The signer spend record ${this.path} is damaged, so the daily cap cannot be counted. Check it, or move it away to start a new record.`,
      );
    }
    return { version: 1, spends: file.spends };
  }

  async #exists(path: string): Promise<boolean> {
    try {
      await stat(path);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw new LedgerError(`${path} cannot be read.`, { cause: e });
    }
  }

  /** Writes the marker that this signer spent, once; only its presence is read. */
  async #markSpent(): Promise<void> {
    const marker = this.markerPath;
    if (marker === undefined || (await this.#exists(marker))) return;
    const body = `${JSON.stringify({ version: 1, firstSpendAt: new Date(this.#now()).toISOString() })}\n`;
    try {
      await writeFile(marker, body, { mode: 0o600, flag: 'wx' });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return;
      throw new LedgerError(
        `The marker ${marker} that this signer has spent cannot be written, so a deleted spend record could not be noticed. Make its folder writable.`,
        { cause: e },
      );
    }
  }

  async #write(file: LedgerFile): Promise<void> {
    const tmp = `${this.path}.${process.pid}.tmp`;
    try {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      await writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
      await rename(tmp, this.path);
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw new LedgerError(`The signer spend record ${this.path} cannot be written.`, { cause: e });
    }
  }

  async #locked<T>(fn: () => Promise<T>): Promise<T> {
    const lock = `${this.path}.lock`;
    try {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    } catch (e) {
      throw new LedgerError(`The folder of the signer spend record ${this.path} cannot be made.`, {
        cause: e,
      });
    }
    const until = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        const handle = await open(lock, 'wx', 0o600);
        await handle.close();
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw new LedgerError(`The signer spend record lock ${lock} cannot be taken.`, { cause: e });
        }
        // a lock left behind by a process that died mid-write is taken over once it is clearly stale
        const age = await stat(lock).then(
          (s) => Date.now() - s.mtimeMs,
          () => 0,
        );
        if (age > LOCK_STALE_MS) await rm(lock, { force: true });
        else if (Date.now() > until) {
          throw new LedgerError(`Another Revvy MCP holds the signer spend record lock ${lock}; try again.`);
        } else await sleep(LOCK_RETRY_MS);
      }
    }
    try {
      return await fn();
    } finally {
      await rm(lock, { force: true });
    }
  }
}
