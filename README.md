# @quilletcms/sdk

The JavaScript read client for [Quillet](https://quillet.kozakov.dev), a self-hosted headless CMS.
A website uses it to read what content managers have published: documents, data lakes, files,
search results and, when asked, a draft. It also fills `{{ variables }}`, renders Markdown to
sanitised HTML, serves private files from your own site, keeps answering from saved copies while
the CMS cannot be reached, and generates TypeScript types for your components.

**Documentation: [quillet.kozakov.dev/docs/sdk](https://quillet.kozakov.dev/docs/sdk/)**

## Install

```bash
npm install @quilletcms/sdk
```

It needs Node 22.12 or later. The Next.js entry point, `@quilletcms/sdk/next`, needs Next.js 15 or
later with the App Router.

## Quick start

Make a delivery key in the dashboard, under **Settings** → **Keys** → **New key** with Kind set
to **Delivery**, and set five variables where your code runs:

```bash
export QUILLET_API_URL=https://cms.example.com
export QUILLET_PROJECT=<project>
export QUILLET_ENV=prod
export QUILLET_KEY_ID=<keyId>
export QUILLET_KEY_SECRET=<secret>
```

Then read a published document and render it:

```ts
import { quillet } from '@quilletcms/sdk/node'

const q = quillet()

const page = await q.get<string>('docs/intro') // a Markdown document
const html = await q.renderMarkdown(page.content)
```

In a Next.js app, `quilletNext()` from `@quilletcms/sdk/next` builds the same client with its
reads stored in Next's data cache. Keep the client in server code and builds: a delivery key that
reaches a browser is a key anyone can copy.

## Guides

- [Overview and install](https://quillet.kozakov.dev/docs/sdk/overview/)
- [Configure the SDK](https://quillet.kozakov.dev/docs/sdk/configure/)
- [Reading content](https://quillet.kozakov.dev/docs/sdk/reading-content/)
- [Assets](https://quillet.kozakov.dev/docs/sdk/assets/)
- [Variables and Markdown](https://quillet.kozakov.dev/docs/sdk/variables-and-markdown/)
- [Search](https://quillet.kozakov.dev/docs/sdk/search/)
- [Previewing drafts](https://quillet.kozakov.dev/docs/sdk/previewing-drafts/)
- [Types](https://quillet.kozakov.dev/docs/sdk/types/)
- [Next.js](https://quillet.kozakov.dev/docs/sdk/nextjs/)
- [Static sites](https://quillet.kozakov.dev/docs/sdk/static-sites/)
- [Data lakes](https://quillet.kozakov.dev/docs/sdk/data-lakes/)
- [Outage fallback and snapshots](https://quillet.kozakov.dev/docs/sdk/outage-fallback/)
- [Changelog](https://quillet.kozakov.dev/docs/sdk/changelog/)

## Contributing

[CONTRIBUTING.md](https://github.com/quilletcms/quillet-js/blob/main/CONTRIBUTING.md) covers
development and releases.

## Licence

MIT
