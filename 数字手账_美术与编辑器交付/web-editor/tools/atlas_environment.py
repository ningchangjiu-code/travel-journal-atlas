"""Register and compose the peripheral ink landscape around the atlas painting."""
from __future__ import annotations

import numpy as np
from PIL import Image, ImageFilter

from atlas_composition import blur, focus, wash
from atlas_painting import interpolate, smooth

PAPER = (245, 234, 212)


class Environment:
    """Map coordinates in the first painting to its extended companion painting."""

    def __init__(self, pixels, anchors):
        self.pixels = pixels
        points = np.array(anchors, dtype=np.float32)
        self.anchors = (points[:, :2] - (836, 470)) / 180
        design = np.column_stack((np.ones(len(points)), self.anchors))
        self.affine = np.linalg.lstsq(design, points[:, 2:], rcond=None)[0].astype(np.float32)
        offsets = self.anchors[:, None] - self.anchors
        response = np.exp(-.5 * (offsets ** 2).sum(axis=-1))
        self.offsets = np.linalg.solve(response + .28 * np.eye(len(points)),
                                       points[:, 2:] - design @ self.affine).astype(np.float32)

    def sample(self, u, v):
        x, y = (u - 836) / 180, (v - 470) / 180
        sx = self.affine[0, 0] + self.affine[1, 0] * x + self.affine[2, 0] * y
        sy = self.affine[0, 1] + self.affine[1, 1] * x + self.affine[2, 1] * y
        for (ax, ay), (dx, dy) in zip(self.anchors, self.offsets):
            weight = np.exp(-.5 * ((x - ax)**2 + (y - ay)**2))
            sx += weight * dx
            sy += weight * dy
        height, width = self.pixels.shape[:2]
        edge = np.minimum(np.minimum(sx, width - 1 - sx), np.minimum(sy, height - 1 - sy))
        # Let the outer cloud wash spill past the source edge, then dissolve.
        reflected_x = (width - 1) - np.abs(sx % (2 * (width - 1)) - (width - 1))
        reflected_y = (height - 1) - np.abs(sy % (2 * (height - 1)) - (height - 1))
        rgb = interpolate(self.pixels, reflected_x, reflected_y)
        rgb = wash(rgb, PAPER, 1 - smooth(-175, 48, edge))
        return np.uint8(np.round(rgb))


def compose_environment(registered, china_art, companion, land, china, x, lat, density):
    """Preserve the centre and use continuous land/sea ink washes around it."""
    outside = blur(china, density * 2.25)
    inland = blur(china, density * .68)
    coast = blur(land, density * .47)
    wider_shelf = blur(land, density * 1.22)
    water = 1 - blur(land, density * .13)
    sea_focus = np.maximum(
        focus(x, lat, (127, 31), (18.5, 15.1), -26),
        focus(x, lat, (118, 16.0), (22.4, 11.5), 13))
    latitude_fade = smooth(14, 29, lat) * (1 - smooth(49, 63, lat))
    result = np.empty_like(china_art)

    for start in range(0, registered.shape[0], 128):
        rows = slice(start, start + 128)
        first = registered[rows, :, :3].astype(np.float32)
        second = companion[rows].astype(np.float32)
        core = china_art[rows, :, :3].astype(np.float32)
        joined = china[rows]
        edge = outside[rows]
        near = inland[rows]
        wet = water[rows]
        sea = sea_focus[rows]
        shallow = coast[rows]
        shelf = wider_shelf[rows]
        opacity = registered[rows, :, 3].astype(np.float32) / 255

        luma = second @ np.array((.26, .58, .16), dtype=np.float32)
        distance = 1 - smooth(.022, .46, edge)
        pale = .21 + .17 * distance + .14 * (1 - latitude_fade[rows])
        remote = wash(second, luma[..., None], .19 + .22 * distance)
        remote = wash(remote, PAPER, pale * (1 - .44 * wet * sea))

        # Carry the original mountain faces past the boundary before fading
        # their shoulders into the distant ridges of the companion painting.
        continuity = (.17 + .57 * smooth(.032, .61, edge)) * opacity * (1 - .48 * wet)
        ground = wash(remote, first, continuity)
        keep = smooth(.045, .73, near) * opacity
        ground = wash(ground, np.where(joined[..., None], core, first), keep)
        ground = np.where((joined & (near >= .73) & (opacity >= .999))[..., None], core, ground)

        # The blue pigment direction lives in the painting. The geographic
        # coastline adds pale shoals and a thin broken band of tidal wash.
        water_tone = (144, 187, 182)
        cold_ink = smooth(3, 33, np.minimum(second[..., 1], second[..., 2]) - second[..., 0])
        ocean = wash(remote, water_tone, (.20 + .29 * sea) * (1 - cold_ink))
        ocean = wash(ocean, remote, .22 * (1 - sea))
        tidal_body = smooth(.025, .36, shelf) * (1 - .32 * smooth(.20, .48, shallow))
        shoreline = smooth(.10, .48, shallow)
        wash_texture = smooth(157, 224, luma)
        tidal = (.19 * tidal_body + .20 * shoreline) * (.63 + .37 * wash_texture) * sea
        ocean = wash(ocean, (205, 224, 200), tidal)
        coast_art = china_art[rows, :, 3].astype(np.float32) / 255
        ocean = wash(ocean, core, .36 * coast_art * shoreline)
        view = wash(ground, ocean, wet * (1 - joined.astype(np.float32) * keep))

        result[rows, :, :3] = np.uint8(np.round(np.clip(view, 0, 255)))
        result[rows, :, 3] = 255

    return Image.fromarray(result)


def extend_clouds(scene, north, south, pixels_per_degree):
    """Use the outer cloud pigments for the portrait viewport margins."""
    width, height = scene.size
    def mist(length, upper):
        ribbon = min(length, round(pixels_per_degree * 10))
        y = 0 if upper else height - ribbon
        crop = scene.crop((0, y, width, y + ribbon)).convert("RGB")
        paint = crop.transpose(Image.Transpose.FLIP_TOP_BOTTOM).resize(
            (width, length), Image.Resampling.BICUBIC)
        soft = np.asarray(paint.filter(ImageFilter.GaussianBlur(pixels_per_degree * 1.05)), dtype=np.float32)
        distance = (np.arange(length, dtype=np.float32) + .5)[:, None] / length
        if upper:
            distance = 1 - distance
        ink = wash(np.asarray(paint, dtype=np.float32), soft, smooth(0, .34, distance))
        ink = wash(ink, PAPER, .84 * smooth(.02, .72, distance))
        alpha = np.broadcast_to(255 * (1 - smooth(.02, 1, distance)), (length, width))
        return Image.fromarray(np.uint8(np.round(np.dstack((ink, alpha)))))

    sheet = Image.new("RGBA", (width, height + north + south))
    sheet.paste(mist(north, True), (0, 0))
    sheet.paste(scene, (0, north))
    sheet.paste(mist(south, False), (0, north + height))
    columns = np.arange(width)
    distance_x = np.minimum(columns, width - 1 - columns) / (pixels_per_degree * 3.3)
    alpha = np.asarray(sheet.getchannel("A"), dtype=np.float32) * smooth(0, 1, distance_x)
    sheet.putalpha(Image.fromarray(np.uint8(np.round(alpha))))
    return sheet
