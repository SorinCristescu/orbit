import type { OrbitApi } from "../../preload/index";

declare global {
  interface Window {
    readonly orbit: OrbitApi;
  }
}
