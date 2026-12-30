/** Convert a desired CSS-pixel hit radius into THREE.Points world units. */
export function pointPickThresholdWorld(cameraDistance, verticalFovDegrees, canvasHeight, tolerancePixels = 8) {
  if (![cameraDistance, verticalFovDegrees, canvasHeight, tolerancePixels].every(Number.isFinite)
    || cameraDistance <= 0 || verticalFovDegrees <= 0 || verticalFovDegrees >= 180 || canvasHeight <= 0 || tolerancePixels <= 0) {
    throw new RangeError('Camera distance, field of view, canvas height and pixel tolerance must be finite and positive.');
  }
  const verticalWorldSpan = 2 * cameraDistance * Math.tan(verticalFovDegrees * Math.PI / 360);
  return verticalWorldSpan * tolerancePixels / canvasHeight;
}
