# One Body

A party game for 1–5 players (plus a bench). One wobbly creature walks an obstacle course on a shared screen. Every phone controls one part of it: left leg, right leg, left arm, right arm, or the core that keeps it upright. You have to coordinate to get it to the finish.

## How it plays

1. Open `/tv` on the TV or laptop everyone can see. It shows a room code and a QR code.
2. Everyone joins on their phone at `/play/CODE`.
3. Press **Start**. Parts are shuffled every round:
   - 1 player: both legs
   - 2 players: one side of the body each (leg + arm)
   - 3 players: a leg each, one person has both arms
   - 4 players: one limb each
   - 5 players: one limb each, plus the core (lean)
   - Anyone else sits on the bench and swaps in next round.
4. Drag on your pad to show where the foot or hand should go. Arms hold **GRAB** to grip the ground, the crate, the lever or the finish flag.

The course: a step, a crate to push, a pit, stairs and a ramp, a lever that opens a gate, a log to step over, then the finish. After a faceplant the creature comes back at the last checkpoint after a couple of seconds. The lobby's **Body** setting (Steady / Wobbly / Jelly) changes how much it helps itself stay upright.

## How it works

- **The shared screen runs the physics** (planck.js, a Box2D port) in the browser: `client/src/app/sim`. Each limb is a pair of motorised joints. A phone pad position goes through two-link inverse kinematics (`client/src/app/game/ik.ts`) to target joint angles, and the motors chase them. The same IK draws the limb preview on the phone.
- **The server only keeps rooms and relays inputs** (ASP.NET Core SignalR, `server/OneBody.Server`). Phone pad moves go straight to the host connection as fire-and-forget messages, about 25 a second per pad. The host sends haptic buzzes back to phones (foot landing, grip, faceplant).
- Tuning lives in `TUNING` and `BALANCE` in `client/src/app/sim/sim.ts`. On the shared screen, `window.oneBody` (the sim) and `window.oneBodyTuning` let you poke at it from the console.

## Running locally

```powershell
cd server/OneBody.Server; dotnet run --launch-profile http   # port 5096
```

```powershell
cd client; npx npm@11 install; npx ng serve --host 0.0.0.0 --port 4950
```

Open http://localhost:4950/tv. On localhost the QR code points at this computer's LAN address, so phones on the same Wi-Fi can join. Windows Firewall may ask to allow Node the first time.

To try it alone, open the `/play/CODE` link in a second browser window and drag the pads with the mouse. Two tabs of the same browser need the code typed on `/play`, or the second tab takes over the first player.

Tests: `cd server; dotnet test`.

## Deploying

`Dockerfile` builds one container that serves the app and the hub; `render.yaml` is a Render Blueprint (free plan).
