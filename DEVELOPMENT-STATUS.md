# GWEN development status

**Checkpoint:** 2 December 2026  
**Scope:** Existing web-first GWEN project; browser build remains primary.

## Implemented in the current project

- The existing React/Vite page and loopback Node service remain the web application; Electron is not required to run this build.
- Password recovery login uses a salted scrypt verifier, a four-hour session cookie, failed-login throttling, STOP, and EXAM MODE session invalidation.
- The agent backend is wired for real Gemini-compatible chat, multi-turn context, sequential tool calls, result handling, and an independent registered-tool permission layer. Gemini 3.8 Flash is the default. A real API key and explicit provider-data consent are required before the service sends a prompt.
- Model-proposed tool calls are now checked against the registered JSON parameter schemas before dispatch. GWEN preflights the entire returned batch before running any tool, and rejects unknown tools, extra/missing fields, invalid types or bounds, repeated/missing IDs, oversized arguments and batches over five calls. Both web and preserved desktop agent hosts use this shared validator; the permission engine still makes the execution decision.
- AI Settings now include an on-demand provider check. It calls the configured model metadata endpoint with the server-held key, sends no prompt or file content, and reports success only when the returned model identifier matches. It is rate-limited and blocked by STOP and EXAM MODE. The screen warns that a custom endpoint will receive the server-held key when the owner clicks the check.
- Server-side adapters are present for Tavily search/page extraction, Google Maps routes, Amadeus flight-offer search, and Ticketmaster event discovery. These adapters return provider data and do not claim that a search result is bookable.
- Research replies include a separate source list collected from actual Tavily tool results. Search-result vs. extracted-page evidence is labeled, source metadata survives history reload, and non-provider URLs written by the model are not made clickable as citations. This provenance shows which URLs supplied data; it does not independently verify the truth of every page claim.
- Cyrus can add, list, and erase personal memories from the Memory page. Memory is only saved after a direct user action, encrypted at rest with AES-256-GCM, and keyed from the recovery password using scrypt. The AI can search memory read-only after provider-data consent; it cannot write memories. Common credential-like material is rejected.
- The Recent Activity panel reports session-scoped AI, tool, approval and memory events. It records action labels only, not prompts, memory titles, or memory contents.
- Applications, Files, Calendar, Permissions, System, and Memory navigation now opens pages with actual supported actions or clear capability boundaries. The Files page can preview a user-selected small text file locally. With Cyrus’s explicit approval, it can send up to 16 KB of extracted text for one-time analysis only after a confirmation naming the file, question, model and provider. The server binds the one-use approval to the file hash and question, disables other tools for that turn, and keeps the raw file text out of conversation history and personal memory. The provider may process/retain submitted text under its service policy.
- The Travel page sends structured trip details through the same conversational LLM agent and its dynamically configured read-only provider tools. It shares provider availability in the prompt, requires provider-data consent, preserves follow-ups in the session, and explicitly does not book or pay. Live itinerary research still requires the Gemini/Tavily/Maps/provider credentials listed below.
- The automatic approval review initially blocked generic local-file transfer because it could disclose sensitive contents. Cyrus explicitly authorized a separate per-file confirmation flow, which is now implemented.
- Browser voice is opt-in, begins only after the owner taps the microphone, recognizes “Hey Gwen” in supported browsers, and recognizes “See you, Gwen.” Replies use a browser voice by default. An additional Settings consent enables a server-side Gemini 3.8 Flash TTS adapter using the Kore preset and a feminine style prompt; it is limited to six replies per minute and 3,000 characters per reply, and the API key remains server-side. Consent withdrawal, STOP, logout, and Exam Mode cancel pending generation. Client playback is stopped in the active tab. No microphone runs in the background after the tab closes. Gemini TTS output and live microphone capture have not yet been tested against real devices/providers.
- The supplied hologram remains central. Idle and speaking-reactive projection movement remains. For Gemini WAV speech, the on-screen waveform now follows measured audio frequency energy through Web Audio; browser speech fallback uses a speaking-state animation. The supplied character is still a 2D image with no rig, lip-sync, facial animation or phoneme alignment.

## Verification performed

- Network-independent targeted suite: **49 passed, 0 failed**. This includes web and desktop agent dispatch, whole-batch preflight, schema/type/enum/size/range validation, provider adapters, booking workflow, memory, voice adapter, permissions and travel planning.
- Full `npm test`: **70 tests discovered; 51 passed and 19 HTTP integration tests could not connect**. Each blocked test failed at the local loopback socket with `EACCES` before reaching its HTTP assertions. The turn-scoped local-network permission did not change this runner restriction, so the HTTP backend integration behavior remains unverified here.
- `npm run typecheck` (2 December 2026): passed.
- `npm run build` (2 December 2026): passed.
- Browser preview at `http://127.0.0.1:5188/` served the updated UI module and Gwen hologram asset successfully. It remains at the password sign-in; the password was not entered, and microphone/Gemini playback was not exercised on-device.
- The running service could not be checked from this turn because loopback access returned `EACCES`. The previous live health response reported `modelConfigured: false` and only the older `flights`/`events` fields; restart the GWEN dev processes to load the current backend version. No Gemini key was available to the current shell, and no live provider request was made.
- Tests use mocked provider/LLM responses. No live Gemini, Tavily, Maps, Amadeus, or Ticketmaster credential was available for a real provider request.

## GitHub project readiness

- Added a GitHub Actions workflow to install from the lockfile and run typecheck, tests, and the web production build on Node.js 22.
- Added first-push instructions. The local folder has no Git remote configured, so no repository has been published from this workspace.
- The workflow has been added but cannot be reported as passed until GitHub runs it. The local full test run remains constrained by this environment's loopback `EACCES` failures noted above.

## Still incomplete

- **Real owner face authentication and liveness:** not connected. Current password login is only a recovery method; no face template is enrolled and no spoof-resistance claim is made.
- **Talking avatar:** real viseme/phoneme lip-sync, blinking, eye tracking, facial expressions, and head movement are not implemented.
- **Live voice verification:** browser speech code and the Gemini TTS adapter are implemented, but neither microphone capture nor real generated audio playback has been verified on this laptop. The Gemini TTS tests use a mocked API response. Browser recognition may send audio to its browser speech service; it requires explicit consent and an open page. Voice identity is not used.
- **Provider-backed booking:** no connected provider supports a complete reserve/transaction/verify flow. Amadeus and Ticketmaster are search-only in this integration. Hotels, buses, trains, restaurants, rentals, tours, and ticket purchases do not have provider adapters.
- **Private calendar and email:** Google/Microsoft OAuth and account integrations are not connected.
- **Windows companion:** launching desktop apps, searching and modifying laptop files, OS automation, lock/display detection, and background operation after the browser closes require the future local companion.
- **Production hosting and desktop packaging:** not completed.

## Credentials and provider access needed

Set these in the local server process environment; the webpage intentionally does not accept secret keys:

- `GEMINI_API_KEY` — required for actual LLM responses. The default model is `gemini-3.8-flash`.
- `TAVILY_API_KEY` — optional live web search and page extraction.
- `GOOGLE_MAPS_API_KEY` — optional route estimates; enable Routes API and configure project billing and key restrictions.
- `GWEN_AMADEUS_CLIENT_ID` and `GWEN_AMADEUS_CLIENT_SECRET` — optional flight search. Current default uses Amadeus test data; production inventory requires Amadeus production access.
- `GWEN_TICKETMASTER_API_KEY` — optional event search.
- Google or Microsoft OAuth application credentials and provider approval are still needed before private email/calendar access can be implemented and verified.

See [README.md](README.md) for the current local start instructions, key setup, and provider restrictions.
