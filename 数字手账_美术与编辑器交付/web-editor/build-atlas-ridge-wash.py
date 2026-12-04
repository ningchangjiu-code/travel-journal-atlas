"""Paint a georeferenced crest and slope layer above the China relief.

Requires NumPy and Pillow. Use the same Mapzen elevations and coastline as
build-atlas-relief.py. Run from any working directory.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parent
RELIEF_SPEC = importlib.util.spec_from_file_location("atlas_relief", ROOT / "build-atlas-relief.py")
RELIEF = importlib.util.module_from_spec(RELIEF_SPEC)
RELIEF_SPEC.loader.exec_module(RELIEF)
WIDTH = 2520


def box_blur(values, radius, axis):
    """Large, symmetric window over a float grid, with no intermediate quantization."""
    padding = [(0, 0)] * values.ndim
    padding[axis] = (radius + 1, radius)
    running = np.cumsum(np.pad(values, padding, mode="edge"), axis=axis, dtype=np.float64)
    right = [slice(None)] * values.ndim
    left = [slice(None)] * values.ndim
    window = radius * 2 + 1
    right[axis] = slice(window, None)
    left[axis] = slice(None, -window)
    return ((running[tuple(right)] - running[tuple(left)]) / window).astype(np.float32)


def soften(values, radius):
    for _ in range(3):
        values = box_blur(box_blur(values, radius, 0), radius, 1)
    return values


def smooth_between(values, low, high):
    fraction = np.clip((values - low) / (high - low), 0, 1)
    return fraction * fraction * (3 - 2 * fraction)


def crest_response(height, span):
    """Return the strength, aspect and compactness of the convex surface."""
    slope_y, slope_x = np.gradient(height)
    yy, yx = np.gradient(slope_y)
    _, xx = np.gradient(slope_x)
    yx *= 2
    difference = np.hypot(xx - yy, yx)
    crest = np.maximum(0, (difference - xx - yy) * 0.5 * span * span)
    long_axis = np.clip(difference / (np.abs(xx) + np.abs(yy) + 0.05), 0, 1)
    return crest, slope_x, slope_y, long_axis


def raise_profile(wash, rise):
    """Lift the painted crests toward the light, while their feet stay anchored."""
    rows = np.arange(wash.shape[0], dtype=np.float32)
    raised = np.empty_like(wash)
    for column in range(wash.shape[1]):
        # This is an offset in the illustrative pass only. Make each column
        # monotonic so a folded slope cannot paint over its lower foothills.
        profile = np.maximum.accumulate(rows - rise[:, column])
        raised[:, column] = np.interp(rows, profile, wash[:, column], left=0, right=0)
    return raised


def watercolor(elevation, land, longitude, latitude):
    # Soft regional weighting gives the main landform more pigment than the
    # far north and peripheral ranges. It does not alter the source relief.
    west_mass = (
        np.exp(-((longitude - 89) / 31) ** 4 - ((latitude - 36) / 13) ** 4)
    )
    east_mass = (
        np.exp(-((longitude - 118) / 19) ** 4 - ((latitude - 35) / 19) ** 6)
    )
    local_weight = 0.26 + 0.74 * np.maximum(west_mass, east_mass)
    qinling = np.exp(-((longitude - 107.1) / 4.1) ** 4 - ((latitude - 33.75) / 0.9) ** 4)
    backdrop = soften(elevation, 26)
    hill_country = soften(elevation, 9)
    country_folds = soften(elevation, 4)
    support = land * smooth_between(elevation, 115, 375) * local_weight
    western_tone = (1 - smooth_between(longitude, 94, 117)) * (0.48 + 0.52 * smooth_between(elevation, 2600, 4200))

    # Compose transparencies in floating point. The result remains an
    # independent layer so the tinted terrain shows through every stroke.
    rgba = np.zeros((*elevation.shape, 4), dtype=np.float32)

    def stroke(opacity, low_color, high_color):
        opacity = np.clip(opacity, 0, 1)
        opacity *= support
        remaining = 1 - opacity
        for channel in range(3):
            color = low_color[channel] + (high_color[channel] - low_color[channel]) * western_tone
            rgba[:, :, channel] *= remaining
            rgba[:, :, channel] += color * opacity
        rgba[:, :, 3] *= remaining
        rgba[:, :, 3] += opacity

    for surface, background, span, strength, warmth in [
        (hill_country, backdrop, 13, 1.0, 1.0),
        (country_folds, hill_country, 7, 0.82, 0.58),
    ]:
        crest, dx, dy, elongated = crest_response(surface, span)
        prominence = smooth_between(surface - background, -80, 430 if span > 10 else 280)
        aspect = (0.77 * dx + 0.64 * dy) / (np.hypot(dx, dy) + 17)
        visible_slope = smooth_between(np.hypot(dx, dy), 13, 51)
        face = smooth_between(crest, 39, 165) * (0.60 + 0.40 * elongated)
        prominence = prominence * face
        stroke(
            strength * (0.48 + 0.25 * qinling) * prominence * (0.63 + 0.37 * visible_slope)
            * (0.63 + 0.37 * smooth_between(aspect, -0.04, 0.5)),
            (72, 125, 96), (49, 99, 116),
        )
        cusp = smooth_between(crest, 88, 255) * prominence
        lit_face = smooth_between(-aspect, 0.06, 0.55)
        stroke(warmth * 0.41 * cusp * lit_face, (219, 230, 193), (225, 236, 236))

    # Restrained oblique style: give the principal real crests a soft lifted
    # upper edge. This is a paint stroke, not a relocation of the landform.
    # The maximum lift is about half a degree in this raster.
    crest, dx, dy, elongated = crest_response(country_folds, 9)
    local_height = country_folds - backdrop
    slope = np.hypot(dx, dy)
    upper_face = smooth_between(-(0.71 * dy + 0.35 * dx), 2.5, 68)
    crest_ink = smooth_between(crest, 78, 171) * (0.64 + elongated * 0.36)
    prominence = smooth_between(local_height, 110, 550)
    rise = soften(19 * smooth_between(local_height, 80, 1200), 5) * land
    ink = raise_profile(crest_ink * prominence * (0.68 + 0.32 * upper_face), rise)
    stroke(ink * (0.49 + 0.37 * qinling), (38, 101, 75), (38, 86, 110))

    lit_crest = crest_ink * prominence * smooth_between(-dy + 0.28 * dx, 10, 52)
    warm_light = raise_profile(lit_crest, rise * 1.16)
    stroke(0.46 * warm_light, (231, 238, 202), (237, 244, 242))
    foothill = smooth_between(slope, 14, 63) * smooth_between(-local_height, 50, 290)
    stroke(foothill * 0.15 * upper_face, (193, 213, 166), (202, 220, 224))

    # Paint some of the high faces with a pale ink wash. This follows the same
    # broad crests as the pigment and leaves the valleys below them exposed.
    crest_snow = smooth_between(elevation, 4760, 6375) * smooth_between(crest, 24, 170)
    light = smooth_between(-(0.76 * dx + 0.64 * dy), 0, 43)
    stroke(0.61 * crest_snow * (0.32 + 0.68 * light), (233, 239, 220), (243, 246, 243))

    rgba[:, :, :3] /= np.maximum(rgba[:, :, 3:4], 0.0001)
    rgba[:, :, 3] *= 255
    return rgba


def main():
    west, south, east, north = RELIEF.CHINA
    top = RELIEF.mercator_y(north)
    bottom = RELIEF.mercator_y(south)
    height = round(WIDTH * (bottom - top) / (east - west))
    longitude = west + (np.arange(WIDTH, dtype=np.float32)[None, :] + 0.5) * (east - west) / WIDTH
    rows = top + (np.arange(height, dtype=np.float32)[:, None] + 0.5) * (bottom - top) / height
    latitude = np.rad2deg(np.arctan(np.sinh(-np.deg2rad(rows))))
    RELIEF.CACHE.mkdir(exist_ok=True)
    elevation = RELIEF.load_elevation(RELIEF.CHINA, 6, WIDTH, height)
    land = np.asarray(RELIEF.natural_earth_mask(RELIEF.CHINA, WIDTH, height, RELIEF.natural_earth_rings())) / 255
    image = watercolor(elevation, land.astype(np.float32), longitude, latitude)

    # Feather the artwork to zero before the regional asset meets global relief.
    edge_fade = (
        smooth_between(longitude, west, west + 5) * (1 - smooth_between(longitude, east - 5, east))
        * smooth_between(latitude, south, south + 4) * (1 - smooth_between(latitude, north - 7, north))
    )
    image[:, :, 3] *= edge_fade
    out = ROOT / "assets" / "atlas" / "relief-ridge-wash.webp"
    Image.fromarray(np.clip(image, 0, 255).astype(np.uint8)).save(
        out, "WEBP", quality=87, method=6, exact=False
    )
    print(f"{out} ({WIDTH} × {height}, {out.stat().st_size / 1024:.0f} KiB)")


if __name__ == "__main__":
    main()
