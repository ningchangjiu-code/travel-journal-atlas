"""Build the lab's independent, aligned Web Mercator layers (Pillow and NumPy)."""
from __future__ import annotations

from importlib.util import module_from_spec, spec_from_file_location
from functools import lru_cache
from pathlib import Path
import argparse
import json
import math
import tempfile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import atlas_painting

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "atlas" / "lab"
LANDFORM_MATERIALS = ROOT / "assets" / "atlas" / "materials" / "landforms"
PIGMENT_SOURCE = ROOT / "assets" / "atlas" / "materials" / "ridge-pigment-multidirectional.png"
spec = spec_from_file_location("atlas_source", ROOT / "build-atlas-relief.py")
source = module_from_spec(spec)
spec.loader.exec_module(source)

# Source zoom, output width, and coverage (west, south, east, north).
PATCHES = {
    "china": (6, 2130, (69, 13, 140, 56)),
    "qinling": (8, 1480, (104.45, 31, 111.75, 36.2)),
    "kunlun": (8, 1590, (78, 27.6, 95.7, 38.9)),
    "tianshan": (8, 1550, (74, 36.5, 94, 46.65)),
    "yangtze": (8, 1570, (104.7, 24.9, 122.6, 33.9)),
    "yellow": (8, 1550, (104.6, 33, 121.1, 43.5)),
    "hills": (8, 1610, (111, 21, 124, 30.8)),
}

# Guided corridors select related ranges for the illustration. They are
# editorial selections, not claimed geological outlines. Cross sections of
# the real DEM choose the visible ridge within each corridor.
# name, pigment, half width in degrees, emphasis, geographic guide
RIDGES = [
    ("阿尔泰", "jade", .65, .68, [(83,48.5),(86.2,48.3),(89.4,47.6),(92,46.7)]),
    ("北天山", "alpine", .50, 1, [(74.4,42.9),(78.2,42.5),(80.7,42.4),(83.2,42.85),(86.9,43.2),(89.1,43.35),(92.6,43.05)]),
    ("中天山", "alpine", .49, .94, [(74.6,41.4),(78.7,41.7),(81.0,42.0),(84.2,42.02),(87.9,42.21),(91.9,42.52)]),
    ("帕米尔", "alpine", .55, .94, [(74.2,39.9),(75.0,38.8),(75.9,38),(76.65,37.35),(77.2,36.5)]),
    ("西昆仑", "alpine", .58, 1, [(75.5,37.9),(77.9,37.38),(79.5,36.83),(82.6,36.13),(85.1,36.15),(88.5,36.26),(91.9,35.91)]),
    ("东昆仑", "alpine", .64, .93, [(87.4,35.49),(90.3,35.60),(93.5,35.75),(96.6,35.82),(99.6,35.05),(101.6,34.5)]),
    ("喀喇昆仑", "alpine", .48, .95, [(74.4,36.7),(76.3,36.1),(78.3,35.3),(80.2,34.7),(81.5,34.12)]),
    ("羌塘山系", "remote", .65, .51, [(82,34.14),(84.5,33.71),(86.4,33.53),(89.5,33.66),(92.7,33.19),(95.1,32.77)]),
    ("冈底斯", "alpine", .48, .75, [(79.4,31.15),(81.9,31.46),(84.5,31.34),(87.7,30.54),(90.2,30.2),(92,30.76)]),
    ("喜马拉雅", "alpine", .59, 1, [(77.9,31.74),(80.5,30.82),(83.5,29.45),(85.5,28.32),(86.9,28.22),(89.7,27.95),(92.2,27.65),(94.5,28.44)]),
    ("喜马拉雅南缘", "remote", .42, .63, [(78.9,30.62),(81.4,29.2),(84.5,28.43),(89.4,27.23),(92.2,26.9)]),
    ("祁连", "alpine", .43, .83, [(93,38.8),(96.6,38.57),(99.3,38.16),(101.3,37.58),(103.1,36.7)]),
    ("巴颜喀拉", "remote", .55, .73, [(91.7,34.68),(94.8,34.3),(96.7,34.17),(98.8,33.7),(101,33.16)]),
    ("横断西脊", "jade", .36, .94, [(95.3,31.26),(96.8,30.21),(97.3,28.94),(98.5,27.8),(98.65,26.08),(98.74,24.95)]),
    ("横断东脊", "jade", .38, .93, [(99.5,32.75),(100.1,31.4),(100.7,30.92),(101.56,29.6),(101.8,28.42),(102.48,27.26),(102.3,26.2)]),
    ("龙门山", "jade", .36, .88, [(102.25,30.07),(102.8,30.72),(103.46,31.29),(104.0,32.0),(104.84,32.72)]),
    ("秦岭北脊", "jade", .20, .98, [(104.8,34.43),(105.76,34.24),(106.58,34.15),(107.3,34.05),(107.771,33.954),(108.33,34.00),(109.17,33.97),(109.8,34.25),(110.28,34.37),(110.9,34.21),(111.8,33.85)]),
    ("秦岭南脊", "jade", .19, .86, [(105.04,33.81),(105.93,33.7),(106.65,33.62),(107.38,33.56),(107.88,33.55),(108.69,33.43),(109.33,33.45),(109.9,33.33),(110.64,33.21),(111.53,33.38)]),
    ("陇山", "remote", .23, .64, [(105.47,35.4),(106.1,35.29),(106.52,35.18),(106.63,34.91),(106.71,34.64)]),
    ("大巴山", "jade", .29, .89, [(105.5,32.96),(106.4,32.84),(107.13,32.64),(107.9,32.49),(108.6,32.18),(109.47,31.92),(110.3,31.67),(111.21,31.57)]),
    ("高原东南缘", "jade", .65, .65, [(100.2,25.9),(101.2,24.84),(102.6,24.9),(104.35,25.4),(105.7,26.4),(107.3,27.25)]),
    ("武陵", "jade", .38, .73, [(107.62,29.95),(108.55,29.43),(109.55,28.91),(110.75,28.49),(111.44,28.06)]),
    ("武夷", "jade", .32, .67, [(115.55,26.15),(116.67,26.73),(117.29,27.53),(118.13,28.13),(118.68,28.58)]),
    ("罗霄山", "jade", .26, .57, [(113.6,25.98),(114.06,26.49),(114.01,27.08),(114.2,27.78)]),
    ("戴云山", "jade", .22, .57, [(117.45,25.12),(117.84,25.49),(118.18,25.68),(118.52,26.08)]),
    ("南岭", "jade", .32, .69, [(109.74,25.31),(111.16,25.39),(112.26,25.1),(113.51,25.06),(114.8,24.7),(116.02,24.5)]),
    ("太行", "jade", .35, .75, [(112.4,35.03),(113.3,35.51),(113.8,36.43),(113.7,37.4),(114.1,38.4),(114.55,39.11),(115.5,39.78)]),
    ("燕山", "jade", .36, .62, [(114.9,40.32),(116.08,40.54),(117.46,40.7),(118.56,41.02),(119.65,41.18)]),
    ("大兴安岭", "jade", .42, .59, [(118.03,43.19),(120.01,45.2),(120.65,46.8),(121.8,48.33),(122.1,50.09),(122.4,51.84)]),
    ("长白山", "jade", .36, .70, [(125.03,41.1),(126.97,41.74),(128.05,42.03),(129.4,43.02),(130.36,43.73)]),
    ("台湾中央山脉", "jade", .19, .65, [(120.78,22.55),(121.0,23.22),(121.15,23.71),(121.3,24.47)]),
]
PAINT = {
    "jade": ((42, 92, 77), (98, 145, 102), (181, 201, 145), (220, 227, 179)),
    "alpine": ((33, 71, 90), (79, 123, 145), (172, 198, 198), (236, 239, 226)),
    "remote": ((93, 127, 117), (142, 169, 143), (193, 211, 187), (228, 232, 203)),
}

WORLD_RIDGES = [
    ("落基山脉北段", "tianshan", 1.05, .79, [(-132,59),(-127,54),(-120,51),(-115,48),(-111,44),(-108,40)]),
    ("落基山脉南段", "plateau", 1.02, .74, [(-112,45),(-110,42),(-107,39),(-106,36),(-107,33)]),
    ("安第斯山脉北段", "hills", .87, .76, [(-75,10),(-75,5),(-77,1),(-78,-4),(-77,-8),(-75,-12)]),
    ("安第斯山脉中段", "plateau", 1.04, .81, [(-76,-10),(-73,-15),(-69,-20),(-68,-24),(-69,-30)]),
    ("安第斯山脉南段", "kunlun", .87, .75, [(-69,-29),(-70,-35),(-72,-41),(-73,-46),(-73,-50),(-72,-53)]),
    ("阿尔卑斯山脉", "tianshan", .72, .78, [(5.7,44.5),(7.2,45.6),(9.1,46.5),(11.5,47),(14.9,47.5)]),
    ("阿特拉斯山脉", "plateau", .79, .72, [(-9.3,30.5),(-6.9,31.3),(-4.7,32),(-2.6,33.3),(1.2,35.4)]),
    ("新西兰南阿尔卑斯山脉", "tianshan", .42, .75, [(167.9,-45.7),(169.7,-44.0),(171.1,-43.2),(172.1,-42.5)]),
]


def unit(values, low, high):
    return source.smoothstep((values - low) / (high - low))


def relief_at(elevation, distance, metres):
    top = source.soften_surface(elevation, max(1, round(distance / metres)))
    return top, elevation - top


def colour_ramp(values, steps):
    heights, colours = zip(*steps)
    return np.stack([np.interp(values, heights, channel)
                     for channel in np.array(colours).T], axis=-1).astype(np.float32)


def mix(a, b, weight):
    return a + (np.array(b, dtype=np.float32) - a) * weight[..., None]


def img(rgb, alpha=None):
    pixels = np.round(np.clip(rgb, 0, 255)).astype(np.uint8)
    if alpha is not None:
        pixels = np.dstack((pixels, np.round(np.clip(alpha, 0, 1) * 255).astype(np.uint8)))
    return Image.fromarray(pixels)


def save(im, name):
    im.save(OUT / name, quality=88, alpha_quality=91, method=5)


def projection(bounds, width):
    west, south, east, north = bounds
    top, bottom = source.mercator_y(north), source.mercator_y(south)
    scale = width / (east - west)
    height = round((bottom - top) * scale)
    return height, lambda lon, lat: ((lon - west) * scale,
                                      (source.mercator_y(lat) - top) * height / (bottom - top))


def fields(elevation, bounds):
    height, width = elevation.shape
    west, south, east, north = bounds
    longitudes = (west + (np.arange(width, dtype=np.float32) + .5) * (east - west) / width)[None, :]
    top, bottom = source.mercator_y(north), source.mercator_y(south)
    mercator = top + (np.arange(height, dtype=np.float32) + .5) * (bottom - top) / height
    latitudes = np.degrees(np.arctan(np.sinh(-np.radians(mercator))))[:, None]
    metres = 111195 * (east - west) / width
    radius = max(1, round(2600 / metres))
    regular = source.soften_surface(elevation, radius)
    surface, relative = relief_at(regular, 24800, metres)
    rugged = source.soften_surface(np.abs(relative), max(2, round(14000 / metres)))
    dy, dx = np.gradient(regular)
    spacing = metres * np.cos(np.radians(latitudes))
    slope = np.hypot(dx, dy) / spacing
    valley = unit(-relative, 35, 330) * unit(rugged, 45, 155)
    ridge = unit(relative, 55, 380) * unit(rugged, 45, 160)
    plain = (1 - unit(slope, .010, .055)) * (1 - unit(rugged, 35, 125))
    plateau = unit(surface, 2500, 4400) * (1 - unit(rugged, 100, 350))
    basin = plain * unit(-relative, 1, 90)
    return locals()


def palette(elevation, field, land, ice):
    longitude = field["longitudes"]
    latitude = field["latitudes"]
    relief = field["rugged"]
    slope = field["slope"]
    regular = field["regular"]
    base = colour_ramp(regular, [(0, (235, 238, 219)), (350, (224, 233, 209)),
        (920, (207, 225, 196)), (1700, (188, 213, 180)), (2700, (183, 207, 185)),
        (4050, (199, 214, 206)), (5450, (200, 218, 217)), (8100, (234, 240, 231))])
    eastern = unit(longitude, 93, 116) * unit(54 - latitude, 0, 15)
    ridge_cover = unit(relief, 47, 242) * (0.30 + 0.70 * unit(slope, .012, .098))
    base = mix(base, (144, 184, 146), ridge_cover * eastern * .69)
    base = mix(base, (167, 190, 192), ridge_cover * unit(regular, 2100, 4800) * .71)
    base = mix(base, (241, 240, 217), field["plain"] * (1 - unit(regular, 450, 2100)) * .30)
    base = mix(base, (233, 227, 203), field["plateau"] * .43)
    base = mix(base, (215, 228, 188), field["basin"] * eastern * .47)
    dry = (1 - unit(longitude, 89, 109)) * unit(latitude, 30, 37) * (1 - unit(regular, 1600, 3200))
    base = mix(base, (233, 221, 194), dry * (1 - unit(relief, 45, 230)) * .83)
    base = mix(base, (241, 243, 230), ice * .72)
    depth = source.soften_surface(np.minimum(elevation, 0), max(1, round(11000 / field["metres"])))
    sea = colour_ramp(depth, [(-9000, (106, 167, 178)), (-3100, (127, 184, 191)),
        (-950, (148, 199, 199)), (-185, (177, 217, 210)), (-30, (204, 232, 218)), (0, (219, 236, 222))])
    coast_mix = np.asarray(Image.fromarray(np.uint8(land * 255)).filter(
        ImageFilter.GaussianBlur(max(1, 26500 / field["metres"])))) / 255
    sea = mix(sea, (216, 238, 224), coast_mix.astype(np.float32) * .27)
    return np.where(land[..., None], base, sea)


def exposures(field, land):
    def light(azimuth, altitude, exaggeration):
        dx, dy = field["dx"] * exaggeration / field["spacing"], field["dy"] * exaggeration / field["spacing"]
        azimuth, altitude = math.radians(azimuth), math.radians(altitude)
        return (math.sin(altitude) - dx * math.cos(altitude) * math.sin(azimuth)
                + dy * math.cos(altitude) * math.cos(azimuth)) / np.sqrt(1 + dx * dx + dy * dy)

    single = light(315, 39, 2.9)
    # Main northwest light with three lower-contrast fill directions.
    combined = sum(weight * light(azimuth, 43, 3.1)
                   for azimuth, weight in [(315, .54), (265, .19), (25, .17), (100, .10)])
    delta = combined - math.sin(math.radians(43))
    darkness = unit(-delta, .012, .46) * .63 + field["ridge"] * .057
    highlight = unit(delta, .009, .25) * .48
    strength = (darkness + highlight) * land
    colors = np.where((delta < 0)[..., None], (74, 110, 108), (255, 252, 229))
    return img(np.broadcast_to(colors, (*land.shape, 3)), strength), single


def ridge_samples(axis, corridor, elevation, rugged, locate, degree_scale, step=31):
    guide = np.array([locate(*point) for point in axis], dtype=float)
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(guide, axis=0), axis=1))]
    stops = np.linspace(0, arc[-1], max(5, round(arc[-1] / step)))
    samples = np.stack([np.interp(stops, arc, values) for values in guide.T], axis=-1)
    tangent = np.gradient(samples, axis=0)
    tangent /= np.maximum(.001, np.linalg.norm(tangent, axis=1)[:, None])
    # Raster search across the range, not a hard-coded polygon silhouette.
    normals = np.stack((-tangent[:, 1], tangent[:, 0]), axis=-1)
    offsets = np.linspace(-1, 1, 17)
    all_points = samples[:, None, :] + normals[:, None, :] * (offsets * degree_scale * corridor)[None, :, None]
    height, width = elevation.shape
    x, y = np.moveaxis(all_points, -1, 0)
    inside = (x >= 1) & (x < width-1) & (y >= 1) & (y < height-1)
    ix, iy = np.clip(x.astype(int), 0, width-1), np.clip(y.astype(int), 0, height-1)
    highs = elevation[iy, ix]
    texture = rugged[iy, ix]
    validity = inside & (texture > 31) & (highs > 260)
    scores = highs * .0011 + texture * .0033 - offsets[None, :] ** 2 * .95
    scores[~validity] = -65
    # A continuity cost prevents disconnected jumps from unrelated peaks.
    prior = (offsets[:, None] - offsets[None, :]) ** 2 * .92
    trail = [np.arange(len(offsets))]
    best = scores[0]
    for row in scores[1:]:
        transition = best[:, None] - prior
        trail.append(transition.argmax(axis=0))
        best = transition.max(axis=0) + row
    ids = [best.argmax()]
    for step in trail[:0:-1]:
        ids.append(step[ids[-1]])
    indices = np.array(ids[::-1])
    # The data-derived ridge search can change between adjacent terrain
    # samples. Smooth the selected corridor offset while retaining its
    # longitudinal direction and geographic anchor.
    chosen = offsets[indices]
    kernel = np.array([1, 2, 4, 5, 4, 2, 1], dtype=float) / 19
    smooth_offset = np.convolve(np.pad(chosen, (3, 3), mode="edge"), kernel, mode="valid")
    rows = np.arange(len(indices))
    selected = all_points[rows, indices]
    selected += normals * ((smooth_offset - chosen) * degree_scale * corridor)[:, None]
    ix = np.clip(selected[:, 0].astype(int), 0, width - 1)
    iy = np.clip(selected[:, 1].astype(int), 0, height - 1)
    return selected, elevation[iy, ix], rugged[iy, ix], validity[rows, indices]


def tone(palette, fraction):
    index = float(np.clip(fraction, 0, .9999)) * (len(palette) - 1)
    low = int(index)
    return tuple(round(a + (b - a) * (index - low)) for a, b in zip(palette[low], palette[low+1]))


def softened(points, repetitions=2):
    line = np.asarray(points, dtype=float)
    for _ in range(repetitions):
        prior, following = line[:-1], line[1:]
        quarters = prior * .75 + following * .25
        three_quarters = prior * .25 + following * .75
        line = np.vstack((line[0], np.column_stack((quarters, three_quarters)).reshape(-1, 2), line[-1]))
    return [tuple(point) for point in line]


def painted_ranges(elevation, field, land, ice, bounds, locate):
    height, width = elevation.shape
    degree_scale = width / (bounds[2] - bounds[0])
    sheet = Image.new("RGBA", (width, height))
    line_masks = np.asarray(unit(field["rugged"], 25, 122) * land * (1 - .29 * field["valley"]), dtype=np.float32)
    rim = np.maximum(ice, unit(field["regular"], 5040, 6630) * field["ridge"])
    for number, (_, family, corridor, weight, guide) in enumerate(RIDGES):
        lon, lat = zip(*guide)
        if (min(lon) > bounds[2] + corridor or max(lon) < bounds[0] - corridor
                or min(lat) > bounds[3] + corridor or max(lat) < bounds[1] - corridor):
            continue
        points, heights, rug, valid = ridge_samples(guide, corridor, field["regular"], field["rugged"], locate, degree_scale)
        ink = PAINT[family]
        if not valid.any():
            continue
        # Work on each visible range's small bounding box. Back faces are muted
        # and foreground slopes are built with separate pigment passes.
        margin = 58
        xmin = max(0, int(points[valid, 0].min()) - margin)
        ymin = max(0, int(points[valid, 1].min()) - margin)
        xmax = min(width, int(points[valid, 0].max()) + margin)
        ymax = min(height, int(points[valid, 1].max()) + margin)
        patch = Image.new("RGBA", (xmax - xmin, ymax - ymin))
        brush = ImageDraw.Draw(patch)
        crest = []
        foot = []
        base_depth = min(39, max(15, 7 + degree_scale * corridor * .30))
        for i, (x, y) in enumerate(points):
            prominence = np.clip((rug[i] - 25) / 330, .13, 1)
            peak = np.clip((heights[i] - 520) / 5250, .10, 1)
            taper = min(1, .49 + min(i, len(points)-1-i) * .19)
            rise = base_depth * (.20 + .49 * prominence + .31 * peak) * taper
            crest.append((x - xmin, y - ymin - rise))
            foot.append((x - xmin, y - ymin + rise * 1.16))

        def pigment(color, opacity):
            return (*color, int(np.clip(opacity * weight, 0, 255)))

        crest = softened(crest, 4)
        foot = softened(foot, 4)
        crown = [(x, y + base_depth * .11) for x, y in crest]
        shoulder = [(x, y + base_depth * .38) for x, y in crest]
        lower = [(x, y + base_depth * .92) for x, y in crest]
        brush.polygon(crest + list(reversed(foot)), fill=pigment(ink[1], 124))
        brush.polygon(crest + list(reversed(crown)), fill=pigment(ink[3], 195))
        brush.polygon(crown + list(reversed(shoulder)), fill=pigment(ink[2], 169))
        brush.polygon(shoulder + list(reversed(lower)), fill=pigment(ink[0], 94))
        brush.line(crest, fill=pigment(ink[0], 118 if family == "main" else 83),
                   width=1 if family == "remote" else 2, joint="curve")
        brush.line(shoulder, fill=pigment(ink[0], 59 if family == "alpine" else 37),
                   width=1, joint="curve")
        local_extrema = []
        for i in range(5, len(points) - 5):
            start, end = i - 5, i + 6
            if not valid[i] or rug[i] < 102 or heights[i] < 720:
                continue
            if heights[i] >= heights[start:end].max():
                local_extrema.append(i)
        trace_length = np.linalg.norm(np.diff(points, axis=0), axis=1).sum()
        min_peak_spacing = max(7, round(118 / (trace_length / max(len(points) - 1, 1))))
        selected_peaks = []
        for i in sorted(local_extrema, key=lambda index: heights[index] + rug[index] * 5, reverse=True):
            if all(abs(i - previous) >= min_peak_spacing for previous in selected_peaks):
                selected_peaks.append(i)
        for i in selected_peaks:
            center = crest[i]
            scale = float(np.clip((rug[i] - 65) / 200, .68, 1.23))
            radius = base_depth * (1.6 + .52 * scale)
            peak = (center[0] + base_depth * .04, center[1] - base_depth * (.53 + .32 * scale))
            left = (center[0] - radius * .95, center[1] + base_depth * .38)
            right = (center[0] + radius * 1.04, center[1] + base_depth * .43)
            saddle = (center[0] + radius * .10, center[1] + base_depth * .18)
            brush.polygon([left, peak, saddle, center, right, foot[i]], fill=pigment(ink[2], 160))
            brush.polygon([peak, saddle, right], fill=pigment(ink[0], 96))
            brush.line([left, peak, saddle, right], fill=pigment(ink[0], 139), width=1, joint="curve")
            brush.line([left, peak], fill=pigment((239, 243, 227), 117), width=1, joint="curve")
            if heights[i] > 2820 and rim[int(np.clip(points[i,1], 0, height-1)),
                                         int(np.clip(points[i,0], 0, width-1))] > .28:
                tip = (peak[0], peak[1] + base_depth * .20)
                brush.polygon([peak, (peak[0] - radius*.25, peak[1] + base_depth*.34), tip,
                               (peak[0] + radius*.31, peak[1] + base_depth*.36)],
                              fill=pigment((246, 248, 237), 188))
        snow = [i for i in range(len(points)-1)
                if valid[i] and valid[i+1]
                and rim[int(np.clip(points[i,1], 0, height-1)), int(np.clip(points[i,0], 0, width-1))] > .50
                and rim[int(np.clip(points[i+1,1], 0, height-1)), int(np.clip(points[i+1,0], 0, width-1))] > .50]
        for i in snow[::3]:
            a, b = crest[i], crest[i+1]
            brush.line([a, b], fill=pigment((247,249,239), 157), width=2, joint="curve")

        # Keep the individual silhouettes in real rugged terrain and the
        # river valleys free. No shifted DEM image underlies the painting.
        pixels = np.array(patch)
        pixels[..., 3] = np.uint8(pixels[..., 3] * line_masks[ymin:ymax, xmin:xmax])
        sheet.alpha_composite(Image.fromarray(pixels), (xmin,ymin))
    return sheet


def feather(shape):
    rows, cols = np.ogrid[:shape[0], :shape[1]]
    distance = np.minimum(np.minimum(cols+1, shape[1]-cols) / (shape[1] * .16),
                          np.minimum(rows+1, shape[0]-rows) / (shape[0] * .16))
    return unit(distance, 0, 1)


def pigment_layer(field, land):
    height, width = land.shape
    swatch = Image.open(PIGMENT_SOURCE).convert("RGB").resize((width, height), Image.Resampling.LANCZOS)
    texture = np.asarray(swatch, dtype=np.float32)
    texture = texture * .72 + np.array((181, 199, 174), dtype=np.float32) * .28

    slope = unit(field["slope"], .012, .092)
    rugged = unit(field["rugged"], 38, 185)
    ridge = field["ridge"]
    valley = field["valley"]
    relief_mask = np.clip((ridge * .62 + rugged * slope * .48) * (1 - valley * .72), 0, 1)
    alpha = relief_mask * land * .38
    return img(texture, alpha)


def painted_brushes(field, land, bounds, locate):
    height, width = land.shape
    degree_scale = width / (bounds[2] - bounds[0])
    landform_mask = np.asarray(unit(field["rugged"], 25, 122) * land * (1 - .48 * field["valley"]))
    sheet = Image.new("RGBA", (width, height))
    brush = ImageDraw.Draw(sheet)

    # Short hachures follow DEM contour tangents and fade with local relief.
    spacing = 17
    random = np.random.default_rng(1967)
    for y in range(spacing // 2, height - 1, spacing):
        for x in range(spacing // 2, width - 1, spacing):
            support = float(landform_mask[y, x])
            if support < .23 or random.random() > .34 + .48 * support:
                continue

            gradient = np.array([field["dx"][y, x], field["dy"][y, x]], dtype=float)
            if np.linalg.norm(gradient) < .08 or field["slope"][y, x] < .007:
                continue

            relief = float(unit(field["rugged"][y, x], 40, 180))
            length = float(8 + relief * 21)
            steps = max(3, round(length / 2))
            trace = []
            for direction in (-1, 1):
                point = np.array([x, y], dtype=float)
                previous_tangent = None
                segment = []
                for _ in range(steps):
                    px = int(np.clip(round(point[0]), 0, width - 1))
                    py = int(np.clip(round(point[1]), 0, height - 1))
                    local_gradient = np.array([field["dx"][py, px], field["dy"][py, px]], dtype=float)
                    magnitude = np.linalg.norm(local_gradient)
                    if magnitude < .08 or landform_mask[py, px] < .12:
                        break
                    tangent = np.array([-local_gradient[1], local_gradient[0]]) / magnitude
                    if previous_tangent is not None and np.dot(tangent, previous_tangent) < 0:
                        tangent *= -1
                    previous_tangent = tangent
                    point += tangent * direction * 2
                    if 1 <= point[0] < width - 1 and 1 <= point[1] < height - 1:
                        segment.append(tuple(point))
                trace.extend(reversed(segment) if direction < 0 else segment)

            if len(trace) < 3:
                continue
            elevation = float(field["regular"][y, x])
            color = (46, 89, 75) if elevation < 3200 else (43, 87, 106)
            alpha = int((28 + relief * 58) * support)
            brush.line(trace, fill=(*color, alpha), width=1 + int(relief > .72), joint="curve")
            if relief > .56 and random.random() < .42:
                highlight = [(px, py - 1.4) for px, py in trace]
                brush.line(highlight, fill=(221, 236, 219, int(18 + relief * 34)), width=1, joint="curve")

    for number, (_, family, corridor, weight, guide) in enumerate(RIDGES):
        lon, lat = zip(*guide)
        if (min(lon) > bounds[2] + corridor or max(lon) < bounds[0] - corridor
                or min(lat) > bounds[3] + corridor or max(lat) < bounds[1] - corridor):
            continue
        points, heights, ruggedness, valid = ridge_samples(
            guide, corridor, field["regular"], field["rugged"], locate, degree_scale
        )
        if valid.sum() < 8:
            continue

        margin = 44
        xmin = max(0, int(points[valid, 0].min()) - margin)
        ymin = max(0, int(points[valid, 1].min()) - margin)
        xmax = min(width, int(points[valid, 0].max()) + margin + 1)
        ymax = min(height, int(points[valid, 1].max()) + margin + 1)
        patch = Image.new("RGBA", (xmax - xmin, ymax - ymin))
        brush = ImageDraw.Draw(patch)
        range_random = np.random.default_rng(4109 + number * 131)
        indices = np.arange(2, len(points) - 2, 2)
        ink = PAINT[family]

        for index in indices:
            if not valid[index] or ruggedness[index] < 48 or heights[index] < 420:
                continue

            prominence = float(np.clip((ruggedness[index] - 28) / 265, 0, 1))
            if range_random.random() > .34 + .54 * prominence:
                continue

            tangent = points[index + 2] - points[index - 2]
            tangent /= max(.001, np.linalg.norm(tangent))
            normal = np.array([-tangent[1], tangent[0]])
            x, y = points[index]
            ix = int(np.clip(x, 0, width - 1))
            iy = int(np.clip(y, 0, height - 1))
            slope_x = float(field["dx"][iy, ix])
            slope_y = float(field["dy"][iy, ix])
            slope = float(field["slope"][iy, ix])
            downhill = np.array([slope_x, slope_y])
            side = -1 if np.dot(downhill, normal) >= 0 else 1
            brush_center = np.array([x - xmin, y - ymin]) + normal * side * (1.7 + 4.5 * prominence)
            length = float(np.clip(5.5 + prominence * 15 + range_random.uniform(-2.0, 3.0), 4.5, 23.0))
            bend = float(range_random.uniform(-1.7, 1.7) * (0.25 + prominence))
            line = [
                tuple(brush_center - tangent * length * .5),
                tuple(brush_center + tangent * bend),
                tuple(brush_center + tangent * length * .5 + normal * bend * .32),
            ]
            width_px = int(np.clip(round(1 + prominence * 2.6 + slope * 6), 1, 4))
            alpha = int((24 + prominence * 66 + min(slope * 110, 28)) * weight)
            color = ink[0] if side < 0 else ink[1]
            brush.line(line, fill=(*color, alpha), width=width_px, joint="curve")

            if prominence > .42 and range_random.random() < .44:
                highlight = [
                    (line[0][0] - normal[0] * 2.5, line[0][1] - normal[1] * 2.5),
                    (line[1][0] - normal[0] * 2.5, line[1][1] - normal[1] * 2.5),
                ]
                brush.line(highlight, fill=(228, 239, 221, int(24 + prominence * 48)), width=1)

            if heights[index] > 3600 and prominence > .55 and range_random.random() < .12:
                snow_line = [
                    (line[0][0] - normal[0], line[0][1] - normal[1]),
                    (line[1][0] - normal[0], line[1][1] - normal[1]),
                ]
                brush.line(snow_line, fill=(243, 247, 239, 74), width=1)

        pixels = np.asarray(patch).copy()
        mask = landform_mask[ymin:ymax, xmin:xmax]
        pixels[..., 3] = np.uint8(pixels[..., 3] * mask)
        sheet.alpha_composite(Image.fromarray(pixels), (xmin, ymin))
    return sheet


def projected_frame(bounds):
    west, south, east, north = bounds
    return west, source.mercator_y(north), east, source.mercator_y(south)


@lru_cache
def lake_polygons():
    name = "ne_10m_lakes.geojson"
    reference = Path(tempfile.gettempdir()) / "travel-atlas-geodata-v5.1.2" / name
    if reference.is_file() and not (source.CACHE / name).exists():
        (source.CACHE / name).write_bytes(reference.read_bytes())
    return tuple(source.natural_earth_polygons(name))


def feature_metadata(zoom, width, height, bounds, elevation):
    return {"bounds": bounds, "imageSize": [width, height], "sourceZoom": zoom,
            "rangeMeters": [round(float(elevation.min())), round(float(elevation.max()))]}


def land_mask(bounds, width, height):
    polygons = source.natural_earth_polygons("ne_10m_land.geojson")
    return np.asarray(source.natural_earth_mask(bounds, width, height, polygons)) > 127


@lru_cache
def river_stems():
    data = (OUT.parent / "china.js").read_text(encoding="utf-8")
    geography = json.loads(data.partition("window.TRAVEL_ATLAS_REGIONS.china = ")[2].strip().removesuffix(";"))
    return [line for _, rank, lines in geography["rivers"] if rank == 1 for line in lines]


def river_banks(width, height, locate, bounds):
    sheet = Image.new("L", (width, height))
    pen = ImageDraw.Draw(sheet)
    scale = width / (bounds[2] - bounds[0])
    for line in river_stems():
        points = [locate(x, y) for x, y in line]
        pen.line(points, fill=255, width=max(1, round(scale * .012)), joint="curve")
    return np.asarray(sheet.filter(ImageFilter.GaussianBlur(max(.75, scale * .012))),
                      dtype=np.float32) / 255


@lru_cache(maxsize=8)
def landform_material(name):
    with Image.open(LANDFORM_MATERIALS / f"{name}.webp") as material:
        return np.asarray(material.convert("RGB"), dtype=np.float32)


def sample_landform_material(name, field):
    material = landform_material(name)
    longitude, mercator = np.broadcast_arrays(field["longitudes"], field["mercator"][:, None])
    u = np.mod(longitude / 14.0, 2)
    v = np.mod(mercator / 9.0, 2)
    u = 1 - np.abs(u - 1)
    v = 1 - np.abs(v - 1)
    x = u * (material.shape[1] - 1)
    y = v * (material.shape[0] - 1)
    return atlas_painting.interpolate(material, x, y)


def geographic_extent(field, west, south, east, north, softness=1.0):
    longitude = field["longitudes"]
    latitude = field["latitudes"]
    return (unit(longitude, west, west + softness)
            * (1 - unit(longitude, east - softness, east))
            * unit(latitude, south, south + softness)
            * (1 - unit(latitude, north - softness, north)))


def union(*masks):
    return np.maximum.reduce(masks)


def river_valley_mask(width, height, locate, bounds):
    sheet = Image.new("L", (width, height))
    pen = ImageDraw.Draw(sheet)
    scale = width / (bounds[2] - bounds[0])
    for line in river_stems():
        pen.line([locate(lng, lat) for lng, lat in line], fill=255,
                 width=max(3, round(scale * .11)), joint="curve")
    radius = max(1.5, scale * .19)
    return np.asarray(sheet.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255


def art_layer(material_name, field, mask, strength, tint=None, tint_amount=0):
    paint = sample_landform_material(material_name, field)
    if tint is not None:
        paint = mix(paint, tint, np.full(mask.shape, tint_amount, dtype=np.float32))
    return img(paint, np.clip(mask * strength, 0, 1))


def landform_layers(bounds, elevation, land, ice, lakes, field, locate):
    land = land.astype(np.float32)
    lake_mask = lakes.astype(np.float32)
    ground = land * (1 - lake_mask)
    surface = field["surface"]
    rugged = field["rugged"]

    plateau_region = geographic_extent(field, 72, 25, 105, 41, 2.4)
    plateau = plateau_region * unit(surface, 2050, 3500) * (1 - .60 * unit(rugged, 140, 540)) * ground

    dry_basins = union(
        geographic_extent(field, 72, 33, 93, 44, 1.5),
        geographic_extent(field, 78, 42, 93, 49, 1.2),
        geographic_extent(field, 87, 34, 101, 40, 1.1),
    )
    basin_floor = .66 + .34 * field["basin"]
    basin_fans = unit(field["slope"], .004, .042) * (1 - unit(field["slope"], .09, .22))
    basin = dry_basins * np.clip(basin_floor + basin_fans * .28, 0, 1) \
        * (1 - .42 * unit(rugged, 155, 470)) * ground

    plains_region = union(
        geographic_extent(field, 114, 38, 136, 51, 1.5),
        geographic_extent(field, 104, 29, 122, 42, 1.3),
        geographic_extent(field, 108, 23, 123, 34, 1.2),
    )
    plain = plains_region * field["plain"] * (1 - .72 * unit(surface, 450, 1750)) \
        * (1 - .62 * basin) * ground

    eastern_hills = geographic_extent(field, 101, 20, 125, 39, 1.7)
    hill_shape = unit(rugged, 18, 72) * (1 - .65 * unit(rugged, 185, 390))
    hills = eastern_hills * hill_shape * (1 - .54 * unit(surface, 2450, 4300)) \
        * (1 - plateau) * (1 - basin) * ground

    channels = river_valley_mask(*land.shape[::-1], locate, bounds)
    valley_shape = np.maximum(field["valley"] * .48, channels * .92)
    valley = valley_shape * (1 - .56 * unit(rugged, 260, 620)) * ground

    glaciated = np.maximum(ice.astype(np.float32), unit(elevation, 4980, 5840)
                           * plateau_region * unit(rugged, 110, 520)) * ground
    shoreline = np.asarray(Image.fromarray(np.uint8(lake_mask * 255)).filter(
        ImageFilter.GaussianBlur(max(1, 12000 / field["metres"]))), dtype=np.float32) / 255
    lake_art = np.clip(lake_mask * .92 + shoreline * ground * .18, 0, 1)

    material_layers = {
        "plateau": art_layer("plateau", field, plateau, .90, (196, 214, 187), .14),
        "basin": art_layer("basin", field, basin, .93, (218, 210, 177), .12),
        "plain": art_layer("plain", field, plain, .88, (200, 219, 188), .16),
        "hills": art_layer("hills", field, hills, .90, (151, 187, 151), .12),
        "valley": art_layer("valley", field, valley, .88, (167, 207, 184), .15),
        "lake": art_layer("lake", field, lake_art, .86, (174, 218, 215), .12),
        "glacier": art_layer("plateau", field, glaciated, .86, (222, 239, 242), .48),
    }

    return material_layers


def sea_art_layer(existing, field):
    pixels = np.asarray(existing.convert("RGBA"), dtype=np.float32)
    pigment = sample_landform_material("sea", field)
    pixels[..., :3] = pixels[..., :3] * .67 + pigment * .33
    return Image.fromarray(np.uint8(np.clip(pixels, 0, 255)), "RGBA")


@lru_cache(maxsize=1)
def national_terrain():
    zoom, width, bounds = PATCHES["china"]
    height, locate = projection(bounds, width)
    elevation = source.load_elevation(bounds, zoom, width, height)
    land = land_mask(bounds, width, height)
    field = fields(elevation, bounds)
    passages = atlas_painting.ridge_catalog(field, land, projected_frame(bounds), locate, RIDGES, ridge_samples)
    return elevation, land, field, passages


def terrain_layers(name, spec, art_only=False):
    zoom, width, bounds = spec
    height, locate = projection(bounds, width)
    elevation, land, field, passages = national_terrain()
    if name != "china":
        elevation = source.load_elevation(bounds, zoom, width, height)
        land = land_mask(bounds, width, height)
        field = fields(elevation, bounds)
    ice = np.asarray(source.natural_earth_mask(bounds, width, height,
                     source.natural_earth_polygons("ne_50m_glaciated_areas.geojson")), dtype=np.float32) / 255
    frame = projected_frame(bounds)
    lakes = np.asarray(source.natural_earth_mask(bounds, width, height, lake_polygons())) > 127
    result = feature_metadata(zoom, width, height, bounds, elevation)
    layers = atlas_painting.wash(field, land, lakes, frame, source.mercator_y)
    layers["sea"] = sea_art_layer(layers["sea"], field)
    layers.update(landform_layers(bounds, elevation, land, ice, lakes, field, locate))
    support = (land & ~lakes) * (1 - .78 * river_banks(width, height, locate, bounds))
    art_scale = {"china": 1.75, "qinling": 1.65}.get(name, 1)
    art_size = (round(width * art_scale), round(height * art_scale))
    layers["painting"] = atlas_painting.mountains(field, support, ice, frame, passages, art_size)
    result["paintingSize"] = list(art_size)
    layers.update(terrain_foundation(elevation, land, ice, field))
    if not art_only or not all((OUT / f"{name}-{key}.webp").is_file() for key in ("art", "brush", "texture")):
        layers.update(terrain_reference_layers(bounds, elevation, land, ice, field, locate))
    edge_at = lru_cache(maxsize=2)(china_feather if name == "china" else feather)
    for key, layer in layers.items():
        layer = layer.convert("RGBA")
        edge = edge_at(layer.size[::-1])
        layer.putalpha(Image.fromarray(np.uint8(np.asarray(layer.getchannel("A")) * edge)))
        save(layer, f"{name}-{key}.webp")
    print(f"{name}: {width} × {height}, source z{zoom}, {result['rangeMeters']}", flush=True)
    return result


def china_feather(shape):
    rows, cols = np.ogrid[:shape[0], :shape[1]]
    distance = np.minimum(np.minimum(cols+.5, shape[1]-cols-.5) / (shape[1] * .065),
                          np.minimum(rows+.5, shape[0]-rows-.5) / (shape[0] * .075))
    return unit(distance, 0, 1)


def terrain_foundation(elevation, land, ice, field):
    color = palette(elevation, field, land, ice)
    light, single = exposures(field, land)
    natural = np.where(land, np.clip(236 - elevation * .021, 32, 240), np.clip(222 + elevation * .009, 105, 221))
    raw = np.stack((natural, natural, natural), axis=-1)
    raw[~land] *= [0.87, .97, 1.04]
    contrast = np.uint8(np.clip(single * 209 + 40, 0, 255))
    hill = Image.fromarray(np.where(land, contrast, 232).astype(np.uint8)).convert("RGB")
    return {"base": img(raw), "color": img(color), "light": light, "hill": hill}


def terrain_reference_layers(bounds, elevation, land, ice, field, locate):
    return {"art": painted_ranges(elevation, field, land, ice, bounds, locate),
            "brush": painted_brushes(field, land, bounds, locate),
            "texture": pigment_layer(field, land)}


def world_painting():
    width = 2640
    bounds = source.WORLD
    height, locate = projection(bounds, width)
    elevation = source.load_elevation(bounds, 4, width, height)
    land = np.asarray(source.natural_earth_mask(bounds, width, height,
                      source.natural_earth_polygons("ne_50m_land.geojson"))) > 127
    ice = np.asarray(source.natural_earth_mask(bounds, width, height,
                     source.natural_earth_polygons("ne_50m_glaciated_areas.geojson")), dtype=np.float32) / 255
    field = fields(elevation, bounds)
    frame = projected_frame(bounds)
    passages = atlas_painting.ridge_catalog(field, land, frame, locate, WORLD_RIDGES + RIDGES,
                                           ridge_samples, add_branches=False)
    painting = atlas_painting.mountains(field, land, ice, frame, passages)
    painting.save(OUT.parent / "relief-world-painting.webp", quality=88, method=5)
    print(f"world painting: {width} × {height}, source z4", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", choices=[*PATCHES, "world"])
    parser.add_argument("--art-only", action="store_true", help="Keep existing ridge and pigment comparisons")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    source.CACHE.mkdir(exist_ok=True)
    if args.only == "world":
        world_painting()
        raise SystemExit()
    index = OUT / "patches.json"
    assets = json.loads(index.read_bytes()) if index.exists() and args.only else {}
    for patch_name, patch_spec in PATCHES.items():
        if args.only is None or args.only == patch_name:
            assets[patch_name] = terrain_layers(patch_name, patch_spec, args.art_only)
    index.write_text(json.dumps(assets, separators=(",", ":")), encoding="utf-8")
    (OUT / "patches.js").write_text("window.TRAVEL_ATLAS_RELIEF_PATCHES = " +
        json.dumps(assets, separators=(",", ":")) + ";", encoding="utf-8")
    mask = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
    mask.putalpha(Image.fromarray(np.uint8(feather((256, 256)) * 255)))
    mask.save(OUT / "patch-feather.webp", lossless=True)
