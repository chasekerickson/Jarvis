// Turns the 1–3 photos of a room scan into one wide picture of the whole area, so the room
// is built in 3D in one go, as one scene. An AI image editor (Nano Banana on fal) blends
// the photos into a seamless panorama. If that fails, the photos are simply set side by
// side, which still makes a single scene.

import {falFile, falRun, toDataUrl} from './falTrellis';

const MERGE_MODELS = ['google/nano-banana-3/edit', 'google/nano-banana-lite/edit'];

const BLEND = [
  'These photos were taken one after another while turning to look around one room, from left to right.',
  'Combine them into a single seamless, wide panoramic photograph of the whole area.',
  'Keep every piece of furniture and every object exactly as it appears, in the same place, size and colour.',
  'Parts that appear in more than one photo must appear only once. Do not add, remove or restyle anything.',
  'Photorealistic, with the same lighting as the photos. Fill any small gaps at the edges naturally.',
].join(' ');

/** Sets the photos side by side at the same height, as one picture. */
export async function sideBySide(photos: Blob[]): Promise<Blob> {
  const images = await Promise.all(photos.map((p) => createImageBitmap(p)));
  const height = Math.min(1024, ...images.map((i) => i.height));
  const widths = images.map((i) => Math.round((i.width * height) / i.height));
  const canvas = document.createElement('canvas');
  canvas.width = widths.reduce((a, b) => a + b, 0);
  canvas.height = height;
  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('could not join the photos');
  let x = 0;
  images.forEach((image, i) => {
    pen.drawImage(image, x, 0, widths[i], height);
    x += widths[i];
    image.close();
  });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not join the photos'))), 'image/jpeg', 0.9),
  );
}

/** One wide picture of the area, from the photos in the order taken (left to right). */
export async function mergePhotos(photos: Blob[]): Promise<{picture: Blob; blended: boolean}> {
  if (photos.length === 1) return {picture: photos[0], blended: false};
  const image_urls = await Promise.all(photos.map((p) => toDataUrl(p)));
  for (const model of MERGE_MODELS) {
    try {
      const answer = await falRun(model, {
        prompt: BLEND,
        image_urls,
        num_images: 1,
        aspect_ratio: photos.length >= 3 ? '21:9' : '16:9',
        output_format: 'jpeg',
      });
      const images = answer.images;
      if (Array.isArray(images) && images.length) {
        const made = await falFile(images[0]);
        // Make sure it is marked as a picture, for the next steps.
        const picture = made.type.startsWith('image/') ? made : new Blob([made], {type: 'image/jpeg'});
        return {picture, blended: true};
      }
    } catch {
      /* try the next one */
    }
  }
  return {picture: await sideBySide(photos), blended: false};
}
