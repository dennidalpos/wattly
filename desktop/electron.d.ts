// I nomi di Electron usati qui, senza i loro tipi: così `tsc -p desktop` controlla il resto anche senza scaricare Electron.
// Con Electron (tests/desktop_e2e.mjs) al posto di questo file si usa il suo electron.d.ts, pubblicato con ogni versione.
declare module 'electron' {
  export const app: any, BaseWindow: any, BrowserWindow: any, dialog: any, Menu: any, nativeTheme: any, powerMonitor: any, screen: any, session: any, shell: any, Tray: any;
}
declare namespace Electron {
  interface BrowserWindow { [name: string]: any }
  interface BrowserWindowConstructorOptions { [name: string]: any }
  interface MenuItemConstructorOptions { [name: string]: any }
  interface Rectangle { [name: string]: any }
  interface Tray { [name: string]: any }
  interface WebContents { [name: string]: any }
}
