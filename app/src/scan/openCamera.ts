// Opens the glasses (or phone) camera, with plain-English reasons when it can't,
// and a time limit so a request the glasses never answer doesn't leave Jarvis waiting forever.

export class CameraError extends Error {}

/** How long to wait for the camera before giving up. */
const CAMERA_TIMEOUT_MS = 15000;

const NOT_AVAILABLE =
  'Jarvis was not given the camera. It needs: a verified Meta developer account, Developer Mode on in the Meta AI app, and glasses software v131 or newer.';

export async function openCamera(video: MediaTrackConstraints): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('This device does not allow camera access.');
  let timedOut = false;
  const request = navigator.mediaDevices.getUserMedia({video, audio: false});
  // If the answer comes after we gave up, switch that camera straight off again.
  request.then((s) => timedOut && s.getTracks().forEach((t) => t.stop())).catch(() => {});
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      timedOut = true;
      reject(new CameraError(`No answer from the camera. ${NOT_AVAILABLE}`));
    }, CAMERA_TIMEOUT_MS);
  });
  try {
    return await Promise.race([request, timeout]);
  } catch (err) {
    if (err instanceof CameraError) throw err;
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'NotFoundError') throw new CameraError(NOT_AVAILABLE);
    if (name === 'NotAllowedError') {
      throw new CameraError(
        'Camera permission was refused. Check Permissions for Jarvis in the app menu, then try again.',
      );
    }
    if (name === 'NotReadableError') {
      throw new CameraError('The camera is busy (another capture or call may be using it). Try again in a moment.');
    }
    throw new CameraError(`The camera would not start (${name || 'unknown problem'}).`);
  } finally {
    window.clearTimeout(timer);
  }
}
