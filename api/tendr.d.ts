export {};

declare module "herdr" {
  export interface OverlaySpec {
    native?: boolean;
    title?: string;
    traffic_light_y?: number;
    confirm_close?: boolean;
  }
}
