import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Contact } from "../types/contact";
import { toTimestamped } from "./merge";

// Mock IndexedDB helpers
vi.mock("../db", () => ({
  getAllContacts: vi.fn(),
  getContact: vi.fn(),
  getActiveContacts: vi.fn(),
  saveContact: vi.fn(),
  deleteContact: vi.fn(),
  getSyncBase: vi.fn(),
  setSyncBase: vi.fn(),
  deleteSyncBase: vi.fn(),
}));

// Mock Supabase client
vi.mock("../lib/supabase", () => ({
  supabase: {
    from: vi.fn(),
    channel: vi.fn(),
    getChannels: vi.fn(() => []),
    removeChannel: vi.fn(),
  },
}));

import * as db from "../db";
import { supabase } from "../lib/supabase";
import { syncAll, subscribeToChanges, unsubscribeFromChanges } from "./supabaseSync";

const userId = "user-123";

const makeContact = (overrides: Partial<Contact> = {}): Contact => ({
  id: "contact-1",
  firstName: "Max",
  lastName: "Mustermann",
  phones: [],
  emails: [],
  addresses: [],
  tags: [],
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: "2024-01-01T00:00:00Z",
  ...overrides,
});

const makeSupabaseChain = (data: unknown[], error: unknown = null) => ({
  select: vi.fn().mockReturnThis(),
  is: vi.fn().mockReturnThis(),
  order: vi.fn().mockResolvedValue({ data, error }),
  upsert: vi.fn().mockResolvedValue({ error: null }),
  delete: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  eq: vi.fn().mockResolvedValue({ error: null }),
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("syncAll", () => {
  it("saves remote-only contact locally", async () => {
    const remoteRow = {
      id: "remote-1",
      first_name: "Max",
      last_name: "Mustermann",
      phones: [],
      emails: [],
      addresses: [],
      tags: [],
      field_timestamps: {},
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z",
    };

    vi.mocked(supabase.from).mockReturnValue(makeSupabaseChain([remoteRow]) as never);
    vi.mocked(db.getAllContacts).mockResolvedValue([]);
    vi.mocked(db.getSyncBase).mockResolvedValue(undefined);

    await syncAll(userId);

    expect(db.saveContact).toHaveBeenCalledWith(expect.objectContaining({ id: "remote-1" }));
    expect(db.setSyncBase).toHaveBeenCalledWith(expect.objectContaining({ id: "remote-1" }));
  });

  it("pushes local-only contact to remote", async () => {
    const local = makeContact({ id: "local-1" });

    vi.mocked(supabase.from).mockReturnValue(makeSupabaseChain([]) as never);
    vi.mocked(db.getAllContacts).mockResolvedValue([local]);
    vi.mocked(db.getSyncBase).mockResolvedValue(undefined);

    await syncAll(userId);

    expect(supabase.from).toHaveBeenCalledWith("contacts");
  });

  it("skips sync when both sides have same updatedAt", async () => {
    const contact = makeContact();
    const remoteRow = {
      id: "contact-1",
      first_name: "Max",
      last_name: "Mustermann",
      phones: [],
      emails: [],
      addresses: [],
      tags: [],
      field_timestamps: {},
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z",
    };

    vi.mocked(supabase.from).mockReturnValue(makeSupabaseChain([remoteRow]) as never);
    vi.mocked(db.getAllContacts).mockResolvedValue([contact]);
    vi.mocked(db.getSyncBase).mockResolvedValue(toTimestamped(contact));

    await syncAll(userId);

    // saveContact should not be called for unchanged contacts
    expect(db.saveContact).not.toHaveBeenCalled();
  });

  it("does not overwrite locally soft-deleted contact with remote active version", async () => {
    // Simulates the race where removeContactFromSupabase (fire-and-forget) hasn't
    // reached Supabase yet, so the contact still appears active on remote.
    const deletedAt = "2024-01-02T00:00:01Z";
    const localSoftDeleted = makeContact({
      id: "contact-1",
      updatedAt: deletedAt,
      deletedAt,
    });
    const remoteRow = {
      id: "contact-1",
      first_name: "Max",
      last_name: "Mustermann",
      phones: [],
      emails: [],
      addresses: [],
      tags: [],
      field_timestamps: {},
      deleted_at: null,
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z", // older than local soft-delete
    };

    vi.mocked(supabase.from).mockReturnValue(makeSupabaseChain([remoteRow]) as never);
    vi.mocked(db.getAllContacts).mockResolvedValue([localSoftDeleted]);
    vi.mocked(db.getSyncBase).mockResolvedValue(undefined);

    await syncAll(userId);

    // Must NOT overwrite IDB with the remote active version
    expect(db.saveContact).not.toHaveBeenCalled();
  });
});

// deviceContactId is a per-device address-book id and must stay local (issue #16)
describe("deviceContactId is local-only", () => {
  const makeRow = (overrides: Record<string, unknown> = {}) => ({
    id: "contact-1",
    first_name: "Max",
    last_name: "Mustermann",
    phones: [],
    emails: [],
    addresses: [],
    tags: [],
    field_timestamps: {},
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
    ...overrides,
  });

  it("does not push deviceContactId to Supabase", async () => {
    const local = makeContact({ id: "local-1", deviceContactId: "device-A" });
    const chain = makeSupabaseChain([]);
    vi.mocked(supabase.from).mockReturnValue(chain as never);
    vi.mocked(db.getAllContacts).mockResolvedValue([local]);

    await syncAll(userId);

    const row = chain.upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(row).not.toHaveProperty("device_contact_id");
    expect(row.field_timestamps).not.toHaveProperty("deviceContactId");
    expect(db.setSyncBase).toHaveBeenCalledWith(expect.not.objectContaining({ deviceContactId: "device-A" }));
  });

  it("ignores a device_contact_id coming from Supabase for remote-only contacts", async () => {
    vi.mocked(supabase.from).mockReturnValue(
      makeSupabaseChain([makeRow({ device_contact_id: "foreign-device-id" })]) as never,
    );
    vi.mocked(db.getAllContacts).mockResolvedValue([]);

    await syncAll(userId);

    const saved = vi.mocked(db.saveContact).mock.calls[0][0];
    expect(saved.deviceContactId).toBeUndefined();
  });

  it("keeps the local deviceContactId when merging with a newer remote version", async () => {
    const local = makeContact({ deviceContactId: "device-A", updatedAt: "2024-01-02T00:00:00Z" });
    const remoteRow = makeRow({
      first_name: "Moritz",
      updated_at: "2024-01-03T00:00:00Z",
      field_timestamps: { firstName: "2024-01-03T00:00:00Z", deviceContactId: "2024-01-03T00:00:00Z" },
    });
    const chain = makeSupabaseChain([remoteRow]);
    vi.mocked(supabase.from).mockReturnValue(chain as never);
    vi.mocked(db.getAllContacts).mockResolvedValue([local]);
    vi.mocked(db.getSyncBase).mockResolvedValue(toTimestamped(makeContact()));

    await syncAll(userId);

    const saved = vi.mocked(db.saveContact).mock.calls[0][0];
    expect(saved.firstName).toBe("Moritz");
    expect(saved.deviceContactId).toBe("device-A");
    const pushed = chain.upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(pushed).not.toHaveProperty("device_contact_id");
  });

  it("keeps the local deviceContactId when a realtime update arrives", async () => {
    const channel = { on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis(), topic: "x" };
    vi.mocked(supabase.channel).mockReturnValue(channel as never);
    vi.mocked(db.getContact).mockResolvedValue(makeContact({ deviceContactId: "device-A" }));
    const onUpdate = vi.fn();

    subscribeToChanges(userId, onUpdate, vi.fn());
    const handler = channel.on.mock.calls[0][2] as (payload: unknown) => Promise<void>;
    await handler({
      eventType: "UPDATE",
      new: makeRow({ first_name: "Moritz", updated_at: "2024-01-03T00:00:00Z", device_contact_id: "device-B" }),
    });

    expect(db.saveContact).toHaveBeenCalledWith(
      expect.objectContaining({ firstName: "Moritz", deviceContactId: "device-A" }),
    );
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ deviceContactId: "device-A" }));
  });
});

describe("subscribeToChanges / unsubscribeFromChanges", () => {
  const makeChannelMock = (topic = "realtime:contacts-changes") => ({
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockReturnThis(),
    topic,
  });

  it("subscribes to postgres_changes on the contacts-changes channel", () => {
    const channel = makeChannelMock();
    vi.mocked(supabase.channel).mockReturnValue(channel as never);
    vi.mocked(supabase.getChannels).mockReturnValue([]);

    subscribeToChanges(userId, vi.fn(), vi.fn());

    expect(supabase.channel).toHaveBeenCalledWith("contacts-changes");
    expect(channel.on).toHaveBeenCalledWith(
      "postgres_changes",
      expect.objectContaining({ event: "*", schema: "public", table: "contacts" }),
      expect.any(Function),
    );
    expect(channel.subscribe).toHaveBeenCalled();
  });

  it("removes a pre-existing channel with the same topic before subscribing", () => {
    const stale = makeChannelMock("realtime:contacts-changes");
    const fresh = makeChannelMock();
    vi.mocked(supabase.getChannels).mockReturnValue([stale] as never);
    vi.mocked(supabase.channel).mockReturnValue(fresh as never);

    subscribeToChanges(userId, vi.fn(), vi.fn());

    expect(supabase.removeChannel).toHaveBeenCalledWith(stale);
  });

  it("does not remove channels with a different topic", () => {
    const other = makeChannelMock("realtime:some-other-topic");
    vi.mocked(supabase.getChannels).mockReturnValue([other] as never);
    vi.mocked(supabase.channel).mockReturnValue(makeChannelMock() as never);

    subscribeToChanges(userId, vi.fn(), vi.fn());

    expect(supabase.removeChannel).not.toHaveBeenCalled();
  });

  it("unsubscribeFromChanges removes the channel from the client registry", () => {
    const channel = makeChannelMock();
    unsubscribeFromChanges(channel as never);
    expect(supabase.removeChannel).toHaveBeenCalledWith(channel);
  });
});
