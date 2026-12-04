"""Paint a georeferenced watercolor relief from public Mapzen terrain tiles."""

from __future__ import annotations

import argparse
import io
import json
import math
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from itertools import accumulate
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent
DESTINATION = ROOT / "assets" / "atlas"
CACHE = Path(tempfile.gettempdir()) / "travel-atlas-terrarium"
TILE_URL = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium"
NATURAL_EARTH = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson"
TILE_SIZE = 256
MERCATOR_LIMIT = 85.0511287798066
WORLD = (-180, -MERCATOR_LIMIT, 180, MERCATOR_LIMIT)
CHINA = (54, 8, 152, 61)
LAND_TINTS = [
    (0, (248, 246, 231)), (200, (245, 241, 224)),
    (800, (236, 232, 210)), (1800, (229, 228, 206)),
    (3000, (224, 230, 218)), (4000, (214, 226, 220)),
    (5000, (214, 226, 224)), (6200, (230, 236, 232)),
    (7800, (249, 249, 243)),
]
WATER_TINTS = [
    (-10100, (113, 172, 184)), (-6200, (119, 181, 192)),
    (-2800, (133, 190, 199)), (-740, (155, 208, 209)),
    (-190, (176, 219, 216)), (-24, (202, 231, 223)),
    (0, (216, 238, 227)),
]


def mercator_y(latitude):
    return -math.degrees(math.asinh(math.tan(math.radians(latitude))))


def download_tile(tile):
    zoom, column, row = tile
    filename = CACHE / f"{zoom}-{column}-{row}.png"
    for attempt in range(3):
        try:
            if filename.exists():
                contents = filename.read_bytes()
            else:
                with urlopen(f"{TILE_URL}/{zoom}/{column}/{row}.png", timeout=20) as response:
                    contents = response.read()
            with Image.open(io.BytesIO(contents)) as image:
                rgb = np.asarray(image.convert("RGB"), dtype=np.float32)
            if not filename.exists():
                filename.write_bytes(contents)
            return rgb[:, :, 0] * 256 + rgb[:, :, 1] + rgb[:, :, 2] / 256 - 32768
        except (OSError, URLError):
            filename.unlink(missing_ok=True)
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


def load_elevation(bounds, zoom, width, height):
    columns = rows = 2**zoom
    world_pixels = columns * TILE_SIZE
    west, south, east, north = bounds
    left = (west + 180) / 360 * world_pixels
    right = (east + 180) / 360 * world_pixels
    top = (mercator_y(north) + 180) / 360 * world_pixels
    bottom = (mercator_y(south) + 180) / 360 * world_pixels

    first_column = max(0, math.floor((left - 3) / TILE_SIZE))
    last_column = min(columns, math.ceil((right + 3) / TILE_SIZE))
    first_row = max(0, math.floor((top - 3) / TILE_SIZE))
    last_row = min(rows, math.ceil((bottom + 3) / TILE_SIZE))
    coordinates = [
        (zoom, column, row)
        for column in range(first_column, last_column)
        for row in range(first_row, last_row)
    ]
    elevation = np.empty(
        ((last_row - first_row) * TILE_SIZE, (last_column - first_column) * TILE_SIZE),
        dtype=np.float32,
    )
    with ThreadPoolExecutor(max_workers=20) as pool:
        for (_, column, row), tile in zip(coordinates, pool.map(download_tile, coordinates)):
            x = (column - first_column) * TILE_SIZE
            y = (row - first_row) * TILE_SIZE
            elevation[y : y + TILE_SIZE, x : x + TILE_SIZE] = tile

    image = Image.fromarray(elevation)
    transform = (
        (right - left) / width, 0, left - first_column * TILE_SIZE,
        0, (bottom - top) / height, top - first_row * TILE_SIZE,
    )
    return np.asarray(image.transform((width, height), Image.Transform.AFFINE, transform, Image.Resampling.BICUBIC))


def natural_earth_rings():
    document = (ROOT / "atlas-geography.js").read_text(encoding="utf-8")
    topology = json.loads(document.partition("window.TRAVEL_ATLAS_GEOGRAPHY = ")[2].strip().rstrip(";"))
    x_scale, y_scale = topology["transform"]["scale"]
    x_origin, y_origin = topology["transform"]["translate"]
    arcs = [
        [
            (x * x_scale + x_origin, y * y_scale + y_origin)
            for x, y in zip(accumulate(point[0] for point in arc), accumulate(point[1] for point in arc))
        ]
        for arc in topology["arcs"]
    ]
    for polygon in topology["land"]:
        rings = []
        for ring in polygon:
            coordinates = []
            for index in ring:
                vertices = arcs[index] if index >= 0 else reversed(arcs[~index])
                for longitude, latitude in vertices:
                    if coordinates:
                        previous = coordinates[-1][0]
                        longitude = previous + (longitude - previous + 180) % 360 - 180
                    coordinates.append((longitude, latitude))
            first, last = coordinates[0], coordinates[-1]
            if abs(last[0] - first[0]) > 180:
                pole = math.copysign(MERCATOR_LIMIT, first[1])
                coordinates.extend([(last[0], pole), (first[0], pole)])
            rings.append(coordinates)
        yield rings


def natural_earth_mask(bounds, width, height, polygons):
    west, south, east, north = bounds
    top, bottom = mercator_y(north), mercator_y(south)
    x_scale = width / (east - west)
    y_scale = height / (bottom - top)
    mask = Image.new("L", (width, height))
    draw = ImageDraw.Draw(mask)
    for rings in polygons:
        for offset in (-360, 0, 360):
            if min(point[1] for point in rings[0]) > north or max(point[1] for point in rings[0]) < south:
                continue
            for index, ring in enumerate(rings):
                if max(point[0] for point in ring) + offset < west or min(point[0] for point in ring) + offset > east:
                    continue
                points = [
                    ((longitude + offset - west) * x_scale - 0.5, (mercator_y(
                        max(-MERCATOR_LIMIT, min(latitude, MERCATOR_LIMIT))
                    ) - top) * y_scale - 0.5)
                    for longitude, latitude in ring
                ]
                draw.polygon(points, fill=(255 if index == 0 else 0))
    return mask


def natural_earth_polygons(name):
    filename = CACHE / name
    if filename.exists():
        data = filename.read_bytes()
    else:
        with urlopen(f"{NATURAL_EARTH}/{name}", timeout=45) as response:
            data = response.read()
    document = json.loads(data)
    if not filename.exists():
        filename.write_bytes(data)
    for feature in document["features"]:
        geometry = feature["geometry"]
        if geometry["type"] == "Polygon":
            yield geometry["coordinates"]
        elif geometry["type"] == "MultiPolygon":
            yield from geometry["coordinates"]


def blend_positions(values, stops, channel):
    return np.interp(values, [position for position, _ in stops], [color[channel] for _, color in stops])


def terrain_gradient(elevation, distance, texel_size):
    south = elevation[distance * 2 :, distance : -distance]
    north = elevation[: -distance * 2, distance : -distance]
    east = elevation[distance : -distance, distance * 2 :]
    west = elevation[distance : -distance, : -distance * 2]
    center = elevation[distance : -distance, distance : -distance]
    run = (east - west) / (texel_size * distance * 2)
    rise = (south - north) / (texel_size * distance * 2)
    curvature = (center - (north + south + west + east) / 4) / texel_size
    return rise, run, curvature


def wash_light(rise, run, exaggeration):
    y, x = rise * exaggeration, run * exaggeration
    return (0.64 + 0.58 * x + 0.51 * y) / np.sqrt(1 + x * x + y * y) - 0.64


def smoothstep(value):
    value = np.clip(value, 0, 1)
    return value * value * (3 - 2 * value)


def soften_surface(values, radius):
    # Two separable box passes approximate a bell-shaped filter and preserve
    # floating-point elevations, including shallow water and sub-zero basins.
    for _ in range(2):
        for axis in range(2):
            oriented = np.moveaxis(values, axis, -1)
            padding = [(0, 0)] * (values.ndim - 1) + [(radius + 1, radius)]
            sums = np.cumsum(np.pad(oriented, padding, mode="edge"), axis=-1, dtype=np.float64)
            averaged = (sums[..., 2 * radius + 1 :] - sums[..., : -2 * radius - 1]) / (2 * radius + 1)
            values = np.moveaxis(averaged.astype(np.float32), -1, axis)
    return values


def mix(first, second, amount):
    return first + (second - first) * amount


def paint(elevation, land_mask, glacier_mask, bounds, detailed=False):
    height, width = elevation.shape
    west, south, east, north = bounds
    degrees_per_texel = (east - west) / width
    mercator_rows = mercator_y(north) + (np.arange(height) + 0.5) * (mercator_y(south) - mercator_y(north)) / height
    texel_size = 111319.49 * degrees_per_texel / np.cosh(np.radians(mercator_rows))
    longitude = west + (np.arange(width)[None, :] + 0.5) * degrees_per_texel
    latitudes = np.degrees(np.arctan(np.sinh(-np.radians(mercator_rows))))
    pixels = np.empty((height, width, 3), dtype=np.uint8)
    coast = np.asarray(land_mask)
    glaciers = np.asarray(glacier_mask)

    # Read terrain at three scales. The broad surface defines the folds of
    # the whole range. Middle and fine surfaces retain its valleys and crests.
    fine = soften_surface(elevation, max(1, round(0.030 / degrees_per_texel)))
    middle = soften_surface(fine, max(1, round(0.103 / degrees_per_texel)))
    broad = soften_surface(middle, max(2, round(0.31 / degrees_per_texel)))
    shallows = soften_surface(np.minimum(0, elevation), max(2, round(0.16 / degrees_per_texel)))
    coastal_light = np.asarray(land_mask.filter(ImageFilter.GaussianBlur(max(1, 0.25 / degrees_per_texel))))
    span = 2
    surfaces = [np.pad(layer, span, mode="edge") for layer in (fine, middle, broad)]

    for start in range(0, height, 128):
        end = min(start + 128, height)
        land = coast[start:end] > 127
        ice = glaciers[start:end] * (1 / 255)
        heights = fine[start:end]
        latitude = latitudes[start:end, None]
        texels = texel_size[start:end, None]
        fine_y, fine_x, fine_bend = terrain_gradient(surfaces[0][start : end + span * 2], span, texels)
        mid_y, mid_x, _ = terrain_gradient(surfaces[1][start : end + span * 2], span, texels)
        broad_y, broad_x, _ = terrain_gradient(surfaces[2][start : end + span * 2], span, texels)

        # Lay in broad pigment first, then charge the wetter mid-tones and
        # steep faces. A gently recessed valley keeps most of the base color.
        broad_slope = np.hypot(broad_y, broad_x)
        mid_slope = np.hypot(mid_y, mid_x)
        fine_slope = np.hypot(fine_y, fine_x)
        shoulder = middle[start:end] - broad[start:end]
        rib = heights - middle[start:end]
        humid = smoothstep((longitude - 93) / 26) * (0.68 + 0.32 * smoothstep((42 - latitude) / 15))
        range_wash = smoothstep((0.58 * broad_slope + 0.42 * mid_slope - 0.003) / (0.031 - 0.014 * humid))
        crest = smoothstep((rib + 43) / 280) * smoothstep((fine_slope + mid_slope) / 0.050)
        steep = smoothstep((0.66 * mid_slope + 0.34 * fine_slope - 0.009) / (0.049 - 0.016 * humid))
        rim = smoothstep((shoulder + 45) / 490)
        mountain = np.clip(0.63 * range_wash + 0.33 * steep + 0.21 * rim, 0, 1)
        mountain *= smoothstep((heights + 35) / 225)

        light = (0.47 * wash_light(broad_y, broad_x, 9) +
                 0.40 * wash_light(mid_y, mid_x, 8.5) +
                 0.13 * wash_light(fine_y, fine_x, 7))
        shade = smoothstep((-light + crest * 0.12 - 0.010) / 0.31)
        glow = smoothstep((light + 0.02) / 0.27)
        shadow_load = np.clip(mountain * (0.57 + 0.48 * shade) + crest * 0.20, 0, 0.99)
        ridge_edge = smoothstep((fine_bend - 0.008) / 0.08) * crest
        alpine = smoothstep((heights - 2600) / 2400)
        snow = np.maximum(ice * 0.85, smoothstep((heights - 5300) / 1250) * glow * (0.22 + 0.48 * crest))

        dry = (1 - smoothstep((longitude - 88) / 20)) * smoothstep((latitude - 31) / 9) * (1 - alpine)
        # Along the northern and western edges, lighter washes suggest
        # distance. The east and south keep their color through this glaze.
        north_fade = smoothstep((latitude - 42.5) / 15) * (1 - 0.58 * smoothstep((longitude - 109) / 20))
        west_fade = smoothstep((79 - longitude) / 21)
        atmosphere = np.clip(0.79 * north_fade + 0.49 * west_fade, 0, 0.85) if detailed else 0

        water_depth = mix(shallows[start:end], np.minimum(0, heights), 0.22)
        shelf = coastal_light[start:end] / 255
        for channel in range(3):
            ground = blend_positions(heights, LAND_TINTS, channel)
            ground = mix(ground, (215, 229, 194)[channel], humid * (1 - alpine) * 0.65)
            ground = mix(ground, (241, 226, 190)[channel], dry * (1 - mountain) * 0.72)
            foothill = mix((183, 205, 165)[channel], (145, 180, 129)[channel], humid)
            foothill = mix(foothill, (177, 199, 199)[channel], alpine)
            wash = mix(ground, foothill, range_wash * (0.41 + 0.47 * rim))
            lit_face = mix((158, 188, 150)[channel], (108, 160, 120)[channel], humid)
            lit_face = mix(lit_face, (132, 170, 178)[channel], alpine)
            ink = mix((73, 124, 109)[channel], (44, 105, 86)[channel], humid)
            ink = mix(ink, (45, 94, 119)[channel], alpine)
            reflected_light = glow * (11, 10, 5)[channel]
            pigment = mix(lit_face, ink, 0.74 * shade + 0.13 * crest)
            terrain = mix(wash, pigment + reflected_light, shadow_load)
            terrain = mix(terrain, (47, 98, 105)[channel], ridge_edge * 0.15 * (1 - snow))
            terrain = mix(terrain, (245, 248, 245)[channel], snow)
            terrain = mix(terrain, (243, 244, 232)[channel], atmosphere * (0.76 + 0.24 * mountain))

            lit_water = blend_positions(water_depth, WATER_TINTS, channel)
            lit_water = mix(lit_water, (227, 242, 233)[channel], np.clip(shelf * 1.06, 0, 0.52))
            pixels[start:end, :, channel] = np.clip(np.where(land, terrain, lit_water), 0, 255)

    image = Image.fromarray(pixels)
    if detailed:
        # The regional crop shares the global coast and tint ramp and fades to it
        # over several degrees, including the offshore shelf.
        rows, columns = np.indices((height, width), sparse=True)
        x_distance = np.minimum(columns + 0.5, width - columns - 0.5) / width
        y_distance = np.minimum(rows + 0.5, height - rows - 0.5) / height
        edge_alpha = (smoothstep(x_distance * 15) * smoothstep(y_distance * 9) * 255).astype(np.uint8)
        image.putalpha(Image.fromarray(edge_alpha))
    return image


def render(bounds, zoom, width, filename, detailed=False):
    west, south, east, north = bounds
    height = round(width * (mercator_y(south) - mercator_y(north)) / (east - west))
    print(f"Rendering {filename} ({width} × {height})", flush=True)
    heights = load_elevation(bounds, zoom, width, height)
    land_rings = natural_earth_polygons("ne_10m_land.geojson") if detailed else natural_earth_rings()
    land = natural_earth_mask(bounds, width, height, land_rings)
    glacier_rings = natural_earth_polygons("ne_50m_glaciated_areas.geojson")
    glaciers = natural_earth_mask(bounds, width, height, glacier_rings).filter(ImageFilter.GaussianBlur(1.5))
    return paint(heights, land, glaciers, bounds, detailed)


def main():
    parser = argparse.ArgumentParser(description="Build the travel atlas terrain layers from public DEM tiles.")
    parser.add_argument("mode", choices=["preview", "world", "china", "all"], default="all", nargs="?")
    args = parser.parse_args()
    CACHE.mkdir(exist_ok=True)
    DESTINATION.mkdir(parents=True, exist_ok=True)

    if args.mode == "preview":
        preview = render(WORLD, 2, 1024, "world preview")
        preview.resize((752, 752), Image.Resampling.LANCZOS).save(
            DESTINATION / "relief-world-preview.webp", quality=76, method=6
        )

    if args.mode in ("world", "all"):
        world = render(WORLD, 4, 3584, "world relief")
        world.save(DESTINATION / "relief-world.webp", quality=79, method=6)
        world.resize((752, 752), Image.Resampling.LANCZOS).save(
            DESTINATION / "relief-world-preview.webp", quality=76, method=6
        )

    if args.mode in ("china", "all"):
        china = render(CHINA, 6, 3328, "China relief", detailed=True)
        china.save(DESTINATION / "relief-china.webp", quality=82, method=6)


if __name__ == "__main__":
    main()

