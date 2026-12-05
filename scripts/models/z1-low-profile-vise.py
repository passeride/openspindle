#!/usr/bin/env python3
"""
Spinnvill's model of the Makera Z1 Low-Profile Vise, as two parts that are placed apart: the vise
(its body with the fixed jaw, which is screwed to the bed) and its movable jaw (which slides
along the body's T-slots and is placed for each job). Writes one STEP file for each, with stepped or flat jaw plates, beside this
script; scripts/z1-low-profile-vise.mjs turns them into the bundled models:

    pip install cadquery
    python3 scripts/models/z1-low-profile-vise.py
    node scripts/z1-low-profile-vise.mjs

Makera publishes no CAD for the vise. The dimensions were measured from a vise and its parts'
cross-sections, and its holes are placed where the Z1 bed's own holes are (z1-bed.ts): two
4 mm dowel pins in the bed's outermost dowel holes, Y −7 from the bed's centre, and six M5
screws in the holes at X −95.5, −8 and 95.5, Y −18 and −85. The bed's holes decide where the
vise's holes are, so a vise the bed takes is placed right however its other dimensions err.
Checked with calipers on a vise: the body 15.07 high (15.08 here), the jaw plates 20.00 and
19.97 (20), the movable jaw's block 14.41 (14.37); the body's screw heads sit below its top.

Millimetres, Z up. The vise's frame has its origin at the body's front-left bottom corner: X
along the body, the fixed jaw at the left (X 0) and its clamping face looking +X; Y from front to
back; Z 0 on the bed. The movable jaw's frame has its origin in the middle of its clamping face,
at its foot, where it stands on the body's top: its clamping face looks −X, towards the fixed
jaw.
"""
import os
import cadquery as cq

HERE = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------------------------------------
# The body: an extruded profile, 225.5 long, 102.92 wide and 15.08 high.
LENGTH = 225.5
WIDTH = 102.92
HEIGHT = 15.08
MIDDLE = WIDTH / 2
# A raised ridge along the middle, which the jaws straddle, with 55° sides down to a 3 mm ledge
# at each side; the jaws' feet stand on the ledges.
LEDGE = 12.08
RIDGE_FOOT = 8.8  # from each side, where the ridge's slope meets the ledge
RIDGE_TOP = 10.86  # from each side, where the slope meets the top
# A groove along each outer side.
SIDE_GROOVE = {"depth": 3.0, "bottom": 4.5, "top": 8.58}
# A channel along each side under the ledge, open at the body's ends.
CHANNEL = {"outer": 7.0, "inner": 14.0, "bottom": 4.5, "step": 8.58, "slope": 10.64, "top": 11.5, "top_inner": 12.65}
# Three T-slots along the top, 24 apart: a 6 mm neck 4 deep, a 10 mm head 4 high, and a 6 mm
# relief under it.
T_SLOTS = [MIDDLE - 24, MIDDLE, MIDDLE + 24]
T_NECK = (6.0, 11.08)  # width, bottom
T_HEAD = (10.0, 7.08)
T_RELIEF = (6.0, 4.58)
# The fixed jaw's key sits in a 4 mm cross-groove, 2.4 deep, between the T-slots.
KEY_GROOVE = {"from": 10.5, "to": 14.5, "bottom": 12.68}
# The bed's holes, from the body's front-left bottom corner: the body's left end is 112.75
# left of the bed's centre and its front 102.96 in front of it.
TO_BED = (-112.75, -102.96)
SCREWS = [(x - TO_BED[0], y - TO_BED[1]) for x in (-95.5, -8, 95.5) for y in (-85, -18)]
PINS = [(x - TO_BED[0], -7 - TO_BED[1]) for x in (-95.5, 95.5)]
SCREW_HOLE = 5.5
# The M5 cap screws' heads sit below the ridge's top, so the movable jaw slides over them.
SCREW_COUNTERBORE = (9.5, 5.5)
PIN_HOLE = (4.0, 8.0)

# ---------------------------------------------------------------------------------------------
# The jaws: each a block straddling the ridge with a plate screwed to its face.
JAW_WIDTH = 100.24
JAW_FRONT = MIDDLE - JAW_WIDTH / 2  # 1.34
BLOCK_HEIGHT = 14.37  # from the ledge, 11.37 above the ridge's top
# Makera ships two pairs of plates: stepped, whose top 2.92 is set back 1.92 so thin stock can
# stand on the step, and flat. Both are 12 thick and 20 high.
PLATE = {"thickness": 12.0, "height": 20.0, "step": 1.92, "step_height": 2.92}
# Each block is held by two M5 cap screws into T-nuts in the outer T-slots, in counterbores.
BLOCK_SCREW = {"hole": 5.5, "counterbore": 9.0, "depth": 5.65, "spacing": 48.0}
# Each plate is held by two M5 cap screws from its face into its block, 65 apart.
PLATE_SCREW = {"hole": 5.5, "counterbore": 9.0, "depth": 5.6, "spacing": 65.0, "height": 5.67}
TAPPED = 4.2
CAP_SCREW = {"head": 8.5, "height": 5.0, "socket": 4.0, "socket_depth": 2.5, "shank": 5.0}

FIXED_BLOCK = 24.95  # its length along X
MOVABLE_BLOCK = 24.95
NUT_BLOCK = 19.68
NUT_GAP = 2.4  # between the movable jaw's block and the nut block behind it
GUIDE_RODS = {"diameter": 6.0, "offset": 43.6, "height": 4.97, "into_block": 6.0, "into_nut": 14.9}
# The lead screw is an M5 cap screw through the nut block into the movable jaw's block.
LEAD_SCREW = {"height": 5.87, "into_block": 7.97}


def prism(points, length, x=0.0):
    """A closed (Y, Z) outline extruded along X from `x`."""
    return cq.Workplane("YZ", origin=(x, 0, 0)).polyline(points).close().extrude(length)


def mirrored(points):
    return [(WIDTH - y, z) for y, z in points]


def cylinder(diameter, start, end, centre, axis):
    """A cylinder from `start` to `end` along `axis` ("X", "Y" or "Z"), through `centre`."""
    plane = {"X": "YZ", "Y": "XZ", "Z": "XY"}[axis]
    direction = {"X": (1, 0, 0), "Y": (0, 1, 0), "Z": (0, 0, 1)}[axis]
    origin = [*centre]
    origin["XYZ".index(axis)] = start
    solid = cq.Solid.makeCylinder(diameter / 2, end - start, cq.Vector(*origin), cq.Vector(*direction))
    return cq.Workplane().add(solid)


def box(x0, x1, y0, y1, z0, z1):
    return cq.Workplane().add(cq.Solid.makeBox(x1 - x0, y1 - y0, z1 - z0, cq.Vector(x0, y0, z0)))


def body():
    shape = box(0, LENGTH, 0, WIDTH, 0, HEIGHT)
    shape = shape.edges("|Z").chamfer(0.5)
    ledge = [(0, LEDGE), (RIDGE_FOOT, LEDGE), (RIDGE_TOP, HEIGHT + 1), (0, HEIGHT + 1)]
    groove = [(-1, SIDE_GROOVE["bottom"]), (SIDE_GROOVE["depth"], SIDE_GROOVE["bottom"]), (SIDE_GROOVE["depth"], SIDE_GROOVE["top"]), (-1, SIDE_GROOVE["top"])]
    c = CHANNEL
    channel = [(c["outer"], c["bottom"]), (c["outer"], c["step"]), (c["slope"], c["step"]), (c["top_inner"], c["top"]), (c["inner"], c["top"]), (c["inner"], c["bottom"])]
    for outline in (ledge, groove, channel):
        for points in (outline, mirrored(outline)):
            shape = shape.cut(prism(points, LENGTH + 2, -1))
    for centre in T_SLOTS:
        for width, bottom, top in ((T_NECK[0], T_NECK[1], HEIGHT + 1), (T_HEAD[0], T_HEAD[1], T_NECK[1]), (T_RELIEF[0], T_RELIEF[1], T_HEAD[1])):
            shape = shape.cut(box(-1, LENGTH + 1, centre - width / 2, centre + width / 2, bottom, top))
    k = KEY_GROOVE
    for left, right in ((T_SLOTS[0], T_SLOTS[1]), (T_SLOTS[1], T_SLOTS[2])):
        shape = shape.cut(box(k["from"], k["to"], left + T_NECK[0] / 2, right - T_NECK[0] / 2, k["bottom"], HEIGHT + 1))
    for x, y in SCREWS:
        shape = shape.cut(cylinder(SCREW_HOLE, -1, HEIGHT + 1, (x, y, 0), "Z"))
        diameter, depth = SCREW_COUNTERBORE
        shape = shape.cut(cylinder(diameter, HEIGHT - depth, HEIGHT + 1, (x, y, 0), "Z"))
    for x, y in PINS:
        shape = shape.cut(cylinder(PIN_HOLE[0], -1, PIN_HOLE[1], (x, y, 0), "Z"))
    return shape


def cap_screw(position, axis, sign, length):
    """
    An M5 socket head cap screw, its head's top at `position`, going in against `sign` along
    `axis` (the way a counterbore facing `sign` takes it), its shank `length` long.
    """
    s = CAP_SCREW
    head = cq.Workplane("XY").workplane(offset=-s["height"]).circle(s["head"] / 2).extrude(s["height"])
    head = head.edges(">Z").chamfer(0.4)
    socket = cq.Workplane("XY").workplane(offset=-s["socket_depth"]).polygon(6, s["socket"] / 0.8660254).extrude(s["socket_depth"] + 1)
    shank = cq.Workplane("XY").workplane(offset=-s["height"] - length).circle(s["shank"] / 2).extrude(length + 0.01)
    screw = head.cut(socket).union(shank)
    # Built going in along −Z; turned so it goes in along −sign × axis.
    if axis == "X":
        screw = screw.rotate((0, 0, 0), (0, 1, 0), 90 if sign > 0 else -90)
    elif axis == "Z" and sign < 0:
        screw = screw.rotate((0, 0, 0), (1, 0, 0), 180)
    return screw.translate(position)


def jaw_block(x0, length, holes_at):
    """A jaw block from `x0`, `length` along X, centred on Y 0, its feet 3 below the ridge's top at Z 0."""
    top = BLOCK_HEIGHT - 3
    outline = [
        (-JAW_WIDTH / 2, -3), (-JAW_WIDTH / 2 + (RIDGE_FOOT - JAW_FRONT), -3), (-JAW_WIDTH / 2 + (RIDGE_TOP - JAW_FRONT), 0),
        (JAW_WIDTH / 2 - (RIDGE_TOP - JAW_FRONT), 0), (JAW_WIDTH / 2 - (RIDGE_FOOT - JAW_FRONT), -3), (JAW_WIDTH / 2, -3),
        (JAW_WIDTH / 2, top), (-JAW_WIDTH / 2, top),
    ]
    shape = prism(outline, length, x0)
    shape = shape.faces(">Z").edges("|X or |Y").chamfer(0.4)
    s = BLOCK_SCREW
    screws = []
    for y in (-s["spacing"] / 2, s["spacing"] / 2):
        shape = shape.cut(cylinder(s["hole"], -1, top + 1, (holes_at, y, 0), "Z"))
        shape = shape.cut(cylinder(s["counterbore"], top - s["depth"], top + 1, (holes_at, y, 0), "Z"))
        screws.append(cap_screw((holes_at, y, top - 0.65), "Z", 1, top - 0.65 - CAP_SCREW["height"] + 3))
    return shape, screws


def jaw_plate(face, sign, stepped):
    """A jaw plate whose clamping face is at X `face`, looking `sign` along X, standing on Z 0."""
    p = PLATE
    back = face - sign * p["thickness"]
    lo, hi = min(face, back), max(face, back)
    shape = box(lo, hi, -JAW_WIDTH / 2, JAW_WIDTH / 2, 0, p["height"])
    step_face = face - sign * p["step"]
    if stepped:
        shape = shape.cut(box(min(face, step_face) - (1 if sign < 0 else 0), max(face, step_face) + (1 if sign > 0 else 0), -JAW_WIDTH / 2 - 1, JAW_WIDTH / 2 + 1, p["height"] - p["step_height"], p["height"] + 1))
    shape = shape.edges("|Y").edges(">Z").chamfer(0.3)
    s = PLATE_SCREW
    screws = []
    for y in (-s["spacing"] / 2, s["spacing"] / 2):
        centre = (face, y, s["height"])
        bottom = face - sign * s["depth"]
        shape = shape.cut(cylinder(s["counterbore"], min(face, bottom) - (1 if sign < 0 else 0), max(face, bottom) + (1 if sign > 0 else 0), centre, "X"))
        shape = shape.cut(cylinder(s["hole"], min(back, bottom) - 1, max(back, bottom) + 1, centre, "X"))
        screws.append(cap_screw((face - sign * 0.6, y, s["height"]), "X", sign, 12))
    return shape, screws


def tapped(shape, centre, axis, start, end):
    return shape.cut(cylinder(TAPPED, start, end, centre, axis))


def fixed_jaw(stepped):
    """The fixed jaw in the vise's frame: its block from X 0, its plate's face at X 36.95."""
    block, block_screws = jaw_block(0, FIXED_BLOCK, FIXED_BLOCK / 2)
    plate_face = FIXED_BLOCK + PLATE["thickness"]
    plate, plate_screws = jaw_plate(plate_face, 1, stepped)
    s = PLATE_SCREW
    for y in (-s["spacing"] / 2, s["spacing"] / 2):
        block = tapped(block, (0, y, s["height"]), "X", FIXED_BLOCK - 8, FIXED_BLOCK + 1)
        # A tapped hole in its top beside each counterbore, 8 deep.
        block = tapped(block, (FIXED_BLOCK / 2, y, 0), "Z", BLOCK_HEIGHT - 3 - 8, BLOCK_HEIGHT - 2)
    # A tapped hole in each end, for a stop.
    top = BLOCK_HEIGHT - 3
    for start, end in ((-JAW_WIDTH / 2 - 1, -JAW_WIDTH / 2 + 14), (JAW_WIDTH / 2 - 14, JAW_WIDTH / 2 + 1)):
        block = tapped(block, (FIXED_BLOCK / 2, 0, top - 5.92), "Y", start, end)
    parts = [block, plate, *block_screws, *plate_screws]
    jaw = parts[0]
    for part in parts[1:]:
        jaw = jaw.union(part)
    # Into the vise's frame: Z 0 on the ridge's top, Y 0 in the middle.
    return jaw.translate((0, MIDDLE, HEIGHT))


def movable_jaw(stepped):
    """The movable jaw in its own frame: its clamping face at X 0 looking −X, Z 0 on the ridge's top."""
    plate, plate_screws = jaw_plate(0, -1, stepped)
    block_x = PLATE["thickness"]
    block, block_screws = jaw_block(block_x, MOVABLE_BLOCK, block_x + 12.48)
    nut_x = block_x + MOVABLE_BLOCK + NUT_GAP
    nut, nut_screws = jaw_block(nut_x, NUT_BLOCK, nut_x + 9.84)
    s = PLATE_SCREW
    for y in (-s["spacing"] / 2, s["spacing"] / 2):
        block = tapped(block, (0, y, s["height"]), "X", block_x - 1, block_x + 8)
    r = GUIDE_RODS
    block_back = block_x + MOVABLE_BLOCK
    rods = []
    for y in (-r["offset"], r["offset"]):
        centre = (0, y, r["height"])
        block = block.cut(cylinder(r["diameter"], block_back - r["into_block"], block_back + 1, centre, "X"))
        nut = nut.cut(cylinder(r["diameter"], nut_x - 1, nut_x + r["into_nut"], centre, "X"))
        rods.append(cylinder(r["diameter"] - 0.02, block_back - r["into_block"], nut_x + r["into_nut"], centre, "X"))
    l = LEAD_SCREW
    centre = (0, 0, l["height"])
    nut_back = nut_x + NUT_BLOCK
    block = tapped(block, centre, "X", block_back - l["into_block"], block_back + 1)
    nut = nut.cut(cylinder(5.5, nut_x - 1, nut_back + 1, centre, "X"))
    shank = nut_back - (block_back - l["into_block"])
    screw = cap_screw((nut_back + CAP_SCREW["height"], 0, l["height"]), "X", 1, shank)
    parts = [plate, block, nut, *rods, screw, *plate_screws, *block_screws, *nut_screws]
    jaw = parts[0]
    for part in parts[1:]:
        jaw = jaw.union(part)
    return jaw


def main():
    body_shape = body()
    models = []
    for stepped, suffix in ((True, ""), (False, "-flat")):
        models.append((f"makera-z1-low-profile-vise{suffix}", body_shape.union(fixed_jaw(stepped))))
        models.append((f"makera-z1-low-profile-vise-jaw{suffix}", movable_jaw(stepped)))
    for name, shape in models:
        solid = shape.val()
        bb = solid.BoundingBox()
        print(f"{name}: valid {solid.isValid()}, volume {solid.Volume():.0f} mm³, "
              f"X {bb.xmin:.2f}..{bb.xmax:.2f} Y {bb.ymin:.2f}..{bb.ymax:.2f} Z {bb.zmin:.2f}..{bb.zmax:.2f}")
        cq.exporters.export(shape, os.path.join(HERE, f"{name}.step"))


if __name__ == "__main__":
    main()
