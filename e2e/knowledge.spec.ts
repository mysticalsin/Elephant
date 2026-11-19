import { deflateSync } from 'node:zlib';
import { ADMIN_STATE, expect, test } from './fixtures';

test.use({ storageState: ADMIN_STATE });

function png(red: number, green: number, blue: number): Buffer {
  const crc32 = (data: Buffer) => {
    let value = ~0;
    for (const byte of data) {
      value ^= byte;
      for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
    }
    const out = Buffer.alloc(4);
    out.writeUInt32BE(~value >>> 0);
    return out;
  };
  const chunk = (tag: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(tag), data]);
    return Buffer.concat([length, body, crc32(body)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from([0, red, green, blue]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A one-page PDF whose content stream is a comment, so the text layer is empty. */
function scannedPdf(mark: string): Buffer {
  const stream = `% ${mark}\n`;
  const objects = [
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
    '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n',
    `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R/Resources<<>>>>endobj\n`,
    `4 0 obj<</Length ${Buffer.byteLength(stream)}>>stream\n${stream}endstream\nendobj\n`,
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(body.length);
    body += object;
  }
  const xrefAt = body.length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  return Buffer.from(
    `${body}${xref}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`,
  );
}

test('picker, paste, drop and a rejected file', async ({ page }) => {
  const stamp = Date.now().toString(36);
  await page.goto('/admin/knowledge');
  await expect(page.getByRole('heading', { name: 'Bid Pipeline' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bid Pipeline' })).toBeVisible();
  const picker = page.locator('#knowledge-file');
  await picker.focus();
  await expect(picker).toBeFocused();

  await picker.setInputFiles({
    name: `picker-${stamp}.txt`,
    mimeType: 'text/plain',
    buffer: Buffer.from(`Northwind keeps the regional proposal ${stamp} picker\n`),
  });
  await expect(page.getByText(`picker-${stamp}.txt`)).toBeVisible();
  await expect(page.getByText('Uploaded').first()).toBeVisible();

  await page.getByLabel('Paste').fill(`Northwind keeps the regional proposal ${stamp} paste`);
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText('pasted.txt')).toBeVisible();

  await page.getByTestId('knowledge-drop').evaluate((el, text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], 'dropped.txt', { type: 'text/plain' }));
    for (const type of ['dragenter', 'dragover', 'drop'] as const) {
      el.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
    }
  }, `Northwind keeps the regional proposal ${stamp} drop\n`);
  await expect(page.getByText('dropped.txt')).toBeVisible();

  await picker.setInputFiles({
    name: 'empty.txt',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(0),
  });
  await expect(page.getByText('That file is empty')).toBeVisible();

  await picker.setInputFiles({
    name: 'note.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<p>Northwind</p>'),
  });
  await expect(page.getByText('That file type is not supported')).toBeVisible();
});

test('a scan is reviewed before it is saved', async ({ page }) => {
  test.setTimeout(180_000);
  const stamp = Date.now().toString(36);
  const title = `Scan ${stamp}`;
  await page.goto('/admin/knowledge');
  await page.getByLabel('Title').fill(title);
  await page.locator('#knowledge-file').setInputFiles({
    name: `scan-${stamp}.png`,
    mimeType: 'image/png',
    buffer: png(stamp.charCodeAt(0) % 200, 20, 40),
  });
  const text = page.getByLabel('Text');
  await expect(text).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(/Confidence \d+/)).toBeVisible();
  await text.fill(`Northwind keeps the regional proposal ${stamp} scan`);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Uploaded')).toBeVisible();
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Bid Pipeline');
  await expect(page.getByText('OCR', { exact: true })).toBeVisible();
  await expect(page.getByText(`Northwind keeps the regional proposal ${stamp} scan`)).toBeVisible();
});

test('a textless pdf is reviewed before it is saved', async ({ page }) => {
  test.setTimeout(180_000);
  const stamp = Date.now().toString(36);
  const title = `Pages ${stamp}`;
  await page.goto('/admin/knowledge');
  await page.getByLabel('Title').fill(title);
  await page.locator('#knowledge-file').setInputFiles({
    name: `pages-${stamp}.pdf`,
    mimeType: 'application/pdf',
    buffer: scannedPdf(stamp),
  });
  await expect(page.getByLabel('Text')).toBeVisible({ timeout: 120_000 });
  await page.getByLabel('Text').fill(`Northwind keeps the regional proposal ${stamp} pages`);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Uploaded')).toBeVisible();
});

test('the page fits at 375, 768 and 1440 in light and dark', async ({ page }) => {
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/admin/knowledge');
      await page.evaluate((value) => localStorage.setItem('vision-theme', value), theme);
      await page.reload();
      await page.getByLabel('Paste').fill('Northwind keeps the regional proposal');
      const region = page.getByTestId('knowledge-page');
      const overflow = await region.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow, `${theme} ${width}`).toBeLessThanOrEqual(1);
      const box = await region.boundingBox();
      const drop = await page.getByTestId('knowledge-drop').boundingBox();
      expect(box, `${theme} ${width} box`).not.toBeNull();
      expect(drop, `${theme} ${width} drop`).not.toBeNull();
      if (!box || !drop) continue;
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      expect(drop.width).toBeGreaterThan(100);
      expect(drop.x).toBeGreaterThanOrEqual(0);
      expect(drop.x + drop.width).toBeLessThanOrEqual(width + 1);
    }
  }
});
