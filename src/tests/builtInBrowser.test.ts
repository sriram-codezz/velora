import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  BuiltInBrowser,
  CONSOLE_BRIDGE_SCRIPT,
  assemblePreviewHtml,
  injectWorkspaceAssets,
} from '../components/BuiltInBrowser';
import type { WorkspaceFile } from '../types';

const REMOTE_CDN_PATTERN =
  /https?:\/\/(?:cdn\.|unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

describe('BuiltInBrowser Preview Assembly & Offline Isolation', () => {
  it('inlines local .css and .js workspace assets and injects CONSOLE_BRIDGE_SCRIPT without remote CDNs', () => {
    const files: WorkspaceFile[] = [
      {
        id: 'html-1',
        name: 'index.html',
        languageId: 'html',
        content: `<!DOCTYPE html>
<html>
<head>
  <link rel="stylesheet" href="style.css" />
  <link href="./sub/theme.css" rel="stylesheet">
</head>
<body>
  <h1>Velora</h1>
  <script src="app.js"></script>
</body>
</html>`,
        updatedAt: 1,
      },
      {
        id: 'css-1',
        name: 'style.css',
        languageId: 'css',
        content: 'body { color: #111; }',
        updatedAt: 1,
      },
      {
        id: 'css-2',
        name: 'sub/theme.css',
        languageId: 'css',
        content: 'h1 { font-weight: 700; }',
        updatedAt: 1,
      },
      {
        id: 'js-1',
        name: 'app.js',
        languageId: 'javascript',
        content: 'console.log("hello from local js");',
        updatedAt: 1,
      },
    ];

    const out = assemblePreviewHtml(files[0], files);
    expect(out).toContain('<style data-source="style.css">\nbody { color: #111; }\n</style>');
    expect(out).toContain('<style data-source="sub/theme.css">\nh1 { font-weight: 700; }\n</style>');
    expect(out).toContain('<script data-source="app.js">\nconsole.log("hello from local js");\n</script>');
    expect(out).toContain("source: 'velora-browser'");
    expect(out).not.toMatch(REMOTE_CDN_PATTERN);

    // Also works on HTML fragments without <head>
    const fragmentOut = injectWorkspaceAssets('<p>Fragment</p>', []);
    expect(fragmentOut).toContain('<!DOCTYPE html>');
    expect(fragmentOut).toContain(CONSOLE_BRIDGE_SCRIPT);
    expect(fragmentOut).not.toMatch(REMOTE_CDN_PATTERN);
  });

  it('assembles standalone CSS, Markdown (via marked), SVG, and XML previews offline', () => {
    const cssFile: WorkspaceFile = {
      id: 'css-solo',
      name: 'styles.css',
      languageId: 'css',
      content: '.card { background: #fff; }',
      updatedAt: 1,
    };
    const cssHtml = assemblePreviewHtml(cssFile, [cssFile]);
    expect(cssHtml).toContain('<style>.card { background: #fff; }</style>');
    expect(cssHtml).toContain('CSS Preview');
    expect(cssHtml).toContain('styles.css');
    expect(cssHtml).toContain("source: 'velora-browser'");
    expect(cssHtml).not.toMatch(REMOTE_CDN_PATTERN);

    const mdFile: WorkspaceFile = {
      id: 'md-1',
      name: 'README.md',
      languageId: 'markdown',
      content: '# Hello Velora\n\n- **Offline** item\n\n```js\nconsole.log(1);\n```',
      updatedAt: 1,
    };
    const mdHtml = assemblePreviewHtml(mdFile, [mdFile]);
    expect(mdHtml).toContain('<h1>Hello Velora</h1>');
    expect(mdHtml).toContain('<strong>Offline</strong>');
    expect(mdHtml).toContain("source: 'velora-browser'");
    expect(mdHtml).not.toMatch(REMOTE_CDN_PATTERN);

    const svgFile: WorkspaceFile = {
      id: 'svg-1',
      name: 'logo.svg',
      languageId: 'svg',
      content: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg>',
      updatedAt: 1,
    };
    const svgHtml = assemblePreviewHtml(svgFile, [svgFile]);
    expect(svgHtml).toContain('<svg viewBox="0 0 10 10">');
    expect(svgHtml).toContain("source: 'velora-browser'");
    expect(svgHtml).not.toMatch(REMOTE_CDN_PATTERN);

    const xmlFile: WorkspaceFile = {
      id: 'xml-1',
      name: 'config.xml',
      languageId: 'xml',
      content: '<root><item id="1">Velora</item></root>',
      updatedAt: 1,
    };
    const xmlHtml = assemblePreviewHtml(xmlFile, [xmlFile]);
    expect(xmlHtml).toContain('XML Preview — config.xml');
    expect(xmlHtml).toContain('&lt;root&gt;&lt;item id="1"&gt;Velora&lt;/item&gt;&lt;/root&gt;');
    expect(xmlHtml).not.toMatch(REMOTE_CDN_PATTERN);
  });

  it('mounts BuiltInBrowser with sandboxed iframe (no allow-same-origin)', () => {
    const activeFile: WorkspaceFile = {
      id: 'html-1',
      name: 'index.html',
      languageId: 'html',
      content: '<h1>Preview</h1>',
      updatedAt: 1,
    };

    const { container } = render(
      React.createElement(BuiltInBrowser, {
        files: [activeFile],
        activeFile,
        refreshToken: 0,
      })
    );

    const iframe = container.querySelector('iframe.browser-iframe');
    expect(iframe).not.toBeNull();
    const sandbox = iframe?.getAttribute('sandbox') ?? '';
    expect(sandbox).toContain('allow-scripts');
    expect(sandbox).not.toContain('allow-same-origin');
  });
});
