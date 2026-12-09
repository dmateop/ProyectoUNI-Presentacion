import type { DesktopApi } from "./contracts";

declare global {
  interface Window {
    desktopApi: DesktopApi;
  }
}

export {};
