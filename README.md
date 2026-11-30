# yose.is-a.dev

Personal portfolio, digital mind garden, media library, and live voice companion for Yose Marthin Giyay — hosted at [yose.is-a.dev](https://yose.is-a.dev).

## What's inside

- **Bento home** — live Discord presence (Lanyard), Last.fm / Spotify now-playing, WakaTime stats, interactive 3D Iatmul house post (Three.js + Draco), and the Aksara voice orb.
- **Aksara** — real-time bilingual (EN/ID) voice companion powered by Gemini Live API over WebSocket, backed by a Cloudflare Worker (`worker/`) for ephemeral token minting and TMDB search, persisting across Astro View Transitions.
- **Bilingual content (EN / ID)** — blog essays, nested mind garden notes, project showcase, media shelf, and Pagefind search.

## Tech Stack

- [Astro 5](https://astro.build/) (`output: 'static'` → GitHub Pages)
- [React 19](https://react.dev/) islands
- [UnoCSS](https://unocss.dev/) (`@unocss/preset-wind`)
- [Three.js](https://threejs.org/) (`0.180`) + [Anime.js](https://animejs.com/)
- [Cloudflare Workers](https://workers.cloudflare.com/) + Gemini Live API
- Local forked theme (`@yohn-maistre/astro-pure-fork` in `packages/pure-fork/`) based on [astro-theme-pure](https://github.com/cworld1/astro-theme-pure)

## Commands

```bash
bun install
bun run dev          # local dev server
bun run check        # astro check (TypeScript + Astro diagnostics)
bun run check:i18n   # EN/ID content parity report
bun run build        # rebuilds Aksara context + search index, then astro build
```