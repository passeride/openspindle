# Spinnvill

![Spinnvill logo](docs/spinnvill-logo.jpg)

Spinnvill is an independent fork of [OpenSpindle](https://github.com/openspindle/openspindle). Original copyright and the MIT license are preserved in [LICENSE](LICENSE). Existing projects and tool libraries remain readable; their format identifiers and the identifiers used by older integrations are kept for compatibility.

Spinnvill is a desktop app for preparing, checking and running jobs on a Makera Z1 CNC machine. Nothing moves the machine until you run a job or use a control, and every command is checked against what the machine reports.

![The Job tab running a PCB job on a Z1: the run's stages, the 3D view with the machine's camera feed, the G-code as the machine receives it and the console](docs/images/job.webp)

> [!WARNING]
> Spinnvill is early ALPHA software for a machine that can hurt you and itself. Some features have not run on a real Z1 yet: see [Status and safety](#status-and-safety). Review every program before you run it, and keep the machine's emergency stop within reach.

## What's different from OpenSpindle?

Spinnvill keeps OpenSpindle's Makera Z1 controller, plate-based workspace, NC import, Fusion 360 integration, PCB workflows and firmware-aware preview, and extends them into a more complete workshop environment. The following comparison describes the features on Spinnvill's `main` branch, not necessarily every downloadable release. It is relative to [upstream OpenSpindle](https://github.com/openspindle/openspindle); see the [live source comparison](https://github.com/passeride/openspindle/compare/openspindle:main...passeride:main) for the exact code differences.

| Area                 | What's added or extended in Spinnvill                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Built-in CAM         | Dedicated Facing wizard, cutting-data calculator, reusable machining processes and parametric engraving                 |
| FreeCAD              | Job/operation handoff with stock, finished model, material and shared cutter library                                    |
| Patterns & textures  | Mathematical XYZ formulas, ten presets, multiple layers, masks, cutout, JSON recipes and G-code                         |
| Simulation & 3D      | Stock-removal playback, V-bit geometry, selectable height-field/volumetric engines, reference models and layer controls |
| Machine connectivity | Experimental USB serial alongside TCP/Wi-Fi, more resilient session handling                                            |
| Machine protection   | Tool-setter visualization, clearance and spindle-start checks, bounded probing safeguards                               |
| Operator controls    | SpaceMouse, gamepad Step jogging, live feed/spindle overrides and spindle fan control                                   |
| Probing & metrology  | Optional guided setup, inspection, repeatability, probe-tip and Anchor 1 calibration                                    |
| Job history          | Persistent archives of actual runs, original/prepared NC, frozen setup and optional camera images                       |
| Always-on host       | Authenticated browser monitor, remote FreeCAD inbox, shared library and dual-camera timelapses                          |
| Desktop & workflow   | Linux AppImage builds, fork CI packages, Save/Save As, persistent navigation preferences and Spinnvill branding         |

### Built-in CAM and guided setup

- **Facing:** a dedicated tab and editable operation with a Tool → Area → Cut → Entry → Review wizard. Select cutters from the existing tool library, preview the machining area, final surface and protected regions, and create the toolpath without leaving the application.
- Horizontal, vertical and cross-hatch rasters, optional border-first passes with verified cleared-pocket entry, multiple depth passes, outside-stock entry and routing around modeled clamps and the fixed tool setter. Unreachable paths are rejected rather than silently skipped.
- Feeds and speeds assistance using cutting speed, chip load, cutter geometry and flute count, with spindle-limit handling. Save tool/material presets, apply matching stock-material recipes and choose whether a preset supplies stepdown and stepover. Review all suggested values before cutting.
- Guided stock, workholding, work-zero and tool setup beside the 3D view; reusable processes retain setup, operations and tool snapshots, with device/anchor-frame validation.

See [Guided workshop](docs/guided-workshop.md).

### Parametric patterns, engraving and textures

- Dedicated **Patterns** workspace and editable Pattern / Texture operations in Prepare. Define curves with mathematical XYZ expressions, named slider parameters, and path sampling in a restricted formula environment.
- Ten starting recipes: Guilloché rosette, concentric rings, sunburst, turbine, Archimedean spirals, Flinqué waves, basketweave, Clous de Paris, perlage and Grain d'orge.
- Combine coloured pattern layers with independent cutting parameters, shared tool bindings, adjustable line width and visibility. Protect material using circular masks or dial numerals in a local font; add an optional circular profile cutout.
- Preview the toolpaths and sampled 3D removal with V-bits or the specified profile cutter. Copy/download G-code or apply the generated program to a saved operation.
- Import/export editable JSON recipes, including formulae, masks, layers and cutting settings, for exchange with other projects and compatible applications such as Noteriv.
- Standalone Rust engine with native CLI and WebAssembly builds, plus a browser editor and labelled local JavaScript fallback.

See [Patterns / Textures](docs/patterns.md) and [the standalone engine](patterns/README.md).

### Laser module

- Runs the Makera Z1 Laser Module (5 W, 450 nm) in the Z1's laser mode (`M321`/`M322`): the firmware takes the module as T8888 and measures it, power is `S` on burning moves, and travel is `G0`, which never fires the laser.
- PCB laser operations: burn the cured UV solder mask off the pads (Front/Back mask (laser), with a pad inset) and mark the silkscreen into it (Front/Back silkscreen (laser)), rastered across the layer (firing only inside shapes) or traced and filled shape by shape, at your power, speed, passes and spacing.
- A laser test grid of squares, or rows of round pads, at a range of powers and speeds, to find your settings.
- A laser material library beside the tools: settings by material and purpose for each laser, with where they came from and whether they are verified, seeded with Makera's published laser table and Z1 test grid results; laser layers take their settings from a material, and a test grid's best cell saves as one.
- Wear goggles rated for 450 nm and keep the enclosure closed. Not yet run on a real Z1.

See [Laser](docs/laser.md).

### FreeCAD integration and shared tooling

- The companion [FreeCAD Makera Bridge](https://github.com/passeride/FreeCadMakeraBridge) can hand off a full CAM job or an individual operation to Spinnvill. The `.ospjob` package includes NC, checksum, stock bounds, a finished-part mesh in work coordinates, and available material metadata.
- Import FreeCAD tool comments and cutter definitions, retain stable tool identities independently of machine T numbers, and exchange versioned `.osptools` libraries with geometry and cutting presets. Review conflicts before replacing existing definitions; local machine offsets and tool models are not silently replaced by preset-only updates.
- View the desired finished model alongside stock and toolpaths; manually import STEP/GLB reference models, adjust their display alignment and compare nominal remaining material to the intended shape. Display changes do not change the actual work coordinates or NC.
- Preserve material appearance and available FreeCAD properties, with a shared material editor, PBR colour, roughness, metalness and procedural textures. Physical properties are informational, not automatic cutting recommendations.
- Send jobs locally to the desktop app or to the authenticated host inbox over the network. Receipt never starts machining.

See [Guided workshop](docs/guided-workshop.md#shared-freecad-tool-library), [Models](docs/models.md) and [host handoff](docs/always-on-host.md#freecad-handoff).

### 3D visualization and material removal

- Worker-based stock-removal playback that follows the Job timeline in both directions; generated probing moves stay on the timeline without cutting the virtual stock.
- Dimension-aware flat cutter and V-bit simulation, including tapered profiles and flat tips. Missing tool geometry is flagged instead of inventing a cutter shape.
- Configurable sampling resolution (128–1024), adaptive simplification of flat stock, sharper cut edges, separate surface normals, normal maps and material textures.
- Choose **Height field** (default) or **Volume (experimental)** in Settings; volumetric rendering uses finite cutter lengths and reusable blocks, with accelerated engraving and playback. Both engines remain sampled previews with limitations.
- Compact display-layer controls for completed/upcoming paths, cutting/rapid/probe moves, tool, stock, fixtures, bed, tool setter, origins and path-ahead highlighting. Set operation colours and visibility independently of machining; hidden display layers do not disable operations.
- Shared navigation across workspace views, retained camera orientation between tabs, crisp XYZ labels and improved handling of coplanar surfaces, camera flicker and live removal updates.

### Connectivity, device control and machine protection

- Experimental FTDI **USB serial** in the desktop and host, with explicit device/profile selection, identity handshake, fresh telemetry and full program readback verification; TCP/Wi-Fi remains available.
- More resilient TCP session handling and upload/readback timing; delayed status and uncertain command results are handled conservatively. No automatic USB/TCP failover or job resume.
- Visualize the fixed tool setter on the bed, report its triggered state and check configured clearance against machine-coordinate motion, work offsets, G90/G91 and tool changes. Diagnostics identify offending G-code lines and offsets.
- Guard tool measurement and spindle start against unsafe setter state. Compiled Makera Pattern jobs retract and move clear of the tool setter with the spindle stopped before spindle start. These checks reduce specific risks; they are not a general collision detector.
- **SpaceMouse / SpaceNavigator** navigation with per-axis sensitivity and direction, dominant-axis mode and live input meters. Xbox-style gamepad finite Step controls on physical Z1 and Direct steering in the simulator only.
- Feed/spindle override sliders during active jobs, spindle fan power control, more stable estimated finish time, improved camera fullscreen/transfer behaviour and firmware anchor-reply handling.

See [USB serial](docs/usb-serial.md), [Device controls](docs/device-controls.md), [Design rules](docs/design-rules.md), [Gamepad controls](docs/gamepad-prototype.md) and [SpaceMouse navigation](#spacemouse-navigation).

### Guided probing and metrology

- Keep the simple Z-surface workflow by default, or opt into extended probing guides from Settings.
- Inspection reports with raw JSON/CSV exports, repeatability experiments and reviewed measurement-to-setup proposals.
- Probe-tip diameter and Anchor 1 calibration, bounded probe positioning and part-Z setup, with docked guides, individually checked contacts and temporary runs where appropriate.
- Verify probe input, release and fresh stopped coordinates, require explicit setup confirmation, and halt/lock out further motion on uncertain bounded-contact outcomes.

The guided workshop, metrology and gamepad foundation incorporates work by Joe Ralph from [his OpenSpindle fork](https://github.com/jralph/openspindle). See [integration credits and scope](docs/jralph-integration.md), [Metrology](docs/metrology.md), [Probe calibration](docs/probe-calibration.md) and [Probing](docs/probing.md).

### Job history

- The machine owner records actual runs independently of the Job tab, including completed, stopped, failed, lost and unverified outcomes.
- Archive original and prepared NC, checksums, machine snapshots, progress timeline and observed durations; normal plate jobs also freeze operations, tools, setup, reference model, material and configuration.
- Save images from an already enabled camera stream. Inspect previous jobs, download NC or export a complete desktop ZIP; open a separate copy of a previous plate without starting the machine or overwriting the current tool library.

See [Job history](docs/guided-workshop.md#job-history).

### Always-on CNC host and cameras

- Optional standalone Node host for a dedicated workshop computer or Raspberry Pi-class Linux system. One persistent machine owner maintains the connection and job state independently of browser sessions.
- Authenticated browser monitor with a persistent FreeCAD job inbox, progress, nominal stock removal, finished-part reference, history and camera views. Shared tool-library revisions protect against concurrent overwrites.
- **Browser monitoring only for now:** deliberate Run, pause/resume and Stop actions are available through the existing interactive local terminal workflow, not browser controls. Uploading a job does not run it.
- Independent Makera camera and Linux V4L2 workshop webcam, with separate opt-in per-job timelapses, configurable capture interval and MP4 export using ffmpeg.
- Local data storage, access-token authentication, loopback binding by default and a sample systemd service. No automatic job restart or resume.

See [Always-on host](docs/always-on-host.md) and [Two cameras and job timelapses](docs/host-cameras.md).

### Desktop packaging and project workflow

- Windows and Linux package builds for the fork, including Linux x64 AppImage; macOS packaging retained. Build artifacts and tagged releases may differ from the latest main branch.
- Save/Save As, a centred project filename and unsaved-change indicator; existing STEP-NC projects and legacy exchange identifiers remain compatible.
- Independent Spinnvill logo, application identity and renamed integrations, while preserving OpenSpindle attribution and MIT licensing.

**Maturity:** Spinnvill remains alpha software. USB on physical Z1 hardware, physical gamepad and guided machining workflows, FreeCAD round trips in installed environments, and host/camera performance on actual hardware require operator verification. The material-removal views are nominal simulations, not safety certifications. See [Status and safety](#status-and-safety) and the [manual test checklist](TESTING-NOW.md).

## Core features inherited and extended from OpenSpindle

- Plates on a 3D model of the Z1's bed, each with its stock, fixtures, work origin and tool table, drawn as Smooth Shades or as Shaded Edges with fine edge lines
- Fixtures: the MDF bed, L-brackets, top clamps, dowel pins and 4th axis, or your own STEP and GLB models, each drawn as what it is made of
- Placement relative to the machine's stored anchors, with move, snap and lock in the 3D view
- Import of `.nc`, `.cnc`, `.gcode`, `.tap` and `.ngc` programs from your CAM, Finder or Explorer, split into operations by tool or toolpath
- Discover NC programs in Fusion 360, import them directly through the installable Python add-in, and update imported operations from them
- Simple probing by default, with **Z surface** in the Probing menu; enable **Settings › General › Guided probing** for optional Z-probe, calibration and inspection guides
- Probing chosen by what it does, each strategy pictured as it probes, with a probe from your tool library that can do it: Z surface sets work Z on the stock top, Height map compensates later cuts for an uneven surface, and Outline trace traces where the plate cuts, or the edges you choose, with the probe's laser
- The work origin found with the Makera 3D Probe: Outside corner, Inside corner, Pocket center or Boss center, on the stock or on a bracket or anything else on the bed, from a start picked in the 3D view that snaps to the corners, holes and centres there
- Design rules that catch what the Z1 would not run as written, with fixes, checked before Run and marked where they are in the 3D view
- Playback of the program as the firmware runs it, timed as the Z1's planner would move it by the machine's own limits, with how long it takes and the depth and width of cut
- The G-code exactly as the machine receives it, and a glossary of the Z1's codes (**Help › G-code Glossary**)
- A run checklist, upload read-back and large programs sent in parts
- Running only some of a plate's operations, such as **Run only this** or **Run from here**, without changing the plate
- Resuming a job that stopped, failed or lost its connection partway, from the last line the machine reported or a pass or operation earlier, with the bit changed and measured and the height map probed again ([resume](docs/device-jobs.md#resume))
- Guided probing, inspection reports with JSON/CSV export, repeatability measurements, reviewed measurement-to-setup proposals and bounded physical probe positioning/calibration
- Guided stock/workholding/origin/tool setup, editable facing with a feeds and speeds assistant, reusable local processes and sampled stock-removal playback
- The job followed live in the 3D view, with the moves ahead, where the probe touches next and the time left
- Xbox-style gamepad Step jogging and spindle controls, with continuous Direct steering on the simulator ([controls](docs/gamepad-prototype.md))
- Machine controls, going to entered coordinates or a point of a plate, a console to send the machine one line at a time, the machine's camera, its height map and its stored anchors
- Machine alarms by name, with what clears them; a pressed E-stop and failed homing diagnosed, with a read of the home switches
- A simulated Z1 to try jobs on without a machine, moving as the Z1's planner moves it, its camera picture drawn as the Z1's camera sees the bed (**Settings › General › Z1 Simulator device**)
- A firmware configuration editor with verified saves, a saved vacuum-power default, and work-light brightness for each appearance with an inactivity timer; the machine's own light timer, which darkens a dimmed light as a job starts, turned off from the Device page
- A tool library with Fusion 360 import and Makera, Genmitsu, SpeTool, Dreanique and FoxAlien catalogs
- STEP-NC project files with Save/Save As, a centered filename and unsaved-change marker, and NC export with the plate's setup
- Built-in PCB preparation from KiCad Gerber and Excellon files, using your local pcb2gcode installation; solder mask is cleared off the pads by milling (a flat end mill, V-bit or spring-loaded engraver, inside a pad inset) or by the laser
- A **PCB** tab that walks through making a board step by step (the blank and files, pins, height map, copper, mask by hand, clearing the mask, silkscreen, holes, outline): each step's settings beside the 3D view, Run this step, progress saved with the project and marked by completed jobs, and Flip board for the board's other side
- Parametric watch dial **Patterns / Textures**: edit mathematical XYZ formulas, explore guilloché presets with sliders, preview and export G-code, or add a reusable Pattern operation from Prepare
- Error reports and logs under your control; no account or cloud service
- An app for Windows, and a signed and notarized app for Apple silicon and Intel Macs, that update themselves

![The Prepare tab with three plates for a double-sided PCB, each on the Z1's MDF bed with L-brackets, and the selected plate's stock placed relative to Anchor 1](docs/images/prepare.webp)

## Install

**macOS:** download `Spinnvill-<version>-universal.dmg` from the [latest release](../../releases/latest) and drag Spinnvill to **Applications**. Allow local network access when macOS asks, or Spinnvill cannot reach the machine; you can turn it on later in **System Settings › Privacy & Security › Local Network**.

**Windows:** download `Spinnvill-Setup-<version>.exe` from the [latest release](../../releases/latest) and run it: it installs Spinnvill for your user, without administrator rights, and starts it. The installer is for x64 PCs and runs on Windows on Arm too. It is not signed yet, so Windows warns before running it: choose **More info**, then **Run anyway**. Allow Spinnvill through the firewall when Windows asks, or it does not find machines on the network; entering a machine's IP address works either way.

**Linux (x64):** download the AppImage from the repository's release or a
[Windows and Linux packages build](docs/releasing.md#packages-on-a-fork).
Mark it executable and open it. For FreeCAD handoff, select that executable
AppImage as the Spinnvill program.

## Quick start

1. **Connect:** click the device card in **Prepare** and choose your Z1, enter its IP address, or use **Scan USB** for the experimental [USB serial transport](docs/usb-serial.md).
2. **Import:** drop your CAM's NC files on the window, open them with Spinnvill from Finder or Explorer, or choose **File › Import…** or **File › Import from Fusion 360**. When a program splits into operations, or holds what the Z1 would not run as written, Spinnvill asks first: which plate it goes to, how to split it and how to fix it.
3. **Set up:** place the stock, set the work origin and assign the tools that were not matched from your library.
4. **Check:** play the program back on the **Job** tab.
5. **Run:** once the run checklist passes. **Machine › Stop** (⌘. on macOS, Ctrl+. on Windows) stops at any time.

### SpaceMouse navigation

Spinnvill detects compatible 3Dconnexion SpaceMouse and SpaceNavigator controllers in **Prepare** and **Job**. In **Settings › SpaceMouse**, choose which direction zooms, turn pan/zoom or rotation on or off, and set sensitivity and direction per axis. The other zoom direction pans vertically. **Dominant axis** uses only the strongest enabled input at a time. The six live meters show the input before navigation settings are applied. The 3D view keeps Z pointing up, so roll is shown on the meter only. **Center input** takes the cap's resting position as neutral for the current connection. Navigation preferences are saved automatically.

The mouse wheel zooms the work view. Wheel events that arrive during or shortly after a forward or backward SpaceMouse push or tilt are ignored in the work view to reduce driver-emulated scrolling. This also affects wheel input from a regular mouse if both devices are used at the same time.

The controller must be available to the app as a multi-axis HID device over USB or a receiver. On Linux, the logged-in user needs access to its `hidraw` device. The app reads the motion reports directly, without loading a 3DxWare profile.

## Status and safety

Machine behaviour follows the source of [Makera's Z1 firmware](https://github.com/MakeraInc/MakeraZ1Firmware/tree/b3a2e26a9eaa2b01358f74ccdef549b993a08175) and is tested against a simulator; on a Z1 Pro, uploads and their read-back are verified. Not yet verified on a real Z1:

- starting a job, and its completion report
- pauses (`M600`) and **Resume**
- tool changes, including the bare `M6` and `M3` lines pcb2gcode writes
- Stop ending in Alarm
- programs sent in parts
- the `progress` reply that finds a job's file again after a lost connection, going on with the next part of a program sent in parts after one, and connecting again on its own after a Wi-Fi drop
- the laser module and laser mode ([laser](docs/laser.md#not-yet-verified-on-a-real-z1))

Importing, previewing and saving projects never send anything to the machine. Machining Run lives on the Job tab; the Anchor 1 calibration guide offers explicit temporary tool-setter and bounded-contact runs with progress, tool-change prompts and Stop, without adding project plates. The Device tab explicitly saves firmware configuration and vacuum defaults; startup settings take effect after a separate restart. Work-light preferences can adjust brightness while idle and turn the light off after the configured inactivity period. Controls the machine's state does not allow are refused, and a command whose outcome is unknown is never retried. Stop does not replace the machine's emergency stop.

If something behaves differently, **Help › Export Protocol Trace…** saves the recent exchange with the machine. Please open an issue with what you saw and the trace.

## Documentation

- [Always-on host](docs/always-on-host.md), [host cameras and timelapses](docs/host-cameras.md) and [USB serial](docs/usb-serial.md)
- [FreeCAD Makera Bridge](https://github.com/passeride/FreeCadMakeraBridge), [shared cutter library](docs/guided-workshop.md#shared-freecad-tool-library) and [job history](docs/guided-workshop.md#job-history)
- [Metrology](docs/metrology.md), [probe calibration](docs/probe-calibration.md) and [manual hardware test checklist](TESTING-NOW.md)
- [Guided workshop](docs/guided-workshop.md): setup, facing, cutting presets, measurement proposals, reusable processes, material removal and simulator trials
- [Probing](docs/probing.md): [Z surface](docs/touch-off.md), [height map](docs/height-map.md), [outline trace](docs/outline-trace.md), and [corners and centres](docs/3d-probing.md) with the 3D probe
- [PCB operations](docs/pcb.md) from KiCad Gerber and Excellon files, the [PCB tab](docs/pcb.md#pcb-tab), their [process order](docs/pcb.md#process-order), and setting up pcb2gcode, with [dowel holes](docs/dowel-holes.md) to put a board back or flip it on locating pins
- [Laser](docs/laser.md): the Z1 laser module, PCB mask and silkscreen, the test grid and the laser material library
- [Patterns / Textures](docs/patterns.md): a standalone Rust/WASM formula generator, ten engraving presets, and editing a Spinnvill operation
- [Fusion 360](docs/fusion360.md): install the add-in, connect, and import and update NC programs
- [Stored anchors](docs/stored-anchors.md), [models](docs/models.md) and [design rules](docs/design-rules.md)
- [Device controls](docs/device-controls.md) and [diagnosis](docs/device-controls.md#diagnosis), [running programs](docs/device-jobs.md) and [the height map](docs/device-height-map.md)
- [Project files](docs/step-nc-projects.md) and [exported NC](docs/plate-definition.md)
- For developers: [architecture](docs/architecture.md), [the workspace model](docs/workspace-model.md), [the firmware in the preview and its timing](docs/firmware-preview.md) and [releasing](docs/releasing.md)

## Contributing

Contributions are welcome, from people and their coding agents: testing on a real Z1 (the open release pull request has a [build to try](docs/releasing.md#trying-the-next-release)), support for more machines, tool catalogs, testing on Windows, and fixes. [AGENTS.md](AGENTS.md) holds the project's conventions.

### Development

You need Node.js 22.18 or later and, to build the Mac app, macOS. `npm run package:win` builds the Windows installer on macOS or Windows.

```sh
npm ci
npm run dev      # the app, with the renderer's dev server
npm run sim:z1   # another simulated Z1, with fault injection, on 127.0.0.1:2222
```

The renderer updates while developing. Changes to Electron main, the machine process, preload or the host or machine RPC contracts require a full app restart: save your project, quit normally, and run `npm run dev` again. Reloading the window alone keeps the old host and can cause an `Unknown method` error when the renderer calls a newly added method.

Before you open a pull request, `npm run typecheck`, `npm run lint`, `npm run check` (`npm run format` fixes it) and `npm run build` must pass. Say in the pull request how you checked your change, and for anything sent to the machine whether that was against the simulator, with a protocol trace or on a real machine.

### Pull requests

Branch from `main` and keep each pull request to one change; it is squash-merged once CI passes. Its title becomes the commit on `main`, so it is a [Conventional Commit](https://www.conventionalcommits.org/) in the present tense, such as `fix(job): A pause is found by the line the machine reports`:

- `feat`, `fix`, `perf` and `revert` go into the release notes and decide the next version
- `docs`, `style`, `refactor`, `test`, `build`, `ci` and `chore` stay out of them
- `!` before the colon marks a breaking change

The release pull request updates the version and CHANGELOG.md ([releasing](docs/releasing.md)).

## Acknowledgements

Framing, model identification and the probing sequences are documented in [Makera's Z1 firmware](https://github.com/MakeraInc/MakeraZ1Firmware/tree/b3a2e26a9eaa2b01358f74ccdef549b993a08175), and discovery and the file transfer in [Makera's controller](https://github.com/MakeraInc/CarveraController/tree/3914c912452f83fbd5b5d90c730cb78795198438). The camera stream is the one the Z1's own web page shows, at the frame size its configuration sets, numbered as in [Espressif's camera driver](https://github.com/espressif/esp32-camera/blob/2bba0d1d57219ddacd18d2c5701927e1884a51d1/driver/sensor.c#L26-L54). Spinnvill implements these protocols itself and includes none of that code.

The About panel lists the open-source libraries Spinnvill is built with, such as Electron, React and three.js, with their licenses.
