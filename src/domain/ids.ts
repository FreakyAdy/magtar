import type { EntityId, ISODateTime } from "./contracts";

export type IdFactory = (prefix: string) => EntityId;

export const createEntityId: IdFactory = (prefix) => {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `${prefix}_${uuid}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
};

export const currentTimestamp = (): ISODateTime => new Date().toISOString();
