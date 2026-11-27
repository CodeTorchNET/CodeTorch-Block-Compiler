export const HD_MAX_SCALE = 4;

/**
 * @param {{width: number, height: number}} original The uploaded picture's size in pixels
 * @param {{width: number, height: number}} shown The size the costume is shown at on the stage
 * @returns {{width: number, height: number}} The size to embed the picture at
 */
export const hdEmbedSize = (original, shown) => {
    const scale = Math.min(
        1,
        (shown.width * HD_MAX_SCALE) / original.width,
        (shown.height * HD_MAX_SCALE) / original.height
    );
    if (!(scale > 0) || scale >= 1) return {width: original.width, height: original.height};
    return {
        width: Math.max(1, Math.round(original.width * scale)),
        height: Math.max(1, Math.round(original.height * scale))
    };
};
