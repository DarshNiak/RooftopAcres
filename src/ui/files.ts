// Saving a .farm file out of the browser and picking one to import (§19.3).

/** Share the file (phones: WhatsApp, Drive, AirDrop… via the Web Share API) or download it. */
export async function shareOrDownload(bytes: Uint8Array, name: string): Promise<'shared' | 'downloaded'> {
  const file = new File([bytes as BlobPart], name, { type: 'application/octet-stream' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title: name }); return 'shared'; } catch { /* cancelled: fall back to a download */ }
  }
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}

/** Ask for a .farm file; resolves with its bytes, or null if nothing was picked. */
export function pickFarmFile(): Promise<Uint8Array | null> {
  return new Promise(res => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.farm,application/octet-stream,application/gzip,application/json' });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      res(f ? new Uint8Array(await f.arrayBuffer()) : null);
    });
    input.addEventListener('cancel', () => res(null));
    input.click();
  });
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};
export { ago };
export const SLOT_NAME: Record<string, string> = {
  session: '🚪 When this session started', hour: '🕐 Within the last hour', day: '🌅 Start of the latest game day', replaced: '↩️ Copy replaced by an import or restore',
};
