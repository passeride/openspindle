#!/usr/bin/env python3
"""
Spinnvill's model of the Makera Z1 Vacuum Bed, as two parts: the aluminium vacuum plate with its
side manifolds, which is screwed to the bed, and the MDF board that lies in it, whose top the
stock is held on. Writes one STEP file for each beside this script; scripts/z1-vacuum-bed.mjs
turns them into the bundled models:

    pip install cadquery
    python3 scripts/models/z1-vacuum-bed.py
    node scripts/z1-vacuum-bed.mjs

Makera publishes no CAD for the vacuum bed. Its dimensions were measured on one with calipers
and a tape: the plate 216 wide, 206 deep and 19.95 thick, a 5 mm rim around the MDF, which is
5.34 thick and flush with the rim, a notch for the tool setter 24 wide and 18 deep at the back
right, and a suction manifold on each side, 91 long from 15 behind the front edge, standing out
15.27 and 19.74 high. Its four M5 screws are 184 apart across and 114 apart front to back, 17
from the left edge and 15 from the right: the Z1 bed's holes at X −92.5 and 93, Y 56, and X −91
and 93, Y −58 and −60.5 from the bed's centre (z1-bed.ts), so the plate is centred on the bed.

The pads and channels under the MDF are drawn from photographs: they are hidden while the MDF is
in, and only their pitch is known (about 13.5 mm).

Millimetres, Z up. Both frames have their origin at the plate's front-left bottom corner: X to
the right, Y from front to back, Z 0 on the bed.
"""
import os

import cadquery as cq

HERE = os.path.dirname(os.path.abspath(__file__))

WIDTH = 216.0
DEPTH = 206.0
HEIGHT = 19.95
RIM = 5.0
MDF = 5.34
SEAT = HEIGHT - MDF  # the MDF's underside
CORNER = 3.0  # the seat's and the notch's inside corners
# The tool setter's notch, at the back-right corner: its width along X and depth along Y.
NOTCH = (24.0, 18.0)
# Two finger recesses in the front rim, to lift the MDF out: their left ends, width and depth.
FINGER = {"at": (17.0, 174.0), "width": 25.0, "depth": 3.0}
# The vacuum field under the MDF: a pocket 2 deep inside a 5 mm ledge, with square pads on a
# 13.5 mm pitch standing to the MDF's underside.
FIELD = {"inset": 5.0, "depth": 2.0, "pitch": 13.5, "pad": 8.0}
# The four M5 screws: through holes in counterbores in the seat, under the MDF.
TO_BED = (-108.0, -103.0)  # the plate's front-left corner from the bed's centre
SCREWS = [(x - TO_BED[0], y - TO_BED[1]) for x, y in ((-92.5, 56), (93, 56), (-91, -58), (93, -60.5))]
SCREW_HOLE = 5.5
SCREW_COUNTERBORE = (9.5, 5.5)
# The suction manifolds: from Y 15 along each side, 91 long, standing out 15.27, 19.74 high.
MANIFOLD = {"from": 15.0, "length": 91.0, "out": 15.27, "height": 19.74, "round": 5.0, "flange": 2.5}


def box(x0, x1, y0, y1, z0, z1):
    return cq.Workplane("XY").box(x1 - x0, y1 - y0, z1 - z0, centered=False).translate((x0, y0, z0))


def rounded(x0, x1, y0, y1, z0, z1, radius):
    """A box whose vertical edges are rounded."""
    return box(x0, x1, y0, y1, z0, z1).edges("|Z").fillet(radius)


def outline(inset, z0, z1):
    """The plate's outline inset by `inset`, around the notch, from `z0` to `z1`, with round corners."""
    nx, ny = NOTCH
    points = [
        (inset, inset), (WIDTH - inset, inset), (WIDTH - inset, DEPTH - ny - inset),
        (WIDTH - nx - inset, DEPTH - ny - inset), (WIDTH - nx - inset, DEPTH - inset), (inset, DEPTH - inset),
    ]
    shape = cq.Workplane("XY").workplane(offset=z0).polyline(points).close().extrude(z1 - z0)
    return shape.edges("|Z").fillet(CORNER) if inset > 0 else shape


def plate():
    nx, ny = NOTCH
    shape = outline(0, 0, HEIGHT)
    # Round the notch's inside corner, and break the top edges.
    shape = shape.edges("|Z").edges(cq.selectors.NearestToPointSelector((WIDTH - nx, DEPTH - ny, HEIGHT / 2))).fillet(CORNER)
    shape = shape.faces(">Z").edges().chamfer(0.5)
    # The MDF's seat, and the finger recesses in the front rim.
    shape = shape.cut(outline(RIM, SEAT, HEIGHT + 1))
    f = FINGER
    for x in f["at"]:
        shape = shape.cut(rounded(x, x + f["width"], RIM - f["depth"], RIM + 1, SEAT, HEIGHT + 1, 1.0))
    # The vacuum field and its pads.
    v = FIELD
    inner = RIM + v["inset"]
    shape = shape.cut(outline(inner, SEAT - v["depth"], SEAT + 0.01))
    nx_count = int((WIDTH - 2 * inner - v["pad"]) // v["pitch"]) + 1
    ny_count = int((DEPTH - 2 * inner - v["pad"]) // v["pitch"]) + 1
    x0 = (WIDTH - (nx_count - 1) * v["pitch"] - v["pad"]) / 2
    y0 = (DEPTH - (ny_count - 1) * v["pitch"] - v["pad"]) / 2
    for i in range(nx_count):
        for j in range(ny_count):
            x, y = x0 + i * v["pitch"], y0 + j * v["pitch"]
            # Leave out pads in the notch's corner of the field and over the screws.
            if x + v["pad"] > WIDTH - nx - inner and y + v["pad"] > DEPTH - ny - inner:
                continue
            if any(abs(x + v["pad"] / 2 - sx) < 8 and abs(y + v["pad"] / 2 - sy) < 8 for sx, sy in SCREWS):
                continue
            shape = shape.union(box(x, x + v["pad"], y, y + v["pad"], SEAT - v["depth"], SEAT))
    # The screws' holes and counterbores.
    diameter, depth = SCREW_COUNTERBORE
    for x, y in SCREWS:
        shape = shape.cut(cq.Workplane("XY").workplane(offset=-1).center(x, y).circle(SCREW_HOLE / 2).extrude(HEIGHT + 2))
        shape = shape.cut(cq.Workplane("XY").workplane(offset=SEAT - FIELD["depth"] - depth).center(x, y).circle(diameter / 2).extrude(depth + FIELD["depth"] + 1))
    # The manifolds: a flange against the plate and a rounded body.
    m = MANIFOLD
    y0, y1 = m["from"], m["from"] + m["length"]
    for side, sign in ((0.0, -1), (WIDTH, 1)):
        far = side + sign * m["out"]
        flange = box(min(side, side + sign * m["flange"]), max(side, side + sign * m["flange"]), y0, y1, 0, m["height"])
        body = rounded(min(side + sign * m["flange"], far) - (0.01 if sign > 0 else 0), max(side + sign * m["flange"], far) + (0.01 if sign < 0 else 0), y0 + 6, y1 - 6, 1.0, m["height"] - 2.0, m["round"])
        shape = shape.union(flange).union(body)
    return shape


def mdf():
    """The MDF board in its seat, its top flush with the rim."""
    return outline(RIM + 0.1, SEAT, HEIGHT).faces(">Z").edges().chamfer(0.3)


def main():
    for name, shape in (("makera-z1-vacuum-bed", plate()), ("makera-z1-vacuum-bed-mdf", mdf())):
        solid = shape.val()
        bb = solid.BoundingBox()
        print(f"{name}: valid {solid.isValid()}, volume {solid.Volume():.0f} mm³, "
              f"X {bb.xmin:.2f}..{bb.xmax:.2f} Y {bb.ymin:.2f}..{bb.ymax:.2f} Z {bb.zmin:.2f}..{bb.zmax:.2f}")
        cq.exporters.export(shape, os.path.join(HERE, f"{name}.step"))


if __name__ == "__main__":
    main()
