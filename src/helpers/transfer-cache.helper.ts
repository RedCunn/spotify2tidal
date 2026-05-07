import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type CachedTransferType = "albums" | "artists" | "playlists";

interface CachedTransferRecord<TItem> {
  id: string;
  item: TItem;
  transferred: boolean;
  transferredAt?: string;
  updatedAt: string;
}

const CACHE_DIR = join(process.cwd(), ".tmp");
const CACHE_TYPES: CachedTransferType[] = ["playlists", "albums", "artists"];

const getCachePath = (type: CachedTransferType): string => {
  return join(CACHE_DIR, `${type}.json`);
};

const ensureCacheDir = (): void => {
  if (!existsSync(CACHE_DIR)) {
    mkdirSync(CACHE_DIR, { recursive: true });
  }
};

const readRecords = <TItem>(type: CachedTransferType): CachedTransferRecord<TItem>[] => {
  const cachePath = getCachePath(type);

  if (!existsSync(cachePath)) {
    return [];
  }

  try {
    return JSON.parse(readFileSync(cachePath, "utf8")) as CachedTransferRecord<TItem>[];
  } catch {
    return [];
  }
};

const writeRecords = <TItem>(
  type: CachedTransferType,
  records: CachedTransferRecord<TItem>[],
): void => {
  ensureCacheDir();
  writeFileSync(getCachePath(type), `${JSON.stringify(records, null, 2)}\n`, "utf8");
};

export const getTransferCacheStatus = (): {
  collectionsExist: boolean;
  collections: Record<CachedTransferType, { count: number; exists: boolean; updatedAt?: string }>;
} => {
  const collections = CACHE_TYPES.reduce(
    (status, type) => {
      const cachePath = getCachePath(type);
      const exists = existsSync(cachePath);
      const records = exists ? readRecords<unknown>(type) : [];

      status[type] = {
        count: records.length,
        exists,
        updatedAt: exists ? statSync(cachePath).mtime.toISOString() : undefined,
      };
      return status;
    },
    {} as Record<CachedTransferType, { count: number; exists: boolean; updatedAt?: string }>,
  );

  return {
    collections,
    collectionsExist: CACHE_TYPES.every((type) => collections[type].exists),
  };
};

export const getCachedSpotifyTransferItems = <TItem>(type: CachedTransferType): TItem[] => {
  return readRecords<TItem>(type).map((record) => record.item);
};

export const upsertSpotifyTransferItems = <TItem>(
  type: CachedTransferType,
  items: TItem[],
  getId: (item: TItem) => string,
): void => {
  const now = new Date().toISOString();
  const records = readRecords<TItem>(type);
  const recordById = new Map(records.map((record) => [record.id, record]));

  for (const item of items) {
    const id = getId(item);
    const existingRecord = recordById.get(id);
    recordById.set(id, {
      id,
      item,
      transferred: existingRecord?.transferred ?? false,
      transferredAt: existingRecord?.transferredAt,
      updatedAt: now,
    });
  }

  writeRecords(type, Array.from(recordById.values()));
};

export const getUntransferredSpotifyItems = <TItem>(type: CachedTransferType): TItem[] => {
  return readRecords<TItem>(type)
    .filter((record) => !record.transferred)
    .map((record) => record.item);
};

export const markSpotifyTransferItemsTransferred = (
  type: CachedTransferType,
  itemIds: string[],
): void => {
  if (itemIds.length === 0) {
    return;
  }

  const transferredIds = new Set(itemIds);
  const now = new Date().toISOString();
  const records = readRecords<unknown>(type).map((record) => {
    if (!transferredIds.has(record.id)) {
      return record;
    }

    return {
      ...record,
      transferred: true,
      transferredAt: now,
      updatedAt: now,
    };
  });

  writeRecords(type, records);
};
