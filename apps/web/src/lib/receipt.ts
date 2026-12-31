/** A picture chosen on this device, drawn to at most `max` pixels. */
const load = (file: File) => new Promise<HTMLImageElement>((resolve, reject) => {
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This file is not a picture this browser can open. Use a PNG or JPG.')); };
  img.src = url;
});
function draw(img: HTMLImageElement, max: number, background?: string) {
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const x = c.getContext('2d', { willReadFrequently: true })!;
  if (background) { x.fillStyle = background; x.fillRect(0, 0, c.width, c.height); }
  x.drawImage(img, 0, 0, c.width, c.height);
  return { c, x };
}

/** A photo of a receipt, made small enough to keep in this browser but still readable. */
export async function receiptImage(file: File): Promise<string> {
  return draw(await load(file), 1200, '#fff').c.toDataURL('image/jpeg', 0.6);
}
