# GWEN web-first agent

> **Ongoing project, not a finished personal assistant.** The current web build has a real LLM/tool-calling path, permission checks, encrypted user-approved memory, voice UI, and search-only travel integrations. Face/liveness authentication, a rigged talking avatar, transactional bookings, private email/calendar access, Windows control, and production deployment are not complete. See [DEVELOPMENT-STATUS.md](DEVELOPMENT-STATUS.md) before relying on any capability.

GitHub workflow and first-push instructions are in [GITHUB-SUBMISSION.md](GITHUB-SUBMISSION.md). No secrets belong in source control; use `.env.example` only as a variable-name reference and configure keys in the server process environment.

The browser app is now the primary development target. Electron is not required to install, run, build, or test the web app. The existing generic agent core has a web-host copy in `shared/`; the prior Electron host and Windows file tools remain preserved in `electron/` for later extraction into a least-privilege local companion. The web server never loads the Electron runtime or imports Windows OS tools. The `npm run dev` and `npm run dev:api` scripts run Node’s watch mode so server code changes restart the API automatically; after changing scripts or starting the latest project version, stop an older GWEN process and launch the dev command again once.

## Run locally

Use Node.js 22 or newer and npm. From this folder, start PowerShell and set the keys for that process only. GWEN never accepts these keys in its webpage or stores them in browser storage:

```powershell
npm install
$secure = Read-Host "Gemini API key" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:GEMINI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
$secure = Read-Host "Tavily API key (press Enter to skip)" -AsSecureString
if ($secure.Length -gt 0) { $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure); try { $env:TAVILY_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) } }
$secure = Read-Host "Google Maps API key (press Enter to skip)" -AsSecureString
if ($secure.Length -gt 0) { $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure); try { $env:GOOGLE_MAPS_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) } }
npm run dev
```

Gemini defaults to `gemini-3.8-flash` through Google's official OpenAI-compatible API. Create its key in [Google AI Studio](https://aistudio.google.com/app/apikey). Web search and page reading use Tavily; create a key at [Tavily](https://app.tavily.com/home), or press Enter to skip it. Route estimates use Google Maps Routes API; create and restrict a key in [Google Maps Platform](https://developers.google.com/maps/documentation/routes/get-api-key), enable Routes API and billing, or press Enter to skip it. Open [http://127.0.0.1:5173](http://127.0.0.1:5173) in a regular browser. The Vite page proxies `/api` to the local Node service on `127.0.0.1:4173`. Keys stay in the server process environment; the browser never accepts them. They last only for that PowerShell window. The first visit asks you to create or enter the owner recovery password (12 or more characters). Do not reuse a password from another account.

If port 5173 or 4173 is already in use, set `$env:GWEN_WEB_PORT = "5188"` and `$env:GWEN_PORT = "4188"` in the same PowerShell window before `npm run dev`, then open `http://127.0.0.1:5188`.

The model can be changed in GWEN Settings. Explicitly accept the provider notice before request text is sent to Gemini. Conversation context stays in server memory for the signed-in session and is erased when you log out or the server exits. The **Memory** page stores only notes Cyrus explicitly adds; they are encrypted at rest with AES-256-GCM using a key derived from the recovery password, and the LLM can search relevant notes only after provider-data consent. Memory is not added automatically. Logging out clears the in-memory key; a successful password login derives it again.

Use **TEST MODEL ACCESS** in AI Settings to check the selected model against the configured provider’s model-metadata endpoint. This check uses the server-held API key but sends no prompt, conversation, saved memory, or file text; it confirms the model identifier returned by the endpoint. For a custom endpoint, the key is sent to the exact URL shown in Settings, so test only a provider you trust. The check is rate-limited and unavailable while STOP or EXAM MODE is active. The default Gemini compatibility endpoint supports model retrieval in Google's documented API; a real account key is still required to verify access from this laptop.

The Recent Activity panel shows session-only action labels (AI request, provider tool, approval, or memory change). It does not store or display the request text or saved memory contents.

Before a model-requested tool can run, the backend checks the complete tool-call batch against the registered JSON parameter schemas and current permission policy. Malformed calls stop the batch before any tool executes. This protects parameter shape and limits; it does not make model-generated values trustworthy, so each tool still applies its own allowlist, path, URL, size, and approval checks.

To build and run the production-shaped local web app:

```powershell
npm run build
npm start
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173). The local service binds only to loopback. `npm test` and `npm run typecheck` check the backend and frontend independently of Electron.

## Travel tools available in this first integration slice

LLM planning is provider-neutral. It can ask follow-up questions and use only the provider tools enabled by server-side credentials.

The **Travel** page sends the trip details to the same signed-in LLM agent and conversation used by chat. It includes the current configured/unconfigured status for web research, routes, flight search, and event search so GWEN can distinguish live provider results from a general itinerary suggestion. It never books or pays, and it requires the provider-data notice to be accepted first.

- **Flights:** Amadeus Flight Offers Search. Set `GWEN_AMADEUS_CLIENT_ID` and `GWEN_AMADEUS_CLIENT_SECRET`. The default base URL is Amadeus's test environment; results are explicitly identified as test data and are not actual live inventory or bookable prices. Production access requires eligible production credentials and `GWEN_AMADEUS_BASE_URL=https://api.amadeus.com`. This integration searches offers only; it does not price-check, hold seats, book, pay, or confirm tickets.
- **Events:** Ticketmaster Discovery search. Set `GWEN_TICKETMASTER_API_KEY`. It returns event facts and the provider's official link. The current open API does not purchase or reserve tickets.
- **Web research:** Tavily Search and Extract. Set `TAVILY_API_KEY`. Search results and extracted pages are passed to Gemini as untrusted reference material. A separate source list in each reply contains only URLs returned by Tavily, identifies pages whose text was retrieved, and survives conversation refresh. URLs written by the model that were not returned by Tavily are displayed as plain text instead of clickable source links. A provider-returned URL is evidence of where data came from, not an independent guarantee that every claim is true. This does not sign in to websites or submit forms.
- **Routes:** Google Maps Routes API. Set `GOOGLE_MAPS_API_KEY`, enable Routes API, and configure project billing and key restrictions in Google Cloud. It returns route estimates and a Maps directions handoff; it does not book transportation or guarantee safety/availability.
- **Personal memory:** user-created notes are stored encrypted in `approved-memory.bin` under the GWEN data folder. Passwords, common API-key formats, one-time-code phrases and payment-card numbers are rejected by the memory endpoint. Memory search is a read-only agent tool; the model cannot write or edit it.
- **Hotels, bus, train, restaurants, car rental, activities, and other ticketing:** no provider adapter is connected yet. GWEN must say live search/availability is unavailable instead of inventing a quote. Provider approval contracts and real transaction endpoints are required before booking can be enabled.

The LLM can make general itinerary suggestions from its own knowledge, but it must label those as suggestions and never present them as provider-verified schedules, prices, current opening hours, or availability.

An in-memory booking workflow module is present for provider-backed drafts, exact approval, price recheck, secure payment handoff, and confirmation verification. The connected adapters currently declare search-only capability, so GWEN refuses to create a transaction approval or attempt a reservation. The workflow is not yet exposed as a booking screen/API, and there is no provider that can complete the booking path.

## Security and platform boundaries

- The web server accepts loopback requests only. Do not expose this development server to the public internet.
- The password flow is an owner recovery route, not face recognition. Camera identity, mouth-motion liveness/PAD, secure biometric enrolment, and Windows Hello backup are not connected in this web build. No photo-based claim is made.
- A password session can use the LLM and read-only provider search. The Files page can send up to 16 KB of extracted text from a user-selected `.txt`, `.md`, `.csv`, `.json`, or `.log` file for one-time analysis only after a separate confirmation that names the file, exact question, model and provider destination. The server binds that one-use approval to the file hash and question, disables all other tools for that request, and keeps the file text out of GWEN’s saved conversation history and memory. The external AI provider may process or retain submitted data under its own service policy. Local folder search, file changes, email, bookings and system control are not enabled.
- Search terms and provider results are sent to the selected LLM after consent. Provider credentials stay in the server environment. Audit entries contain event types, not prompts, passwords, tokens, or provider results.
- STOP cancels the current request and disables new work until Resume. EXAM MODE stops requests and invalidates the session when exited, so the owner must authenticate again. The browser app does not start background microphone/camera processing.
- Voice is opt-in from Settings and starts only after the signed-in owner taps the microphone. In supported Edge/Chrome builds, browser speech recognition waits for “Hey Gwen”, keeps a voice session active until “See you, Gwen”, and submits recognized text to the same AI backend. Replies use an installed browser voice unless Cyrus separately enables Gemini cloud speech. Gemini speech sends the reply text to the official Gemini TTS API (`gemini-3.8-flash-tts`, Kore voice with calm feminine style instructions), is limited to six replies per minute and 3,000 characters per reply, and falls back to browser speech on provider or playback errors. It uses the configured Gemini API account and may incur provider charges. The Gemini API key remains server-side. Browser speech recognition may send microphone audio to the browser's speech service; it is not an always-on or background listener. Voice wake is not identity verification. The hologram projection and waveform react to speech; the Gemini TTS waveform follows audio levels in the rendered WAV. The supplied character image is still a 2D image with no lip-sync, facial animation, or phoneme alignment.
- Browser features cannot launch a specific Windows application, read local folders, detect Windows lock/screen-off, or continue a microphone wake listener after the page closes. Those require the planned local companion. Browser opening of an approved website is distinct from opening Chrome itself.
- The existing Windows-specific Electron entry is preserved as legacy host code and is intentionally not part of web scripts or web dependencies. No security policy is changed and no Electron executable is launched by the web workflow.

## Deployment and local companion

For a private hosted deployment, serve the static build and API on the same HTTPS origin behind a trusted reverse proxy, use an encrypted secret manager, a persistent encrypted database, tenant/session isolation, and explicit data retention/deletion controls. The current server intentionally binds to localhost and is not a public-hosting configuration.

The later local companion will expose a narrow, authenticated API for configured application paths, allowlisted folders, camera/microphone state, and supported Windows operations. Each command will pass the same independent permission engine, exact-action approval, and audit controls. The companion will not provide arbitrary shell access. The future desktop package can host the same React app and backend contract while leaving Windows operations in the companion boundary.
