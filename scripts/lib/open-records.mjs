// A trade closed by a test is dated today. Before the Journal start date it is
// shown in Trade Archive, so screen tests open whichever page holds today's trades.
import { JOURNAL_START } from '../../src/services/journalFilters.js';
export async function openTodaysRecords(page) {
  if (Date.now() >= JOURNAL_START) return;
  await page.getByRole('button', { name: 'Open menu' }).first().click();
  await page.locator('.mentor-mobile-drawer:visible').getByRole('button', { name: /Trade Archive/ }).click();
  await page.getByRole('heading', { name: 'Trade Archive' }).waitFor();
}
