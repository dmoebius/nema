import { Capacitor } from "@capacitor/core";
import { Contacts } from "@capacitor-community/contacts";
import type {
  PhoneType as CapPhoneType,
  EmailType as CapEmailType,
  ContactPayload,
} from "@capacitor-community/contacts";
import type { Contact, Phone, Email } from "../types/contact";
import { v4 as uuidv4 } from "uuid";

// Normalize a name to a canonical key for matching
function normalizeName(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`.trim().toLowerCase();
}

// Map a Capacitor phone type to nema PhoneType
function mapPhoneType(type: CapPhoneType | undefined): Phone["type"] {
  if (!type) return "mobile";
  const t = type.toLowerCase();
  if (t.includes("mobile") || t.includes("cell")) return "mobile";
  if (t.includes("home")) return "home";
  if (t.includes("work")) return "work";
  return "other";
}

// Map a Capacitor email type to nema EmailType
function mapEmailType(type: CapEmailType | undefined): Email["type"] {
  if (!type) return "home";
  const t = type.toLowerCase();
  if (t.includes("home")) return "home";
  if (t.includes("work")) return "work";
  return "other";
}

// Map nema phone type to Capacitor PhoneType enum value
function toCapPhoneType(type: Phone["type"]): CapPhoneType {
  const map: Record<Phone["type"], CapPhoneType> = {
    mobile: "mobile" as CapPhoneType,
    home: "home" as CapPhoneType,
    work: "work" as CapPhoneType,
    other: "other" as CapPhoneType,
  };
  return map[type];
}

// Map nema email type to Capacitor EmailType enum value
function toCapEmailType(type: Email["type"]): CapEmailType {
  const map: Record<Email["type"], CapEmailType> = {
    home: "home" as CapEmailType,
    work: "work" as CapEmailType,
    other: "other" as CapEmailType,
  };
  return map[type];
}

/**
 * Compares the nema-managed fields (name, company, phones, emails) of a device
 * contact against a nema contact. Foreign device fields (birthday, note, postal
 * address, photo, …) are intentionally ignored — they are not managed by nema and
 * must not trigger a write-back. Returns true when the device already reflects
 * nema's managed data, in which case the destructive delete+recreate can be skipped.
 */
function deviceMatchesNema(device: ContactPayload, contact: Contact): boolean {
  if ((device.name?.given ?? "") !== contact.firstName) return false;
  if ((device.name?.family ?? "") !== contact.lastName) return false;
  if ((device.organization?.company ?? "") !== (contact.company ?? "")) return false;

  const devPhones = device.phones ?? [];
  if (devPhones.length !== contact.phones.length) return false;
  for (let i = 0; i < contact.phones.length; i++) {
    if (mapPhoneType(devPhones[i].type) !== contact.phones[i].type) return false;
    if ((devPhones[i].number ?? "") !== contact.phones[i].number) return false;
  }

  const devEmails = device.emails ?? [];
  if (devEmails.length !== contact.emails.length) return false;
  for (let i = 0; i < contact.emails.length; i++) {
    if (mapEmailType(devEmails[i].type) !== contact.emails[i].type) return false;
    if ((devEmails[i].address ?? "") !== contact.emails[i].address) return false;
  }

  return true;
}

/**
 * Bidirectional sync between nema contacts and the native device address book.
 * Only runs on native platforms. Soft-deleted contacts are skipped entirely.
 *
 * @param nemaContacts - Current active (non-deleted) nema contacts
 * @returns Updated contacts array (with new deviceContactId assignments and/or new imports)
 */
export async function syncWithDeviceContacts(nemaContacts: Contact[]): Promise<Contact[]> {
  if (!Capacitor.isNativePlatform()) return nemaContacts;

  // Read all device contacts
  const { contacts: deviceContacts } = await Contacts.getContacts({
    projection: {
      name: true,
      phones: true,
      emails: true,
      organization: true,
    },
  });

  // Build lookup maps for nema contacts
  // Active contacts only (soft-deleted are excluded from input)
  const byDeviceId = new Map<string, Contact>();
  const byNormalizedName = new Map<string, Contact[]>();

  for (const c of nemaContacts) {
    if (c.deviceContactId) {
      byDeviceId.set(c.deviceContactId, c);
    }
    const key = normalizeName(c.firstName, c.lastName);
    if (!byNormalizedName.has(key)) byNormalizedName.set(key, []);
    byNormalizedName.get(key)!.push(c);
  }

  // Track which nema contacts were updated
  const updatedContacts = new Map<string, Contact>(nemaContacts.map((c) => [c.id, { ...c }]));

  // Contacts to add as new nema entries (duplicate name matches)
  const toAdd: Contact[] = [];

  for (const dc of deviceContacts) {
    const dcId = dc.contactId;
    if (!dcId) continue;

    const dcFirstName = dc.name?.given ?? "";
    const dcLastName = dc.name?.family ?? "";

    // Step 1: match by deviceContactId
    const existingByDeviceId = byDeviceId.get(dcId);
    if (existingByDeviceId) {
      const current = updatedContacts.get(existingByDeviceId.id)!;
      // Push nema's version to the device only when the managed fields actually differ.
      // createContact mints a NEW id (the plugin cannot update in place), so we persist it
      // as the new deviceContactId — otherwise the stored id goes stale, the next sync falls
      // through to name matching, and we get churn (and re-imports on duplicate names).
      // deviceContactId is local-only (not synced via Supabase, see #16), so updatedAt is
      // deliberately NOT bumped here: no synced field changed, nothing needs to be pushed.
      if (!deviceMatchesNema(dc, current)) {
        const newDeviceId = await writeNemaContactToDevice(current, dcId);
        updatedContacts.set(current.id, { ...current, deviceContactId: newDeviceId });
      }
      continue;
    }

    // Step 2: match by normalized name
    const nameKey = normalizeName(dcFirstName, dcLastName);
    const nameMatches = byNormalizedName.get(nameKey) ?? [];

    if (nameMatches.length === 1) {
      // Unique name match: link and fill empty nema fields additively
      const nemaContact = updatedContacts.get(nameMatches[0].id)!;
      const linked: Contact = {
        ...nemaContact,
        deviceContactId: dcId,
        // Additive fill: only set if empty in nema
        phones:
          nemaContact.phones.length > 0
            ? nemaContact.phones
            : (dc.phones ?? []).map((p) => ({
                id: uuidv4(),
                type: mapPhoneType(p.type),
                number: p.number ?? "",
              })),
        emails:
          nemaContact.emails.length > 0
            ? nemaContact.emails
            : (dc.emails ?? []).map((e) => ({
                id: uuidv4(),
                type: mapEmailType(e.type),
                address: e.address ?? "",
              })),
        company: nemaContact.company ?? dc.organization?.company ?? undefined,
        updatedAt: new Date().toISOString(),
      };
      // Write nema's managed fields back to device only if they differ from what the
      // device holds (e.g. the additive fill may have just adopted the device values).
      // Skipping the no-op write keeps deviceContactId stable across syncs.
      if (deviceMatchesNema(dc, linked)) {
        updatedContacts.set(nemaContact.id, linked);
      } else {
        const newDeviceId = await writeNemaContactToDevice(linked, dcId);
        updatedContacts.set(nemaContact.id, { ...linked, deviceContactId: newDeviceId });
      }
    } else if (nameMatches.length > 1) {
      // Duplicate name match: import as new nema contact, no auto-link
      const now = new Date().toISOString();
      const newContact: Contact = {
        id: uuidv4(),
        firstName: dcFirstName,
        lastName: dcLastName,
        company: dc.organization?.company ?? undefined,
        phones: (dc.phones ?? []).map((p) => ({
          id: uuidv4(),
          type: mapPhoneType(p.type),
          number: p.number ?? "",
        })),
        emails: (dc.emails ?? []).map((e) => ({
          id: uuidv4(),
          type: mapEmailType(e.type),
          address: e.address ?? "",
        })),
        addresses: [],
        tags: [],
        deviceContactId: dcId,
        createdAt: now,
        updatedAt: now,
      };
      toAdd.push(newContact);
    }
    // nameMatches.length === 0: device-only contact, not imported automatically
  }

  const result = Array.from(updatedContacts.values());
  return [...result, ...toAdd];
}

/**
 * Write nema-managed fields back to a device contact and return the resulting
 * device contact id.
 *
 * The Capacitor Contacts plugin has no in-place update (by design — see upstream
 * RFC capacitor-community/contacts#86), so we delete + recreate. createContact
 * mints a NEW id, which the caller must persist as the new deviceContactId.
 *
 * nema manages only name, phones, emails and company. All other device fields
 * (extended name parts, birthday, note, urls, postal addresses, photo) are read
 * back from the existing entry beforehand and re-applied, so the recreate does not
 * silently drop data the user maintains on the device.
 */
async function writeNemaContactToDevice(contact: Contact, deviceContactId: string): Promise<string> {
  // Read foreign (non-managed) fields before deleting so we can preserve them.
  let preserved: ContactPayload | undefined;
  try {
    const { contact: existing } = await Contacts.getContact({
      contactId: deviceContactId,
      projection: { name: true, birthday: true, note: true, urls: true, postalAddresses: true, image: true },
    });
    preserved = existing;
  } catch {
    // Entry may already be gone (e.g. deleted on the device) — recreate without preserved data.
  }

  // Delete the old device contact entry first
  await Contacts.deleteContact({ contactId: deviceContactId });

  // BirthdayPayload allows partial/null fields; BirthdayInput requires day + month.
  const preservedBirthday =
    preserved?.birthday && preserved.birthday.day != null && preserved.birthday.month != null
      ? { day: preserved.birthday.day, month: preserved.birthday.month, year: preserved.birthday.year ?? undefined }
      : undefined;

  // Recreate with nema-managed fields + preserved non-managed device fields
  const { contactId: newDeviceId } = await Contacts.createContact({
    contact: {
      name: {
        given: contact.firstName,
        family: contact.lastName,
        // Preserve extended name parts nema does not manage
        middle: preserved?.name?.middle ?? null,
        prefix: preserved?.name?.prefix ?? null,
        suffix: preserved?.name?.suffix ?? null,
      },
      phones: contact.phones.map((p) => ({
        type: toCapPhoneType(p.type),
        number: p.number,
        isPrimary: false,
      })),
      emails: contact.emails.map((e) => ({
        type: toCapEmailType(e.type),
        address: e.address,
        isPrimary: false,
      })),
      organization: contact.company ? { company: contact.company, jobTitle: null, department: null } : undefined,
      // Preserved non-managed fields
      birthday: preservedBirthday,
      note: preserved?.note ?? undefined,
      urls: preserved?.urls?.filter((u): u is string => u != null),
      postalAddresses: preserved?.postalAddresses?.map((a) => ({
        type: a.type,
        label: a.label,
        isPrimary: a.isPrimary ?? undefined,
        street: a.street,
        neighborhood: a.neighborhood,
        city: a.city,
        region: a.region,
        postcode: a.postcode,
        country: a.country,
      })),
      image: preserved?.image?.base64String ? { base64String: preserved.image.base64String } : undefined,
    },
  });

  return newDeviceId;
}
