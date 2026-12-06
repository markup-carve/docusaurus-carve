# docusaurus-carve

[![CI](https://img.shields.io/github/actions/workflow/status/markup-carve/docusaurus-carve/ci.yml?branch=main&label=CI)](https://github.com/markup-carve/docusaurus-carve/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@markup-carve/docusaurus-carve)](https://www.npmjs.com/package/@markup-carve/docusaurus-carve)
[![License](https://img.shields.io/github/license/markup-carve/docusaurus-carve)](LICENSE)

Docusaurus 3 docs plugin for `.crv` pages. It runs on the published Carve 0.2 engine; see [Carve 0.2](docs/guide.md#carve-02). It needs Node.js 20 or newer. It passes routing and metadata to the official docs plugin. Read the [Carve documentation](https://markup-carve.github.io/carve/) for the language syntax.

## Install

```sh
npm install @markup-carve/docusaurus-carve
```

## Usage

```js
import carveDocs from '@markup-carve/docusaurus-carve'

export default {
  plugins: [[carveDocs, { path: 'docs', sidebarPath: './sidebars.js' }]],
  presets: [['classic', { docs: false }]],
}
```

## Documentation

- [Carve documentation](https://markup-carve.github.io/carve/)
- [Documentation index](docs/README.md)
