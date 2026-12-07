import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'TwoTab',
    description: 'TwoTab is a privacy-first, lightweight Google Chrome browser extension designed to replace OneTab.',
    permissions: ['tabs', 'storage', 'unlimitedStorage', 'alarms', 'contextMenus', 'tabGroups', 'favicon'],
    host_permissions: ['<all_urls>'],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    // No web_accessible_resources: the ONNX Runtime files in public/ort are
    // loaded by the dashboard's own Web Worker (same extension origin), so
    // exposing them to every website was unnecessary and allowed websites to
    // detect the extension.
    icons: {
      '16': 'icons/icon-16.png',
      '32': 'icons/icon-32.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png'
    },
    // Global keyboard shortcuts. Users can rebind them at
    // chrome://extensions/shortcuts; the UI reads the live bindings through
    // chrome.commands.getAll() instead of hard-coding key hints.
    commands: {
      // Alt+Shift+T/B/A/I are taken by Chrome on Windows (toolbar, bookmarks,
      // dialogs, feedback), so W / E / S are used.
      'save-window': {
        suggested_key: { default: 'Alt+Shift+W' },
        description: 'Save and close the tabs in the current window',
      },
      'save-all-windows': {
        suggested_key: { default: 'Alt+Shift+E' },
        description: 'Save and close the tabs in every window',
      },
      'save-active-tab': {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Save and close the active tab',
      },
    },
    action: {
      default_title: 'TwoTab',
      default_popup: 'popup.html',
      default_icon: {
        '16': 'icons/icon-16.png',
        '32': 'icons/icon-32.png',
        '48': 'icons/icon-48.png',
        '128': 'icons/icon-128.png'
      }
    }
  }
});
