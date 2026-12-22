import { afterEach, describe, expect, it } from 'vitest';
import {
  LANGUAGES,
  detectLanguageFromFilename,
  getBasicSkeleton,
  getLanguageById,
} from '../data/languages';
import { CodeMirrorAdapter } from '../editor/CodeMirrorAdapter';
import {
  extractDocumentSymbols,
  getInlinePrediction,
  validateSyntaxQuick,
} from '../editor/syntaxPrediction';
import {
  dispatchBackPress,
  registerBackHandler,
} from '../services/androidPlatform';
import {
  STUDIO_THEMES,
  getThemeById,
  resolveSystemThemeId,
} from '../themes/themes';

const origMatchMedia = window.matchMedia;

afterEach(() => {
  window.matchMedia = origMatchMedia;
});

describe('Languages, Themes & System Theme Resolution', () => {
  it('supports all 27 languages plus XML detection and skeletons', () => {
    expect(LANGUAGES).toHaveLength(27);

    const ids = new Set(LANGUAGES.map((l) => l.id));
    expect(ids.size).toBe(27);

    for (const lang of LANGUAGES) {
      expect(getLanguageById(lang.id).id).toBe(lang.id);
      const skeleton = getBasicSkeleton(lang.id, lang.defaultFilename);
      expect(skeleton.code.length).toBeGreaterThan(0);
      expect(skeleton.cursorLine).toBeGreaterThanOrEqual(1);
      expect(detectLanguageFromFilename(lang.defaultFilename).id).toBe(lang.id);
    }

    // XML resolves cleanly via svg/xml alias
    const xmlLang = getLanguageById('xml');
    expect(xmlLang.cmLanguageId).toBe('xml');
    expect(detectLanguageFromFilename('manifest.xml').cmLanguageId).toBe('xml');
  });

  it('defines all 7 Studio themes, falls back removed IDs to midnight, and resolves OS light/dark system theme', () => {
    expect(STUDIO_THEMES).toHaveLength(7);
    const themeIds = STUDIO_THEMES.map((t) => t.id);
    expect(themeIds).toEqual([
      'silk',
      'midnight',
      'emerald',
      'aurora-borealis',
      'sakura-bloom',
      'cyber-neon',
      'solar-amber',
    ]);

    for (const t of STUDIO_THEMES) {
      expect(getThemeById(t.id).id).toBe(t.id);
      expect(t.monacoColors['editor.background']).toBeTruthy();
      expect(t.monacoRules.length).toBeGreaterThanOrEqual(5);
    }
    expect(getThemeById('non-existent-theme').id).toBe('midnight');
    expect(getThemeById('frost').id).toBe('midnight');
    expect(getThemeById('obsidian-dock').id).toBe('midnight');
    expect(getThemeById('ocean-abyss').id).toBe('midnight');

    window.matchMedia = ((query: string) => ({
      matches: query.includes('dark'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    expect(resolveSystemThemeId()).toBe('midnight');

    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    expect(resolveSystemThemeId()).toBe('silk');
  });
});

describe('CodeMirrorAdapter in jsdom', () => {
  it('mounts, edits, switches languages/themes, sets diagnostics, jumps, toggles comments, and undoes/redoes', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const changes: string[] = [];
    const cursorEvents: Array<{ line: number; col: number }> = [];

    const editor = new CodeMirrorAdapter(
      container,
      'int x = 1;\nint y = 2;',
      {
        languageId: 'c',
        themeId: 'midnight',
        fontSize: 14,
        wordWrap: true,
        predictionEnabled: true,
        isMobile: false,
      },
      {
        onChange: (v) => changes.push(v),
        onCursorChange: (line, col) => cursorEvents.push({ line, col }),
      }
    );

    expect(editor.getValue()).toBe('int x = 1;\nint y = 2;');

    // Switch through all 27 languages + xml and all 7 themes without crashing
    for (const lang of LANGUAGES) {
      editor.setLanguage(lang.id);
    }
    editor.setLanguage('xml');
    editor.setLanguage('c');

    for (const theme of STUDIO_THEMES) {
      editor.setTheme(theme.id);
    }

    // Diagnostics & jumpToLine
    editor.setDiagnostics([
      {
        line: 2,
        col: 5,
        severity: 'error',
        message: 'Sample diagnostic',
        source: 'ai-copilot',
      },
    ]);
    editor.jumpToLine(2, 5);
    expect(cursorEvents.some((e) => e.line === 2 && e.col === 5)).toBe(true);

    // insertSnippet + toggleLineComment + undo/redo
    editor.insertSnippet(' /* ok */');
    expect(editor.getValue()).toContain('/* ok */');

    editor.toggleLineComment();
    expect(editor.getValue()).toContain('//');

    editor.undo();
    expect(editor.getValue()).not.toContain('//');

    editor.redo();
    expect(editor.getValue()).toContain('//');

    // Programmatic setValue does not fire onChange
    const countBeforeSet = changes.length;
    editor.setValue('print("hello")', false);
    expect(editor.getValue()).toBe('print("hello")');
    expect(changes.length).toBe(countBeforeSet);

    editor.dispose();
    container.remove();
  });
});

describe('Inline Prediction & Quick Syntax Validation', () => {
  it('computes structural predictions, HTML tag auto-close, symbol completions, and quick bracket/JSON validation', () => {
    expect(getInlinePrediction('c', '#inc', '', [])).toBe('lude <stdio.h>');
    expect(getInlinePrediction('python', 'def greet', '', [])).toBe('(self):\n    pass');
    expect(getInlinePrediction('javascript', 'console.l', '', [])).toBe('og();');
    expect(getInlinePrediction('html', '<div>', '', [])).toBe('</div>');
    expect(getInlinePrediction('html', '<br>', '', [])).toBeNull();
    expect(getInlinePrediction('c', 'print', 'trailing', [])).toBeNull();

    const syms = extractDocumentSymbols('const calculateTotalRevenue = 42;');
    expect(getInlinePrediction('javascript', 'calc', '', syms)).toBe('ulateTotalRevenue');

    expect(validateSyntaxQuick('{"ok": true}', 'json')).toEqual([]);
    expect(validateSyntaxQuick('{bad}', 'json')).toHaveLength(1);
    expect(validateSyntaxQuick('int main() { return (1 + 2; }', 'c').length).toBeGreaterThan(0);
    expect(validateSyntaxQuick('int main() { /* ( */ return 0; }', 'c')).toEqual([]);
  });
});

describe('Android Back Handler LIFO Stack', () => {
  it('dispatches handlers in LIFO order, stops when handled, and cleans up on unregister', async () => {
    const order: string[] = [];

    const unregBase = registerBackHandler('sidebar', () => {
      order.push('sidebar');
      return true;
    });
    const unregModal = registerBackHandler('modal', () => {
      order.push('modal');
      return true;
    });
    const unregPassthrough = registerBackHandler('noop', () => {
      order.push('noop');
      return false;
    });

    // noop (top) returns false -> falls through to modal -> stops before sidebar
    expect(await dispatchBackPress()).toBe(true);
    expect(order).toEqual(['noop', 'modal']);

    unregModal();
    order.length = 0;
    expect(await dispatchBackPress()).toBe(true);
    expect(order).toEqual(['noop', 'sidebar']);

    unregPassthrough();
    unregBase();
    expect(await dispatchBackPress()).toBe(false);
  });
});
