import type { Page, Locator } from "@playwright/test";

export class ContactListPage {
  readonly page: Page;
  readonly fab: Locator;
  readonly syncSpinner: Locator;
  readonly emptyState: Locator;
  readonly showDeletedChip: Locator;
  readonly emptyDeletedState: Locator;
  readonly emptyFilteredState: Locator;
  readonly searchInput: Locator;
  readonly searchClearButton: Locator;
  readonly showAllActiveLink: Locator;
  readonly clearFiltersLink: Locator;

  constructor(page: Page) {
    this.page = page;
    this.fab = page.getByRole("button", { name: "Kontakt hinzufügen" });
    this.syncSpinner = page.getByRole("progressbar", { name: "Synchronisierung läuft" });
    this.emptyState = page.getByText("Noch keine Kontakte?");
    this.showDeletedChip = page.getByRole("button", { name: "Ausgeblendete" });
    this.emptyDeletedState = page.getByText("Keine ausgeblendeten Kontakte");
    this.emptyFilteredState = page.getByText("Keine Kontakte gefunden");
    this.searchInput = page.getByPlaceholder("Suchen…");
    this.searchClearButton = page.getByRole("button", { name: "Suche löschen" });
    this.showAllActiveLink = page.getByRole("button", { name: "Alle aktiven Kontakte anzeigen" });
    this.clearFiltersLink = page.getByRole("button", { name: "Alle Filter löschen" });
  }

  async goto() {
    await this.page.goto("/");
  }

  async waitForReady() {
    await this.fab.waitFor({ state: "visible" });
  }

  /** Wait for any in-flight Supabase sync to settle. Safe if spinner never appears. */
  async waitForSyncSettled() {
    const appeared = await this.syncSpinner
      .waitFor({ state: "visible", timeout: 2000 })
      .then(() => true)
      .catch(() => false);
    if (appeared) {
      await this.syncSpinner.waitFor({ state: "hidden" });
    }
  }

  async waitForSyncComplete() {
    await this.syncSpinner.waitFor({ state: "visible" });
    await this.syncSpinner.waitFor({ state: "hidden" });
  }

  async clickAddContact() {
    await this.fab.click();
  }

  contactRow(fullName: string): Locator {
    return this.page.getByText(fullName);
  }

  async contactRowIndex(fullName: string): Promise<number> {
    const box = await this.contactRow(fullName).boundingBox();
    if (!box) throw new Error(`Contact row not found: ${fullName}`);
    return box.y;
  }

  async toggleShowDeleted() {
    await this.showDeletedChip.waitFor({ state: "visible" });
    await this.showDeletedChip.click();
  }

  async search(query: string) {
    await this.searchInput.fill(query);
  }

  /**
   * Permanently delete every contact currently in the deleted view until it is
   * empty. Used to establish a deterministic "no hidden contacts" state despite
   * leftover soft-deleted contacts from other specs sharing the Supabase DB.
   * Assumes the deleted view is already open.
   */
  async emptyDeletedView() {
    // Safety bound to avoid an infinite loop if a delete never settles.
    for (let i = 0; i < 100; i++) {
      await this.waitForSyncSettled();
      if (await this.emptyDeletedState.isVisible()) return;
      const deleteBtn = this.permanentDeleteButtonByLabel();
      if ((await deleteBtn.count()) === 0) {
        await this.emptyDeletedState.waitFor({ state: "visible" });
        return;
      }
      await deleteBtn.click();
      await this.page.waitForTimeout(300);
    }
    throw new Error("emptyDeletedView: deleted view still not empty after 100 iterations");
  }

  restoreButton(fullName: string): Locator {
    return this.page
      .locator(`text=${fullName}`)
      .locator("..")
      .locator("..")
      .getByRole("button", { name: "Kontakt wiederherstellen" });
  }

  permanentDeleteButton(fullName: string): Locator {
    return this.page
      .locator(`text=${fullName}`)
      .locator("..")
      .locator("..")
      .getByRole("button", { name: "Kontakt endgültig löschen" });
  }

  restoreButtonByLabel(fullName?: string): Locator {
    if (fullName) {
      const [last, first] = fullName.split(", ");
      const name = [first, last].filter(Boolean).join(" ");
      return this.page.getByRole("button", { name: `Kontakt wiederherstellen: ${name}` });
    }
    return this.page.getByRole("button", { name: /Kontakt wiederherstellen/ }).first();
  }

  permanentDeleteButtonByLabel(fullName?: string): Locator {
    if (fullName) {
      const [last, first] = fullName.split(", ");
      const name = [first, last].filter(Boolean).join(" ");
      return this.page.getByRole("button", { name: `Kontakt endgültig löschen: ${name}` });
    }
    return this.page.getByRole("button", { name: /Kontakt endgültig löschen/ }).first();
  }
}
