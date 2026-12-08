# Build Log

Dated entries: decisions where the specs are silent, conflicts and how they were resolved, changed numbers, checkpoints and experiment outcomes. The plan is in [BUILD-PLAN.md](BUILD-PLAN.md).

## 2026-12-08: Session 1

### Owner instructions
- Build v1.0 to spec over several sessions with a documented plan; big team allowed; UX and aesthetics first; smooth on low-spec, glorious on high-spec.
- Checkpoints: **batched** (keep building; deliver "what to try" lists; log PENDING).
- Git: commit on branch `build/v1`; no push/merge/publish without asking.

### Conflicts and resolutions
- **Guide "stop at each checkpoint / Phase 0 is throwaway / gates before phases" vs owner "build v1.0, batch checkpoints".** The owner ranks first. Resolution: Phase 0 experiments become lab pages built on the real modules, and sessions follow the roadmap's phase order. Checkpoints are handed over in batches and never claimed. If one fails, its documented fallback becomes the next session's first task.

### Decisions (specs silent)
- **`src/core/`** added to the repo layout for cross-thread contracts (units, transport, record layouts, channels). Reason: four threads and five agents need one source of truth that belongs to none of the listed folders.
- **All channels carry Float64 records**, so sample times stay exact past 2^24 samples (Float32 would lose precision after ~6 minutes).
- **Clock frame counter is Int32 (Atomics)**: wraps after ~12 h at 48 kHz. Accepted; sessions that long are rare, and wrap handling can come later.
- **Governor runs in the Sim Worker**, beside the World (per 20 §2 "Audible World owns Governor").
- **Laws and Macros live in Working Memory at $1000–$10FF** (`src/memory/tables.ts`), so Law Leak and healing work on them; Governor tables start at $1100.
- **Header tick divider** byte 128 = 1×, decoded exponentially from ⅛× to ~8× (Clock Slip can push macros toward audio rate).
- **Style slots:** Style A at $0100, Threshold partner B at $0880 (0x780 bytes each).
- **Program slots:** 0–9 chip A roles, 10–19 chip B roles, 20–31 macros.
- **Palettes:** 32 palettes × 32 RGB colours at $6000; palette 0 is the live one.

### Tooling
- Vite 8.4, Svelte 5.60, TypeScript 5.9 (strict), Vitest 5, Playwright 1.65.
- Local HTTPS via mkcert for `localhost`, `127.0.0.1` and the LAN IP, on port 5223. Cloudflare `_headers` set COOP/COEP.
