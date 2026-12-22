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
    // No web_accessible_resources: the ONNX Runtime files bundled under assets/
    // are loaded by the dashboard's own Web Worker (same extension origin), so
    // exposing them to every website was unnecessary and allowed websites to
    // detect the extension.
    icons: {
      '16': 'icons/icon-16.png',
      '32': 'icons/icon-32.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png'
    },
    // Global keyboard shortcuts, with NO default keys. Chrome reserves a key
    // for an extension as soon as it is bound, so suggested keys would take
    // Alt+Shift+W/E/S away from websites, Chrome and other extensions even
    // while the Keyboard Shortcuts setting is off. Users who turn the setting
    // on choose their own keys at chrome://extensions/shortcuts (extensions
    // cannot bind keys themselves); the UI reads the live bindings through
    // chrome.commands.getAll().
    commands: {
      'save-window': {
        description: 'Save and close the tabs in the current window (turn on in TwoTab Settings first)',
      },
      'save-all-windows': {
        description: 'Save and close the tabs in every window (turn on in TwoTab Settings first)',
      },
      'save-active-tab': {
        description: 'Save and close the active tab (turn on in TwoTab Settings first)',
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
