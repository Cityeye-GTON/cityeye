const SIDE_PX = 512;
const GAP_PX = 8;
const JPEG_QUALITY = 0.8;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image load failed'));
    image.src = src;
  });
}

function drawCover(ctx, image, x) {
  const scale = Math.max(SIDE_PX / image.width, SIDE_PX / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, 0, SIDE_PX, SIDE_PX);
  ctx.clip();
  ctx.drawImage(image, x + (SIDE_PX - width) / 2, (SIDE_PX - height) / 2, width, height);
  ctx.restore();
}

/**
 * Put "before" and "after" side by side in one JPEG, because the model accepts
 * a single image per request. Returns null on any failure: the check is then
 * skipped and an employee reviews the task.
 */
export async function buildPhotoComposite(beforeUrl, afterFile) {
  let afterUrl = null;
  try {
    afterUrl = URL.createObjectURL(afterFile);
    const [before, after] = await Promise.all([loadImage(beforeUrl), loadImage(afterUrl)]);

    const canvas = document.createElement('canvas');
    canvas.width = SIDE_PX * 2 + GAP_PX;
    canvas.height = SIDE_PX;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawCover(ctx, before, 0);
    drawCover(ctx, after, SIDE_PX + GAP_PX);

    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  } catch {
    return null;
  } finally {
    if (afterUrl) URL.revokeObjectURL(afterUrl);
  }
}
