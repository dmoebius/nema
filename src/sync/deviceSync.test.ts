import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Contact } from "../types/contact";

// Mock Capacitor before importing the module under test
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(),
  },
}));

vi.mock("@capacitor-community/contacts", () => ({
  Contacts: {
    getContacts: vi.fn(),
    getContact: vi.fn(),
    createContact: vi.fn(),
    deleteContact: vi.fn(),
  },
  PhoneType: {
    Mobile: "mobile",
    Home: "home",
    Work: "work",
    Other: "other",
  },
  EmailType: {
    Home: "home",
    Work: "work",
    Other: "other",
  },
  PostalAddressType: {
    Home: "home",
    Work: "work",
    Other: "other",
  },
}));

// uuid: stable IDs for assertions
vi.mock("uuid", () => ({ v4: vi.fn(() => "new-uuid") }));

import { Capacitor } from "@capacitor/core";
import { Contacts } from "@capacitor-community/contacts";
import type { ContactPayload } from "@capacitor-community/contacts";
import { PhoneType } from "@capacitor-community/contacts";
import { syncWithDeviceContacts } from "./deviceSync";

const mockCapacitor = vi.mocked(Capacitor);
const mockContacts = vi.mocked(Contacts);

function makeNemaContact(overrides: Partial<Contact> = {}): Contact {
  return {
    id: "nema-1",
    firstName: "Max",
    lastName: "Mustermann",
    phones: [],
    emails: [],
    addresses: [],
    tags: [],
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeDeviceContact(overrides: Partial<ContactPayload> = {}): ContactPayload {
  return {
    contactId: "device-1",
    name: { given: "Max", family: "Mustermann", display: null, middle: null, prefix: null, suffix: null },
    phones: [],
    emails: [],
    ...overrides,
  };
}

describe("syncWithDeviceContacts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockContacts.createContact.mockResolvedValue({ contactId: "device-new" });
    mockContacts.deleteContact.mockResolvedValue(undefined);
    // Default: no foreign fields to preserve (tests that care override this)
    mockContacts.getContact.mockResolvedValue({ contact: makeDeviceContact() });
  });

  it("returns contacts unchanged when not on native platform", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(false);
    const contacts = [makeNemaContact()];
    const result = await syncWithDeviceContacts(contacts);
    expect(result).toEqual(contacts);
    expect(mockContacts.getContacts).not.toHaveBeenCalled();
  });

  it("returns contacts unchanged when device returns empty list", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    mockContacts.getContacts.mockResolvedValue({ contacts: [] });
    const contacts = [makeNemaContact()];
    const result = await syncWithDeviceContacts(contacts);
    expect(result).toHaveLength(1);
    expect(result[0].deviceContactId).toBeUndefined();
  });

  it("does NOT rewrite the device contact when managed fields already match", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const nemaContact = makeNemaContact({ deviceContactId: "device-1" });
    mockContacts.getContacts.mockResolvedValue({
      contacts: [makeDeviceContact()], // same name, no phones/emails — matches nema
    });

    const result = await syncWithDeviceContacts([nemaContact]);

    // No destructive write, link stays stable
    expect(result[0].deviceContactId).toBe("device-1");
    expect(mockContacts.deleteContact).not.toHaveBeenCalled();
    expect(mockContacts.createContact).not.toHaveBeenCalled();
  });

  it("rewrites device and adopts the NEW device id when managed fields differ", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const nemaContact = makeNemaContact({
      deviceContactId: "device-1",
      phones: [{ id: "p1", type: "mobile", number: "+49 111" }],
    });
    mockContacts.getContacts.mockResolvedValue({
      contacts: [makeDeviceContact()], // device has no phones → differs from nema
    });

    const result = await syncWithDeviceContacts([nemaContact]);

    // delete old + create new, and the new id is persisted (fixes stale-link churn)
    expect(mockContacts.deleteContact).toHaveBeenCalledWith({ contactId: "device-1" });
    expect(mockContacts.createContact).toHaveBeenCalledOnce();
    expect(result[0].deviceContactId).toBe("device-new");
    // Only the local-only device link changed → no updatedAt bump, so no Supabase push
    expect(result[0].updatedAt).toBe(nemaContact.updatedAt);
  });

  it("is idempotent: a second sync after a write-back does not churn the device id", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const nemaContact = makeNemaContact({
      deviceContactId: "device-1",
      phones: [{ id: "p1", type: "mobile", number: "+49 111" }],
    });

    // First sync: device (device-1) has no phones → differ → write → new id "device-new"
    mockContacts.getContacts.mockResolvedValueOnce({ contacts: [makeDeviceContact()] });
    const afterFirst = await syncWithDeviceContacts([nemaContact]);
    expect(afterFirst[0].deviceContactId).toBe("device-new");
    expect(mockContacts.createContact).toHaveBeenCalledTimes(1);

    // Device now reflects nema's data under the new id
    mockContacts.getContacts.mockResolvedValueOnce({
      contacts: [
        makeDeviceContact({
          contactId: "device-new",
          phones: [{ type: PhoneType.Mobile, number: "+49 111", isPrimary: false, label: null }],
        }),
      ],
    });

    // Second sync: managed fields match → no further delete/create, id stays stable
    const afterSecond = await syncWithDeviceContacts(afterFirst);
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0].deviceContactId).toBe("device-new");
    expect(mockContacts.createContact).toHaveBeenCalledTimes(1); // still 1, no churn
    expect(mockContacts.deleteContact).toHaveBeenCalledTimes(1);
  });

  it("preserves non-managed device fields (name parts, birthday, note, address, photo) on write-back", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const nemaContact = makeNemaContact({
      deviceContactId: "device-1",
      phones: [{ id: "p1", type: "mobile", number: "+49 111" }], // differs → forces write
    });
    mockContacts.getContacts.mockResolvedValue({ contacts: [makeDeviceContact()] });

    // Full device entry read back before delete — holds fields nema does not manage
    mockContacts.getContact.mockResolvedValue({
      contact: {
        contactId: "device-1",
        name: { given: "Max", family: "Mustermann", middle: "Peter", display: null, prefix: null, suffix: null },
        birthday: { day: 15, month: 6, year: 1990 },
        note: "Wichtige Notiz",
        urls: ["https://example.com", null],
        postalAddresses: [
          {
            type: "home",
            label: null,
            isPrimary: false,
            street: "Domstr. 1",
            neighborhood: null,
            city: "Köln",
            region: null,
            postcode: "50667",
            country: "DE",
          },
        ],
        image: { base64String: "BASE64DATA" },
      } as unknown as ContactPayload,
    });

    await syncWithDeviceContacts([nemaContact]);

    const created = mockContacts.createContact.mock.calls[0][0].contact;
    // Managed field still written
    expect(created.phones?.[0].number).toBe("+49 111");
    // Foreign fields preserved
    expect(created.name?.middle).toBe("Peter");
    expect(created.birthday).toEqual({ day: 15, month: 6, year: 1990 });
    expect(created.note).toBe("Wichtige Notiz");
    expect(created.urls).toEqual(["https://example.com"]); // nulls filtered out
    expect(created.postalAddresses?.[0].city).toBe("Köln");
    expect(created.image?.base64String).toBe("BASE64DATA");
  });

  it("matches by name (unique) and sets deviceContactId, fills empty fields additively", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const nemaContact = makeNemaContact(); // no deviceContactId
    mockContacts.getContacts.mockResolvedValue({
      contacts: [
        makeDeviceContact({
          phones: [{ type: PhoneType.Mobile, number: "+49 221 123456", isPrimary: true, label: null }],
          emails: [],
        }),
      ],
    });

    const result = await syncWithDeviceContacts([nemaContact]);

    expect(result[0].deviceContactId).toBe("device-1");
    // Phones filled from device (nema was empty)
    expect(result[0].phones).toHaveLength(1);
    expect(result[0].phones[0].number).toBe("+49 221 123456");
  });

  it("does NOT overwrite existing nema phones on name match", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const existingPhone = { id: "p1", type: "mobile" as const, number: "+49 0000" };
    const nemaContact = makeNemaContact({ phones: [existingPhone] });
    mockContacts.getContacts.mockResolvedValue({
      contacts: [
        makeDeviceContact({
          phones: [{ type: PhoneType.Mobile, number: "+49 NEW", isPrimary: true, label: null }],
        }),
      ],
    });

    const result = await syncWithDeviceContacts([nemaContact]);

    // Existing nema phone preserved (additive: only fill if empty)
    expect(result[0].phones[0].number).toBe("+49 0000");
  });

  it("imports duplicate name matches as new nema contacts without auto-link", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    // Two nema contacts with same name
    const c1 = makeNemaContact({ id: "nema-1" });
    const c2 = makeNemaContact({ id: "nema-2" });
    mockContacts.getContacts.mockResolvedValue({
      contacts: [makeDeviceContact()],
    });

    const result = await syncWithDeviceContacts([c1, c2]);

    // Original two remain unchanged (no deviceContactId set)
    const original = result.filter((c) => c.id === "nema-1" || c.id === "nema-2");
    expect(original).toHaveLength(2);
    expect(original[0].deviceContactId).toBeUndefined();
    expect(original[1].deviceContactId).toBeUndefined();

    // New contact imported with deviceContactId
    const imported = result.find((c) => c.id !== "nema-1" && c.id !== "nema-2");
    expect(imported).toBeDefined();
    expect(imported!.deviceContactId).toBe("device-1");
  });

  it("fills company from device when nema company is empty on name match", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const nemaContact = makeNemaContact({ company: undefined });
    mockContacts.getContacts.mockResolvedValue({
      contacts: [
        makeDeviceContact({
          organization: { company: "ACME GmbH", jobTitle: null, department: null },
        }),
      ],
    });

    const result = await syncWithDeviceContacts([nemaContact]);

    expect(result[0].company).toBe("ACME GmbH");
  });

  it("does NOT overwrite existing nema company on name match", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const nemaContact = makeNemaContact({ company: "Existing Co." });
    mockContacts.getContacts.mockResolvedValue({
      contacts: [
        makeDeviceContact({
          organization: { company: "Device Co.", jobTitle: null, department: null },
        }),
      ],
    });

    const result = await syncWithDeviceContacts([nemaContact]);

    expect(result[0].company).toBe("Existing Co.");
  });

  it("skips device contacts with no id", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    // Cast to bypass strict typing — simulates malformed device data at runtime
    const contactWithoutId = { ...makeDeviceContact(), contactId: "" } as ContactPayload;
    mockContacts.getContacts.mockResolvedValue({ contacts: [contactWithoutId] });
    const contacts = [makeNemaContact()];
    // Guard in deviceSync.ts: `if (!dcId) continue;`
    // Empty string is falsy — treated same as missing id
    const result = await syncWithDeviceContacts(contacts);
    expect(result[0].deviceContactId).toBeUndefined();
  });
});
