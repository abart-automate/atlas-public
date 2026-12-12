/** The in-app camera (getUserMedia) for the camera spike pages, from the media pipeline's camera. */
import { useEffect, useRef, useState } from 'react';
import { openCamera, type OpenCamera } from '../media/camera-device.ts';

export { grabFrame, ImageCaptureClass, takePhoto } from '../media/camera-device.ts';

/**
 * The in-app camera for a spike page: `start` opens it, `stop` (or leaving the page) releases
 * it, and `video` is the ref for the live preview element.
 */
export function useCamera() {
  const [camera, setCamera] = useState<OpenCamera>();
  const video = useRef<HTMLVideoElement>(null);

  useEffect(
    () => () => {
      camera?.stream.getTracks().forEach((track) => {
        track.stop();
      });
    },
    [camera],
  );

  useEffect(() => {
    if (video.current !== null) video.current.srcObject = camera?.stream ?? null;
  }, [camera]);

  return {
    camera,
    video,
    start: async () => {
      setCamera(await openCamera());
    },
    stop: () => {
      setCamera(undefined);
    },
  };
}
