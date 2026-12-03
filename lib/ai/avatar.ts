export function faceCrop(
  box: number[] | undefined,
  width: number | undefined,
  height: number | undefined,
) {
  if (
    !box ||
    box.length !== 4 ||
    !width ||
    !height ||
    ![...box, width, height].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    box[2] <= 0 ||
    box[3] <= 0
  )
    return null;
  const side = Math.min(Math.max(box[2], box[3]) * 1.6, width, height),
    left = Math.min(Math.max(0, box[0] + box[2] / 2 - side / 2), width - side),
    top = Math.min(Math.max(0, box[1] + box[3] / 2 - side / 2), height - side);
  return {
    position: 'absolute' as const,
    width: `${(width / side) * 100}%`,
    height: `${(height / side) * 100}%`,
    maxWidth: 'none',
    left: `${(-left / side) * 100}%`,
    top: `${(-top / side) * 100}%`,
  };
}
