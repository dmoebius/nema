import { test, expect } from "@playwright/test";
import { ContactListPage } from "../pages/ContactListPage";
import { ContactEditPage } from "../pages/ContactEditPage";
import { ContactDetailPage } from "../pages/ContactDetailPage";
import type { ContactData } from "../pages/ContactEditPage";

// Unique suffix per run to avoid collisions with existing test data
const RUN_ID = Date.now();

const CONTACT: ContactData = {
  firstName: "Filter",
  lastName: `Test-${RUN_ID}`,
  tags: ["FilterE2E"],
};

const contactDisplay = `${CONTACT.lastName}, ${CONTACT.firstName}`;

async function createContact(
  page: import("@playwright/test").Page,
  listPage: ContactListPage,
  contact: ContactData,
): Promise<void> {
  await listPage.clickAddContact();
  const editPage = new ContactEditPage(page);
  await expect(editPage.heading).toBeVisible();
  await editPage.fill(contact);
  await editPage.save();
  await expect(page).toHaveURL(/\/contacts\/[^/]+$/);
}

test.describe("contact filter empty-state shortcuts", () => {
  test("empty 'Ausgeblendete' view offers a link back to active contacts", async ({ page }) => {
    const listPage = new ContactListPage(page);

    await listPage.goto();
    await listPage.waitForReady();

    // Switch to the deleted view and clear it out so there are no hidden contacts
    await listPage.toggleShowDeleted();
    await listPage.emptyDeletedView();

    // Empty message + shortcut link are shown
    await expect(listPage.emptyDeletedState).toBeVisible();
    await expect(listPage.showAllActiveLink).toBeVisible();

    // Clicking the link deactivates the "Ausgeblendete" filter → back to active view
    await listPage.showAllActiveLink.click();
    await expect(listPage.fab).toBeVisible();
    await expect(listPage.searchInput).toBeVisible();
    await expect(listPage.emptyDeletedState).not.toBeVisible();
  });

  test("search clear icon and 'Alle Filter löschen' link reset the active filters", async ({ page }) => {
    const listPage = new ContactListPage(page);

    await listPage.goto();
    await listPage.waitForReady();

    // Need at least one active contact to prove filters get reset
    await createContact(page, listPage, CONTACT);
    const detailPage = new ContactDetailPage(page);
    await detailPage.navigateBack();
    await expect(page).toHaveURL("/");
    await expect(listPage.contactRow(contactDisplay)).toBeVisible();

    // Clear-icon (X) is hidden while the field is empty, appears once typed into
    await expect(listPage.searchClearButton).not.toBeVisible();
    await listPage.search("Filter");
    await expect(listPage.searchClearButton).toBeVisible();
    await expect(listPage.contactRow(contactDisplay)).toBeVisible();

    // Clicking the X empties the search field
    await listPage.searchClearButton.click();
    await expect(listPage.searchInput).toHaveValue("");
    await expect(listPage.searchClearButton).not.toBeVisible();

    // A search with no matches shows the empty message + "Alle Filter löschen" link
    await listPage.search(`ZZZ-no-match-${RUN_ID}`);
    await expect(listPage.emptyFilteredState).toBeVisible();
    await expect(listPage.clearFiltersLink).toBeVisible();

    // Clicking the link clears all filters → search emptied, contact visible again
    await listPage.clearFiltersLink.click();
    await expect(listPage.searchInput).toHaveValue("");
    await expect(listPage.contactRow(contactDisplay)).toBeVisible();

    // Cleanup — soft-delete then permanently delete the test contact
    await listPage.contactRow(contactDisplay).click();
    await expect(page).toHaveURL(/\/contacts\/[^/]+$/);
    await detailPage.deleteContact();
    await expect(page).toHaveURL("/");
    await listPage.waitForReady();
    await listPage.waitForSyncSettled();
    await listPage.toggleShowDeleted();
    await listPage.waitForSyncSettled();
    await listPage.permanentDeleteButtonByLabel(contactDisplay).click();
    await expect(listPage.contactRow(contactDisplay)).not.toBeVisible();
  });
});
