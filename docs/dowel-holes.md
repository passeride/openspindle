# Dowel holes

A **Dowel holes** operation cuts holes for locating pins through the stock and into the spoilboard under it, so a board can go back on the machine exactly where it was: after solder mask, to clear the mask over its pads, or flipped over for its back. Pins in the holes, through the board and into the spoilboard, put it back in place. **Add operation › Dowel holes** adds one to the selected plate; select it to edit its holes and cutting values in the operation inspector. Its NC is generated from its settings whenever the plate is compiled. Adding, editing and generating never send anything to the machine.

The operation is available for a machine whose kit has locating pins. The Makera Z1's pins are 3.95 mm, and a 4.05 mm hole slides onto them snugly (4.0 mm is too tight, 4.1 mm too loose): new operations cut 4.05 mm holes (`src/domain/fixtures/makera-z1/dowel-holes.ts`).

## Where the holes go

Each hole is an X and Y from the plate's work origin. **Add hole** adds one in the middle of the stock, to move where it should be. There are two ways to place them:

- **Inside the board.** Pins inside a PCB travel with it once its outline is cut, so they put the board back on its own, wherever the blank was. **Suggest in board** finds two holes as far apart as the board allows, from the plate's generated PCB operations: each at least 6 mm from the copper, holes and mask openings they cut (from the hole's edge), 3 mm inside the outline's toolpath, and on the stock. It replaces the operation's holes. It needs the board's generated Outline operation, and says so when no place clears everything. Pick an empty copper area for them in the board's design.
- **Your saved pin positions.** Device › **Dowel pin positions** keeps, for each device, where you keep pins on its bed, such as holes drilled in your spoilboard: in machine X and Y with the machine homed. A profile starts with none. **Add** adds one to type in; **Current position** adds where the connected machine reports it is, so you can jog over a hole and save it (it only reads the position; nothing moves). Name, X and Y are edited in place, and the bin removes one. In the Dowel holes editor a button adds each of the plate device's saved positions where the stock covers it, and says where it is when it does not. Machine X and Y are taken to the bed by the plate's anchors (the kit's factory anchors without them).

**Check the stock's size and where it lies before cutting.** A hole is placed on the stock as the plate has it: a stock entered larger than the real blank puts holes off the board. The holes show in the 3D view with the rest of the plate's toolpath; a hole off the stock as entered does not compile, and **Show** on its problem marks the hole in the 3D view.

### Flipping

To flip a board for its back, its holes must take the pins either side up. With **Symmetric for flipping** on, every hole must be on the **Flip axis X**, or have a partner mirrored across it (X' = 2 × axis − X, Y unchanged), as the PCB operations mirror the back. A new operation, and turning it on, take the axis from the plate's PCB operations that mirror (their **Back-side flip axis X**). **Suggest in board** then suggests a symmetric pair: two holes on the axis, or a pair across it.

## How they are cut

Each hole is plunged at its centre in pecks of **Peck depth** at the **Plunge feed**, lifting 1 mm above the stock after each to clear chips and coming back down to the last depth at the **Feed**. A hole wider than the cutter is then opened out to its diameter going round it in 36 straight moves a turn, **Depth per turn** lower each turn at the **Feed**, and once more round at the bottom. The program is only absolute straight moves. The Z1's starting values are its proven ones: 0.5 mm pecks at 100 mm/min, then 0.5 mm a turn at 300 mm/min.

- The cutter is the library tool on the operation's tool number, which a new operation takes a number of its own for (assign the tool in the plate's tools). It must be at least the kit's minimum (3 mm on the Z1; a 0.6 mm cutter snaps this deep with chips packed in the hole) and no wider than the hole; a drill only makes a hole of its own size. A 3.175 mm O-flute end mill works well.
- The holes go through the stock, from its top to its bottom as the plate places them, and **Into spoilboard** below it. The spoilboard is the wasteboards and the machine's MDF bed stacked under the stock where each hole is; a hole must leave the kit's floor under it (0.3 mm on the Z1), so a 6 mm MDF bed takes at most 5.7 mm. A hole where the stock lies on something else, or that would go deeper, does not compile.
- **Clearance** is the height above the stock top the tool travels at between holes.
- The spindle speed must be within the machine's range.

The [design rules](design-rules.md) accept a dowel hole operation's cuts down to its depth into the spoilboard: **Max depth under the stock** and **Max cut depth** do not report them.
