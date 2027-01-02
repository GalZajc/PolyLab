import { PolyNet } from '../types';
import { findClosedShapes } from './autoFold';

// The search can take a while, so it runs beside the window. It is stopped by ending the worker.
self.onmessage = ({ data: { net, faceId } }: MessageEvent<{ net: PolyNet; faceId: string }>) => {
  self.postMessage(findClosedShapes(net, faceId, first => self.postMessage(first)));
};
