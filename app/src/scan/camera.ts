// The glasses (or phone) camera: a live view for lining up a scan, and taking the photo.

import {CameraError, openCamera} from './openCamera';

export {CameraError};

/** Longest side of the photo sent for 3D (bigger costs time without helping the model). */
const MAX_SIDE = 1024;

export interface Viewfinder {
  /** The live picture, to show on screen while lining up. */
  stream: MediaStream;
  /** Takes the photo from the live picture. */
  capture(): Promise<Blob>;
  stop(): void;
}

function grab(video: HTMLVideoElement): Promise<Blob> {
  const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.width) return Promise.reject(new CameraError('The camera gave an empty picture.'));
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new CameraError('Could not save the photo.'))), 'image/jpeg', 0.9),
  );
}

/** Starts the camera and keeps it running until stop(). */
export async function openViewfinder(): Promise<Viewfinder> {
  // Portrait 720 x 1280 is one of the glasses' native camera modes.
  const stream = await openCamera({facingMode: {ideal: 'environment'}, width: {ideal: 720}, height: {ideal: 1280}});
  const stop = () => stream.getTracks().forEach((t) => t.stop());
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    return {stream, capture: () => grab(video), stop};
  } catch (err) {
    stop();
    throw err;
  }
}
