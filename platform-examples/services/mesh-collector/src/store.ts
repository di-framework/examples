import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MapEvent, TrafficRecord } from './ingest';

/** Count of encrypted envelopes that were stored and not decoded. */
export type TrafficStat = {
  topic: string;
  gatewayId: string;
  channelId: string;
  from: number;
  count: number;
};

export type CollectorStore = {
  saveTraffic(record: TrafficRecord): Promise<void>;
  saveMap(event: MapEvent): Promise<void>;
  addEncrypted(stat: Omit<TrafficStat, 'count'>): Promise<void>;
};

export function memoryStore(): CollectorStore & {
  traffic: TrafficRecord[];
  maps: MapEvent[];
  stats: TrafficStat[];
} {
  const traffic: TrafficRecord[] = [];
  const maps: MapEvent[] = [];
  const stats: TrafficStat[] = [];
  return {
    traffic,
    maps,
    stats,
    async saveTraffic(record) {
      traffic.push(record);
    },
    async saveMap(event) {
      const index = maps.findIndex((entry) => samePlace(entry, event));
      if (index >= 0) maps[index] = event;
      else maps.push(event);
    },
    async addEncrypted(stat) {
      const found = stats.find((entry) => sameStat(entry, stat));
      if (found) found.count += 1;
      else stats.push({ ...stat, count: 1 });
    },
  };
}

export async function openDirectoryStore(directory: string): Promise<CollectorStore> {
  await mkdir(directory, { recursive: true });
  const trafficPath = join(directory, 'traffic.jsonl');
  const mapPath = join(directory, 'maps.jsonl');
  const statsPath = join(directory, 'stats.json');
  let chain = Promise.resolve();
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const run = chain.then(work, work);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  return {
    saveTraffic(record) {
      return enqueue(() => appendFile(trafficPath, `${JSON.stringify(record)}\n`));
    },
    saveMap(event) {
      return enqueue(async () => {
        const maps = parseMaps(await readExisting(mapPath));
        const index = maps.findIndex((entry) => samePlace(entry, event));
        if (index >= 0) maps[index] = event;
        else maps.push(event);
        const body = maps.map((entry) => JSON.stringify(entry)).join('\n');
        await writeFile(mapPath, `${body}\n`);
      });
    },
    addEncrypted(stat) {
      return enqueue(async () => {
        const stats = parseStats(await readExisting(statsPath));
        const found = stats.find((entry) => sameStat(entry, stat));
        if (found) found.count += 1;
        else stats.push({ ...stat, count: 1 });
        await writeFile(statsPath, JSON.stringify(stats));
      });
    },
  };
}

/** The file's text, or `undefined` when there is no file yet. Any other read error is thrown. */
async function readExisting(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function isStat(value: unknown): value is TrafficStat {
  if (value === null || typeof value !== 'object') return false;
  const stat = value as Partial<TrafficStat>;
  return (
    typeof stat.topic === 'string' &&
    typeof stat.gatewayId === 'string' &&
    typeof stat.channelId === 'string' &&
    typeof stat.from === 'number' &&
    typeof stat.count === 'number'
  );
}

function samePlace(
  left: Pick<MapEvent, 'longName' | 'shortName'>,
  right: Pick<MapEvent, 'longName' | 'shortName'>,
): boolean {
  return left.longName === right.longName && left.shortName === right.shortName;
}

function sameStat(left: Omit<TrafficStat, 'count'>, right: Omit<TrafficStat, 'count'>): boolean {
  return (
    left.topic === right.topic &&
    left.gatewayId === right.gatewayId &&
    left.channelId === right.channelId &&
    left.from === right.from
  );
}

/** Shared catalog container. mesh-site reads the same objects. */
export const MESH_CONTAINER = 'mesh';
const TRAFFIC_OBJECT = 'traffic.jsonl';
const MAPS_OBJECT = 'maps.jsonl';
const STATS_OBJECT = 'stats.json';
const TRAFFIC_CAP = 200;

type BlobResult = { tag?: string; val?: unknown };

type MeshContainer = {
  objectInfo(name: string): Promise<unknown>;
  getData(name: string, start: number, end: number): Promise<unknown>;
  writeData(name: string, data: AsyncIterable<Uint8Array>): Promise<unknown>;
};

type MeshBlobstore = {
  getContainer(name: string): Promise<unknown>;
  createContainer(name: string): Promise<unknown>;
};

function unwrap<T>(value: unknown): T {
  if (value && typeof value === 'object' && 'tag' in value) {
    const result = value as BlobResult;
    if (result.tag === 'err') throw new Error(`blobstore ${JSON.stringify(result.val)}`);
    if (result.tag === 'ok') return result.val as T;
  }
  return value as T;
}

async function* byteStream(value: string): AsyncGenerator<Uint8Array> {
  yield new TextEncoder().encode(value);
}

async function streamBytes(stream: AsyncIterable<Uint8Array | number>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'number' ? Uint8Array.of(chunk) : chunk);
  }
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function openMeshContainer(blobstore: MeshBlobstore): Promise<MeshContainer> {
  try {
    return unwrap<MeshContainer>(await blobstore.getContainer(MESH_CONTAINER));
  } catch {
    try {
      return unwrap<MeshContainer>(await blobstore.createContainer(MESH_CONTAINER));
    } catch {
      return unwrap<MeshContainer>(await blobstore.getContainer(MESH_CONTAINER));
    }
  }
}

/**
 * Whether an `objectInfo` error says the object is absent. Providers word it differently:
 * `no-such-object`, or `object '<name>' does not exist` from wash's NATS backends. The text may
 * arrive in an error result or as the payload of a thrown component error.
 */
function reportsMissing(error: unknown): boolean {
  const payload =
    error !== null && typeof error === 'object' && 'payload' in error ? error.payload : undefined;
  const message = error instanceof Error ? error.message : String(error);
  return /no-such-object|does not exist/i.test(`${message} ${JSON.stringify(payload ?? '')}`);
}

function readFailure(name: string, reason: string, cause?: unknown): Error {
  return new Error(`blobstore could not read ${name}: ${reason}`, { cause });
}

/**
 * The object's text, or `undefined` when the blobstore reports that it does not exist. Everything
 * else that goes wrong is thrown: a caller must never mistake a failed read for an empty object.
 */
async function readObject(container: MeshContainer, name: string): Promise<string | undefined> {
  let info: { size?: number | bigint } | undefined;
  try {
    info = unwrap<{ size?: number | bigint } | undefined>(await container.objectInfo(name));
  } catch (error) {
    if (reportsMissing(error)) return undefined;
    throw readFailure(name, 'object-info failed', error);
  }
  const size = typeof info?.size === 'bigint' ? Number(info.size) : info?.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0)
    throw readFailure(name, 'object-info returned no usable size');
  if (size === 0) return '';
  let bytes: Uint8Array;
  try {
    // The blobstore probe reads with end equal to the byte length. Info just found the object,
    // so a missing-object answer here is a failure too.
    bytes = await streamBytes(
      unwrap<AsyncIterable<Uint8Array | number>>(await container.getData(name, 0, size)),
    );
  } catch (error) {
    throw readFailure(name, 'get-data failed', error);
  }
  if (bytes.length !== size)
    throw readFailure(name, `expected ${size} bytes, received ${bytes.length}`);
  return new TextDecoder().decode(bytes);
}

async function writeObject(container: MeshContainer, name: string, body: string): Promise<void> {
  unwrap(await container.writeData(name, byteStream(body)));
}

export type BlobStoreOptions = {
  /** Pause before a missing-object answer is checked again. Injectable for tests. */
  wait?: (ms: number) => Promise<void>;
};

const CONFIRM_MISSING_AFTER_MS = 250;

/**
 * One object that the collector reads once and from then on writes from memory.
 *
 * The collector is the only writer of its objects, so after the first read it knows their
 * content and never needs the blobstore's answer again. That matters because the answer cannot
 * be trusted before a rewrite: wash 2.8.0's NATS backends report every failed `info()` as
 * `object '<name>' does not exist`, and a rewrite based on "empty" would replace the history.
 *
 * - Until a read has succeeded the content is unknown and `update` rejects without writing.
 *   The next call reads again.
 * - A missing-object answer is believed only when a second read, a moment later, agrees.
 * - A failed write keeps the updated content, so the next write persists it.
 */
function remembered<T>(
  container: MeshContainer,
  name: string,
  parse: (text: string | undefined) => T,
  format: (value: T) => string,
  wait: (ms: number) => Promise<void>,
) {
  let known: { value: T } | undefined;
  const load = async (): Promise<{ value: T }> => {
    let text = await readObject(container, name);
    if (text === undefined) {
      await wait(CONFIRM_MISSING_AFTER_MS);
      text = await readObject(container, name);
    }
    return { value: parse(text) };
  };
  return {
    async update(change: (value: T) => void): Promise<void> {
      known ??= await load();
      change(known.value);
      await writeObject(container, name, format(known.value));
    },
  };
}

/** Collector writes. mesh-site reads the same container through its own binding. */
export async function openBlobStore(
  blobstore: MeshBlobstore,
  options: BlobStoreOptions = {},
): Promise<CollectorStore> {
  const container = await openMeshContainer(blobstore);
  const wait = options.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let chain = Promise.resolve();
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const run = chain.then(work, work);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  const traffic = remembered(
    container,
    TRAFFIC_OBJECT,
    (text) => (text ?? '').split('\n').filter((line) => line.trim().length > 0),
    (lines) => `${lines.join('\n')}\n`,
    wait,
  );
  const maps = remembered(
    container,
    MAPS_OBJECT,
    parseMaps,
    (entries) => `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`,
    wait,
  );
  const stats = remembered(container, STATS_OBJECT, parseStats, JSON.stringify, wait);
  return {
    saveTraffic(record) {
      return enqueue(() =>
        traffic.update((lines) => {
          lines.push(JSON.stringify(record));
          lines.splice(0, Math.max(0, lines.length - TRAFFIC_CAP));
        }),
      );
    },
    saveMap(event) {
      return enqueue(() =>
        maps.update((entries) => {
          const index = entries.findIndex((entry) => samePlace(entry, event));
          if (index >= 0) entries[index] = event;
          else entries.push(event);
        }),
      );
    },
    addEncrypted(stat) {
      return enqueue(() =>
        stats.update((entries) => {
          const found = entries.find((entry) => sameStat(entry, stat));
          if (found) found.count += 1;
          else entries.push({ ...stat, count: 1 });
        }),
      );
    },
  };
}

function parseStats(text: string | undefined): TrafficStat[] {
  if (text === undefined || text.trim().length === 0) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isStat);
  } catch {
    return [];
  }
}

function parseMaps(text: string | undefined): MapEvent[] {
  if (text === undefined) return [];
  const maps: MapEvent[] = [];
  for (const line of text.split('\n')) {
    if (line.trim().length === 0) continue;
    try {
      const parsed = JSON.parse(line) as MapEvent;
      if (typeof parsed.longName === 'string' && typeof parsed.shortName === 'string')
        maps.push(parsed);
    } catch {
      // A torn write is not a place.
    }
  }
  return maps;
}
