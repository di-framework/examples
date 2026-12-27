import { afterEach, describe, expect, test } from 'bun:test';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetGuests, setGuests } from '@di-framework/bindings';
import { MeshObjects } from '../src/bindings';
import { openBlobStore, openDirectoryStore } from '../src/store';

type Failure = { tag: 'err'; val: string } | { throws: string } | { stream: string };

/**
 * A fake blobstore whose reads and writes can be made to fail a number of times. A missing
 * object is reported the way `missing` says: wash 2.8.0's NATS backends answer
 * `object '<name>' does not exist`; other providers answer `no-such-object`.
 */
function fakeBlobstore(missing: (name: string) => string = () => 'no-such-object') {
  const objects = new Map<string, Uint8Array>();
  const failures = {
    info: [] as Failure[],
    data: [] as Failure[],
    write: [] as Failure[],
  };
  const reads = { info: 0, data: 0 };
  const fail = (queue: Failure[]) => {
    const failure = queue.shift();
    if (failure === undefined || 'stream' in failure) return failure;
    if ('throws' in failure) throw new Error(failure.throws);
    return failure;
  };
  const container = {
    async objectInfo(name: string) {
      reads.info += 1;
      const failed = fail(failures.info);
      if (failed) return failed;
      const body = objects.get(name);
      if (body === undefined) return { tag: 'err', val: missing(name) };
      return { tag: 'ok', val: { size: body.length } };
    },
    async getData(name: string, start: number, end: number) {
      reads.data += 1;
      const failed = fail(failures.data);
      if (failed && !('stream' in failed)) return failed;
      const body = objects.get(name);
      if (body === undefined) return { tag: 'err', val: missing(name) };
      return {
        tag: 'ok',
        val: (async function* stream() {
          if (failed) {
            // Half of the object arrives, then the stream breaks.
            yield body.subarray(start, Math.floor(end / 2));
            throw new Error(failed.stream);
          }
          yield body.subarray(start, end);
        })(),
      };
    },
    async writeData(name: string, data: AsyncIterable<Uint8Array>) {
      const failed = fail(failures.write);
      if (failed) return failed;
      const chunks: Uint8Array[] = [];
      for await (const chunk of data) chunks.push(chunk);
      const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      objects.set(name, bytes);
      return { tag: 'ok' };
    },
  };
  setGuests({
    objects: {
      async getContainer() {
        return { tag: 'ok', val: container };
      },
      async createContainer() {
        return { tag: 'ok', val: container };
      },
    },
  });
  const text = (name: string) => new TextDecoder().decode(objects.get(name));
  return {
    objects,
    reads,
    failures,
    text,
    lines: (name: string) => text(name).trim().split('\n'),
    /** A collector process: each call is a fresh start with nothing remembered. */
    open: () => openBlobStore(new MeshObjects(), { wait: async () => {} }),
  };
}

const traffic = (from: number) => ({
  topic: 'msh/US/2/e/LongFast/!abcd',
  gatewayId: '!abcd',
  channelId: 'LongFast',
  from,
  ts: '2026-10-01T00:00:00.000Z',
  raw: 'abc',
});

const map = (longName: string) => ({
  topic: 'msh/US/2/map/',
  ts: '2026-10-01T00:00:00.000Z',
  longName,
  shortName: longName.slice(0, 4),
  latitude: 32.15196,
  longitude: -81.61853,
  hwModel: 1,
  firmwareVersion: '2.5.0',
});

const stat = (from: number) => ({
  topic: 'msh/US/2/e/LongFast/!abcd',
  gatewayId: '!abcd',
  channelId: 'LongFast',
  from,
});

const natsMissing = (name: string) => `object '${name}' does not exist`;

afterEach(() => {
  resetGuests();
});

describe('blob store when a read fails', () => {
  test.each<[string, Failure]>([
    ['an error result', { tag: 'err', val: 'internal error: provider unavailable' }],
    ['a thrown error', { throws: 'connection reset' }],
  ])('object-info failing with %s never replaces the traffic history', async (_, failure) => {
    const blobstore = fakeBlobstore();
    const first = await blobstore.open();
    await first.saveTraffic(traffic(1));
    await first.saveTraffic(traffic(2));
    expect(blobstore.lines('traffic.jsonl')).toHaveLength(2);

    // The running collector does not depend on a read at all.
    blobstore.failures.info.push(failure);
    await first.saveTraffic(traffic(3));
    expect(blobstore.lines('traffic.jsonl')).toHaveLength(3);

    // A restarted collector must read the history before it may write.
    const restarted = await blobstore.open();
    await expect(restarted.saveTraffic(traffic(4))).rejects.toThrow(/traffic\.jsonl/);
    expect(blobstore.lines('traffic.jsonl')).toHaveLength(3);

    // The failure was transient: the next message reads the history and appends to it.
    await restarted.saveTraffic(traffic(5));
    const lines = blobstore.lines('traffic.jsonl');
    expect(lines).toHaveLength(4);
    expect(lines.map((line) => JSON.parse(line).from)).toEqual([1, 2, 3, 5]);
  });

  test.each<[string, Failure]>([
    ['an error result', { tag: 'err', val: 'internal error: stream closed' }],
    ['a thrown error', { throws: 'stream closed' }],
    ['a broken stream', { stream: 'failed to read object data: connection reset' }],
    // wash 2.8.0 reports a failed NATS get as a missing object, even though info just found it.
    ['a missing-object answer', { tag: 'err', val: natsMissing('maps.jsonl') }],
  ])('get-data failing with %s never replaces the maps or the stats', async (_, failure) => {
    const blobstore = fakeBlobstore();
    const first = await blobstore.open();
    await first.saveMap(map('ALPHA'));
    await first.saveMap(map('BRAVO'));
    await first.addEncrypted(stat(1));
    await first.addEncrypted(stat(1));
    await first.addEncrypted(stat(2));
    const mapsBefore = blobstore.text('maps.jsonl');
    const statsBefore = blobstore.text('stats.json');
    expect(blobstore.lines('maps.jsonl')).toHaveLength(2);
    expect(JSON.parse(statsBefore)).toHaveLength(2);

    const restarted = await blobstore.open();
    blobstore.failures.data.push(failure);
    await expect(restarted.saveMap(map('CHARLIE'))).rejects.toThrow(/maps\.jsonl/);
    expect(blobstore.text('maps.jsonl')).toBe(mapsBefore);

    blobstore.failures.data.push(failure);
    await expect(restarted.addEncrypted(stat(1))).rejects.toThrow(/stats\.json/);
    expect(blobstore.text('stats.json')).toBe(statsBefore);

    await restarted.saveMap(map('CHARLIE'));
    await restarted.addEncrypted(stat(1));
    expect(blobstore.lines('maps.jsonl').map((line) => JSON.parse(line).longName)).toEqual([
      'ALPHA',
      'BRAVO',
      'CHARLIE',
    ]);
    expect(JSON.parse(blobstore.text('stats.json'))).toEqual([
      expect.objectContaining({ from: 1, count: 3 }),
      expect.objectContaining({ from: 2, count: 1 }),
    ]);
  });

  test('a single missing-object answer for an object that exists is not believed', async () => {
    // wash 2.8.0 maps every NATS info() error to "does not exist", so one such answer proves
    // nothing. The store asks again before it treats the object as absent.
    const blobstore = fakeBlobstore(natsMissing);
    const first = await blobstore.open();
    await first.saveTraffic(traffic(1));
    await first.saveTraffic(traffic(2));

    const restarted = await blobstore.open();
    blobstore.failures.info.push({ tag: 'err', val: natsMissing('traffic.jsonl') });
    await restarted.saveTraffic(traffic(3));
    expect(blobstore.lines('traffic.jsonl').map((line) => JSON.parse(line).from)).toEqual([
      1, 2, 3,
    ]);
  });

  test('metadata without a usable size, or a short read, is a failure and not an empty object', async () => {
    const blobstore = fakeBlobstore();
    const first = await blobstore.open();
    await first.saveTraffic(traffic(1));
    await first.saveTraffic(traffic(2));
    const before = blobstore.text('traffic.jsonl');

    const restarted = await blobstore.open();
    blobstore.failures.info.push({ tag: 'ok', val: {} } as unknown as Failure);
    await expect(restarted.saveTraffic(traffic(3))).rejects.toThrow(/traffic\.jsonl/);
    expect(blobstore.text('traffic.jsonl')).toBe(before);

    blobstore.failures.info.push({
      tag: 'ok',
      val: { size: before.length + 10 },
    } as unknown as Failure);
    await expect(restarted.saveTraffic(traffic(3))).rejects.toThrow(/traffic\.jsonl/);
    expect(blobstore.text('traffic.jsonl')).toBe(before);
  });

  test.each<[string, (name: string) => string]>([
    ['no-such-object', () => 'no-such-object'],
    ["object '<name>' does not exist", natsMissing],
  ])('a genuinely missing object (%s) still starts a fresh file', async (_, missing) => {
    const blobstore = fakeBlobstore(missing);
    const store = await blobstore.open();
    await store.saveTraffic(traffic(1));
    await store.saveMap(map('ALPHA'));
    await store.addEncrypted(stat(1));
    expect(blobstore.lines('traffic.jsonl')).toHaveLength(1);
    expect(blobstore.lines('maps.jsonl')).toHaveLength(1);
    expect(JSON.parse(blobstore.text('stats.json'))).toEqual([
      expect.objectContaining({ from: 1, count: 1 }),
    ]);
  });

  test('each object is read once and then written from memory', async () => {
    const blobstore = fakeBlobstore();
    const first = await blobstore.open();
    await first.saveTraffic(traffic(1));
    const restarted = await blobstore.open();
    blobstore.reads.info = 0;
    blobstore.reads.data = 0;
    for (const from of [2, 3, 4]) await restarted.saveTraffic(traffic(from));
    expect(blobstore.reads).toEqual({ info: 1, data: 1 });
    expect(blobstore.lines('traffic.jsonl')).toHaveLength(4);
  });

  test('a failed write keeps what the store holds and the next write persists it', async () => {
    const blobstore = fakeBlobstore();
    const store = await blobstore.open();
    await store.saveTraffic(traffic(1));
    blobstore.failures.write.push({ tag: 'err', val: 'internal error: write refused' });
    await expect(store.saveTraffic(traffic(2))).rejects.toThrow(/write refused/);
    expect(blobstore.lines('traffic.jsonl')).toHaveLength(1);
    await store.saveTraffic(traffic(3));
    expect(blobstore.lines('traffic.jsonl').map((line) => JSON.parse(line).from)).toEqual([
      1, 2, 3,
    ]);
  });
});

describe('directory store when a read fails', () => {
  const temporary: string[] = [];
  afterEach(async () => {
    for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true });
  });

  // Root reads a file whatever its mode, so the read cannot be made to fail this way.
  test.skipIf(process.getuid?.() === 0)(
    'an unreadable file is an error and keeps its content',
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'mesh-collector-store-'));
      temporary.push(directory);
      const store = await openDirectoryStore(directory);
      await store.saveMap(map('ALPHA'));
      await store.saveMap(map('BRAVO'));
      await store.addEncrypted(stat(1));
      await store.addEncrypted(stat(1));
      const mapPath = join(directory, 'maps.jsonl');
      const statsPath = join(directory, 'stats.json');
      const mapsBefore = await readFile(mapPath, 'utf8');
      const statsBefore = await readFile(statsPath, 'utf8');

      // Write-only: reading fails with EACCES while a rewrite would succeed.
      await chmod(mapPath, 0o200);
      await chmod(statsPath, 0o200);
      await expect(store.saveMap(map('CHARLIE'))).rejects.toThrow(/EACCES/);
      await expect(store.addEncrypted(stat(2))).rejects.toThrow(/EACCES/);
      await chmod(mapPath, 0o600);
      await chmod(statsPath, 0o600);
      expect(await readFile(mapPath, 'utf8')).toBe(mapsBefore);
      expect(await readFile(statsPath, 'utf8')).toBe(statsBefore);

      await store.saveMap(map('CHARLIE'));
      await store.addEncrypted(stat(1));
      expect((await readFile(mapPath, 'utf8')).trim().split('\n')).toHaveLength(3);
      expect(JSON.parse(await readFile(statsPath, 'utf8'))).toEqual([
        expect.objectContaining({ from: 1, count: 3 }),
      ]);
    },
  );

  test('a missing file is an empty history', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mesh-collector-store-'));
    temporary.push(directory);
    const store = await openDirectoryStore(directory);
    await store.saveMap(map('ALPHA'));
    await store.addEncrypted(stat(1));
    expect((await readFile(join(directory, 'maps.jsonl'), 'utf8')).trim().split('\n')).toEqual([
      expect.stringContaining('ALPHA'),
    ]);
    expect(JSON.parse(await readFile(join(directory, 'stats.json'), 'utf8'))).toEqual([
      expect.objectContaining({ from: 1, count: 1 }),
    ]);
  });
});
