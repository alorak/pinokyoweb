# Pinokyo Web
Experimental Turkish neural TTS in the browser, based on Wite Tech's Pocket TTS Turkish. Fixed voice: **male_1**, fixed emotion: **sakin**. No server or API key at runtime. Existing Pinokyo-inspired three-column layout, queue, waveform, playback speed, WAV download, TR/EN, theme, local draft and best-effort offline cache.

## GitHub Pages
Settings → Pages → Source: **GitHub Actions**. The workflow builds and smoke-tests the actual model on pull requests and deploys only on main. Public URL after deployment: https://alorak.github.io/pinokyoweb/. Do not use Deploy from a branch: model/runtime assets are generated in dist/.

## Build
Node 22 and Python 3.11 are needed **only at build time**.
1. npm install
2. python -m pip install -r tools/requirements.txt
3. python tools/build.py
4. npm test
5. npx playwright install chromium
6. npm run smoke

The preparation script downloads the SHA-256-pinned Turkish ONNX archive, obtains the original Wite Tech tokenizer and male_1 voice, prepares a fixed conditioning state and creates a self-contained dist/ directory. Model download/build needs internet; runtime only fetches static assets from the same origin. No inference request or text is sent to a server. Service worker cache is best effort (browser storage quota/eviction applies). First load may be hundreds of MB. Playback speed affects playback only; WAV downloads are original 24 kHz mono. Multiple downloads may require permission.

## Known limitations
P0/P1 experimental. Turkish normalization is a subset, not an exact Python port. Browser smoke tests check actual non-silent PCM, not voice or linguistic parity. INT8 graphs may affect quality and speed. Safari/mobile and offline behavior require manual verification. No reference voice upload, XTTS, Anka or arbitrary filesystem access. If graph/state contracts cannot be established, the build fails rather than substituting an unrelated model. See third-party notices.
