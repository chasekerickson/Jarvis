// Room scans as a whole 3D environment: MoGe (Microsoft, run on fal) works out how far away
// every part of the picture is (walls, floor, furniture, everything) and returns one textured
// 3D mesh of the scene, like stepping into the photo. Nothing is cut out of the background.

import {falFile, falRun, toDataUrl} from './falTrellis';

const ENVIRONMENT_MODELS = ['microsoft/moge-3', 'microsoft/moge-2'];
/**
 * The picture is shrunk to this many pixels on its longest side first: the mesh has a point
 * for every pixel, so this keeps the model light enough for the glasses (and fal bills the
 * minimum of one megapixel anyway).
 */
const LONGEST_SIDE = 768;

async function shrink(picture: Blob): Promise<Blob> {
  const image = await createImageBitmap(picture);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? picture), 'image/jpeg', 0.9));
}

/** One picture of a room → one 3D environment (.glb), background and all. */
export async function buildEnvironment(picture: Blob): Promise<Blob> {
  const image_url = await toDataUrl(await shrink(picture));
  const problems: string[] = [];
  for (const model of ENVIRONMENT_MODELS) {
    try {
      const answer = await falRun(model, {image_url, export_glb: true, export_ply: false, apply_mask: true});
      return await falFile(answer.model_mesh);
    } catch (err) {
      problems.push(`${model.split('/')[1]}: ${err instanceof Error ? err.message : err}`);
    }
  }
  throw new Error(`the 3D room builder did not work (${problems.join('; ')})`);
}
