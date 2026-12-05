# Design rules

Design rules are what a plate's program is checked against, as a PCB editor checks a board against its design rules. **Check design rules** (the shield on the Prepare toolbar) checks the selected plate, and the Job tab checks the plate before Run. **Workspace settings** (beside the shield) sets the rules. The rules belong to the project: they are saved in the project file, kept when the window reloads, and changing them is an unsaved change. A project keeps only what it sets differently from a rule's default, so a rule it does not set takes its default; a setting for a rule this version does not know, saved by a newer one, is kept as it is and not checked.

Each rule is reported as an **Error** or a **Warning**, or not at all (**Ignore**). An error blocks Run (**Design rules met** in the run checklist); a warning does not. Nothing blocks NC export, and checking sends nothing to a machine.

The design rules are the rules a project sets: the move rules and the program rules, which the project keeps by their ids ([rules](workspace-model.md#rules)).

## Move rules

| Rule                          | Id                              | What breaks it                                                                                       | Default              |
| ----------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------- |
| Max cutting feed              | `max-cutting-feed`              | A cutting move faster than the limit                                                                 | 2000 mm/min, warning |
| Max plunge rate               | `max-plunge-rate`               | A cutting move going down faster than the limit: a straight plunge at its feed, a ramp at part of it | 300 mm/min, warning  |
| Max cut depth                 | `max-cut-depth`                 | A cut reaching further below the stock top than the limit, in total (not per pass)                   | 3 mm, warning        |
| Max depth under the stock     | `max-depth-under-stock`         | A cut reaching further below the stock bottom than the limit, into what the stock lies on            | 0.3 mm, warning      |
| Spindle stopped while cutting | `spindle-stopped-while-cutting` | A cutting move while the spindle is stopped (`M5`, or no `M3`/`M4` yet), or turns without a speed    | warning              |
| Rapid move into the stock     | `rapid-into-stock`              | A rapid move (`G0`) into the stock                                                                   | warning        |
| Fixed tool setter clearance   | `tool-setter-clearance`         | A tool entering the configured tool-setter cylinder                                                   | error          |
| Overlapping fixtures and stock | `setup-overlap`               | Two enabled fixtures, or a fixture and the stock, taking up the same space on the bed                | warning        |
| Stock rests on something | `stock-supported` | The stock's underside resting on nothing: not the table, a fixture's top or a rotary module | warning |
| Jaws on the stock | `vise-jaws-touch` | A jaw (a clamping face) the stock stands in front of not touching it, or nothing on its other side | warning |
| Grip in the jaws | `vise-grip` | The jaws holding less of the stock's height than a depth (2.5 mm) and a share of it (33 %) | warning |
| Stock centred in the jaws | `vise-centred` | The stock's middle further than the limit (10 mm) from the jaws' middle, along their width | warning |
| Cuts clear of the jaws | `vise-jaw-clearance` | A cut where the tool reaches the stock's side against a jaw lower than the limit (1 mm) above the jaw's top | warning |
| Moves clear of fixtures | `fixture-collision` | A move taking the tool into a fixture other than the bed or a wasteboard | error |
| Stock turns clear | `rotary-swing` | Stock on a 4th axis that hits the module's base, the bed or another fixture as it turns | error |
| 4th axis for A moves | `rotary-axis` | A program that turns the rotary axis (A) on a plate without a 4th axis along X | error |

Limits are from 1 to 100,000 mm/min for feeds and from 0 to 1,000 mm for depths. Feeds are the feeds the moves run at, `M220` overrides included.

The fixed tool setter clearance is available for Makera Z1 plates. Its Design Rules settings
configure the cylinder's X and Y from Anchor 1, bottom Z, radius and height. The default is an
error; changing it to a warning allows Run to continue, and Ignore disables the check. When the
rule finds a move, the cylinder is shown in the 3D view with the affected program line.

Overlapping fixtures and stock compares the solid boxes of the plate's enabled fixtures, its bed among them, and its stock, whether or not the plate has a program: a vise left on the MDF bed, or stock sunk into a vise's body. Boxes that only touch, such as stock on a bed or a jaw against stock, do not overlap; they must reach more than 0.05 mm into each other along every axis. A dowel pin stands in other fixtures' holes, which their boxes do not show, so it is checked against the stock alone, and stock is not checked against a rotary module, whose chuck grips it. Each pair that overlaps is reported once, and **Show** marks the box they share in the 3D view.

The workholding rules check how the stock is held, whether or not the plate has a program, but for the two about moves. **Stock rests on something** wants the stock's underside on the machine's table or within 0.05 mm of the top of an enabled fixture's solid under it (the bed, a wasteboard, parallels, a vise's ridge or step), or the stock in a rotary module. The others hold where the stock stands in front of fixtures that clamp, which are the low-profile vise's fixed and movable jaws: their clamping faces, a stepped plate's step among them (`Fixture.clamping`). **Jaws on the stock** wants each of those faces touching the stock (the face it meets: the jaw's face for stock on the ridge or parallels, the set-back top for stock on the step) and a face on each of its sides. **Grip in the jaws** measures how much of the stock's height the face it meets covers; it must be at least the rule's depth and its share of the stock's height, the share so tall stock is not held by its bottom only. **Stock centred in the jaws** compares the stock's middle with the jaws' along their width. **Cuts clear of the jaws** takes the cutting moves (feed moves with the spindle on) where the tool, by its radius, comes within the limit of the face of a jaw the stock stands against, across the jaw's width, and wants them the limit above the jaw's top: the stock must stand that much proud, on parallels if need be. **Moves clear of fixtures** takes every move of the program's own, rapids too but not probing moves or the firmware's routines, and wants the tool, a cylinder of its radius from its tip upwards, out of every enabled fixture's solids but beds' and wasteboards', which cuts are meant to reach. On a 4th axis, the chuck and its tailstock hold the stock by its end on the rotation axis rather than by its sides: **Jaws on the stock** wants the stock's end against the chuck's seat it is nearest (the body, or a reversed jaw's step) and the tailstock's centre on its other end, but the stock may stand in the chuck alone; **Grip in the jaws** wants the jaws to hold at least its depth of the stock's end along the axis (the share of its height does not apply); **Stock centred in the jaws** wants the stock's middle within 0.1 mm of the rotation axis, whatever its limit; and **Cuts clear of the jaws** does not apply, the chuck and tailstock being solids **Moves clear of fixtures** checks. **Stock turns clear** takes the circle the stock's furthest edge sweeps about the rotation axis along its length, and wants every solid there out of it but those around the axis, which turn with the stock (the chuck) or hold it on the axis (the tailstock's centre). **4th axis for A moves** wants an enabled fixture holding the stock's end, a chuck, its axis along X, on a plate whose program turns A. Each is reported once (each jaw for the two about jaws), and **Show** marks where.

## Program rules

Program rules find what the plate's machine would not run as written in each operation's own NC, or should not run from a program at all, and suggest a fix that keeps the program's line numbers. Each operation starts with the spindle speed the operations before it leave set. Importing a program asks how to resolve what they find ([importing](step-nc-projects.md#usage)); a rule set to Ignore is not asked about. The Job tab's console holds a typed line to the connected machine's program rules the project reports as errors, as they block Run: a line that breaks one is not sent, and the field says why.

| Rule                                     | Id                     | Machine   | Default | Suggested fix                                                   |
| ---------------------------------------- | ---------------------- | --------- | ------- | --------------------------------------------------------------- |
| Spindle speed not set                    | `spindle-speed`        | any       | warning | Start the spindle at the speed set before it, when there is one |
| Spindle reverse (M4)                     | `spindle-reverse`      | Makera Z1 | error   | Replace with `M3`                                               |
| Relative arc centres (G91.1)             | `relative-arc-centres` | Makera Z1 | error   | Drop `G91.1`                                                    |
| Absolute arc centres (G90.1)             | `absolute-arc-centres` | Makera Z1 | error   | Give each arc its centre as an offset, and drop `G90.1`         |
| Arcs given by a radius (R)               | `radius-arcs`          | Makera Z1 | error   | Replace `R` with `I`, `J` and `K`                               |
| Mode cancels (G40, G49, G80)             | `mode-cancels`         | Makera Z1 | warning | Drop them                                                       |
| Tool length offsets (G43)                | `tool-length-offsets`  | Makera Z1 | warning | Drop `G43` and `H`                                              |
| Cutter compensation (G41, G42)           | `cutter-compensation`  | Makera Z1 | warning | Drop `G41`, `G42` and `D`                                       |
| Erase stored tool data (M498.2)          | `erase-stored-data`    | Makera Z1 | error   | Drop `M498.2`                                                   |
| Firmware commands (rm, config-set, play) | `firmware-commands`    | Makera Z1 | error   | Remove the commands, leaving their lines empty                  |

`M498.2` zeroes the tool number, the tool lengths and the G54 offsets the Z1 saves, so the work zero and the tool reference that probing set are lost. The firmware commands are the Z1's own commands that delete or rename files on its storage (`rm`, `mv`), change or reload the settings it stores or its factory settings (`config-set`, `config-load`, `fset`), start firmware update mode (`dfu`) or play a file outside Run (`play`).

Hovering a rule's name in the settings says why.

## What is measured

The move rules are checked on the plate's program as it runs: every operation combined, in order, with the plate's tool numbers.

- **Where the stock is.** Heights are measured from the plate's work origin against the stock as placed on the plate. Only the part of a move over the stock counts, widened by the radius of the tool making it (the library tool its tool number holds), so a tool whose side reaches the stock's edge counts too. Moves beside the stock, such as travel to a tool change, do not count.
- **On a 4th axis**, the stock turns with the rotary axis (A), so a move is measured where the tool meets the stock: in the stock's frame as it stands at A 0, each end turned back by the angle the axis is at, positive A turning the stock about +X by the right-hand rule, as Makera's post processor has it. The preview splits a move that turns into steps of at most 2°. Without a 4th axis along X on the plate, a program's A moves are measured as if the stock did not turn, and the results say so.
- **Without stock**, the stock is taken to reach down from the program's Z0 over the area the program cuts, and Max depth under the stock is not checked; the results say so.
- **Cutting moves** are feed moves (`G1`, `G2`, `G3`) that reach below the stock top. The probes' moves (T0, and the 3D probe's T9999) do not cut, and a move straight up (a retract) leaves through what the tool has cut, so none of these count.
- **Rapid moves** count when they end below the stock top or travel sideways below it; a rapid straight up out of a cut does not.
- **Lifts to the clearance.** A move in machine coordinates is not in the program's work coordinates. After one that moves Z alone (`G53 G0 Z…`, which the combined program makes between operations and before it ends. A cutting operation may also explicitly retract with `G53 G0 Z-3` in metric absolute mode), and at the start of the program, the tool is taken to be at the machine's clearance: moves that keep Z travel above the stock, and the first move that sets Z comes down from there.
- **Operations that do not compile** (for example a PCB operation that has not generated its NC) are not in the program. The results say their moves are not checked; the program rules still read their NC.

The check does not model material already removed: a move into a pocket that an earlier move cleared counts as a move into the stock.

## Results

The results stay over the 3D view until closed. They name the plate and count the errors and warnings, then list each problem under its rule: **Problem:** what breaks it and where (the worst value against the limit and how many lines break it, or the lines a program rule found, numbered as in the operation's own NC), and **Suggested:** how to fix it. **Apply** makes a program rule's fix in an NC file's program, which can be undone; PCB operations show the suggestion only. **Show** selects the operation, highlights those lines in the 3D view and marks where the worst move ends (for a program rule, where the tool is at its first line), panning to it when it is out of view; selecting program sections in the plate list highlights them instead.

When the plate or the rules change after a check, the results are marked **Out of date** and Apply and Show are unavailable: **Check again** (the arrow) checks the plate again. Removing the plate closes its results.

Before Run, **Design rules met** lists the first problems the same way, and **Show in Prepare** opens the results.
