// Takes one photo with the glasses (or phone) camera.

import {CameraError, openCamera} from './openCamera';

export {CameraError};

/** Longest side of the photo sent for 3D (bigger costs time without helping the model). */
const MAX_SIDE = 1024;
/** Frames to let the camera settle its exposure before taking the picture. */
const SETTLE_FRAMES = 12;

export async function takePhoto(): Promise<Blob> {
  // Portrait 720 x 1280 is one of the glasses' native camera modes.
  const stream = await openCamera({facingMode: {ideal: 'environment'}, width: {ideal: 720}, height: {ideal: 1280}});
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    // Wait a few frames so exposure and focus settle.
    for (let i = 0; i < SETTLE_FRAMES; i++) await new Promise((r) => requestAnimationFrame(r));
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width) throw new CameraError('The camera gave an empty picture.');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    if (!blob) throw new CameraError('Could not save the photo.');
    return blob;
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}
