/** The most pixels on the long side of a photo that Trips keeps, as src/photo.rs has it. */
const LONGEST_SIDE = 2560;
const LONGEST_PREVIEW_SIDE = 320;

/** The browser doesn't know this kind of file, or it is broken. */
export class Unreadable extends Error {}

/**
 * Makes a photo as large as Trips keeps it, and a preview of it, both upright
 * JPEG files. They are painted anew, so nothing else that was in the file goes
 * along.
 */
export async function shrink(file: Blob): Promise<{ photo: Blob; preview: Blob }> {
  const address = URL.createObjectURL(file);
  try {
    // An <img> opens whatever the browser can show at all, and turns it upright.
    const image = new Image();
    image.src = address;
    await image.decode().catch(() => {
      throw new Unreadable();
    });
    return { photo: await paint(image, LONGEST_SIDE), preview: await paint(image, LONGEST_PREVIEW_SIDE) };
  } finally {
    URL.revokeObjectURL(address);
  }
}

async function paint(image: HTMLImageElement, longest: number): Promise<Blob> {
  const { naturalWidth: width, naturalHeight: height } = image;
  const scale = Math.min(1, longest / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!width || !height || !context) throw new Unreadable();
  // What was transparent.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const file = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.88));
  // Some browsers hold on to the memory for a while otherwise.
  canvas.width = canvas.height = 0;
  if (!file) throw new Unreadable();
  return file;
}
