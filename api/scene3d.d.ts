// What src/scene3d.rs adds to the scripts, for `tsc -p jsconfig.json`; the app writes the same for mod authors.
// api/gpui-kit.d.ts is Herdr's own and checked against it.
import type { Context, NativeElement } from "gpui-kit";

declare module "gpui-component" {
  export interface Scene3DState {
    set(scene: {
      balls?: { at: Float32Array; radius: Float32Array; color: Float32Array };
      rods?: { ends: Float32Array; radius: Float32Array; color: Float32Array };
      lines?: { ends: Float32Array; color: Float32Array };
      below?: number;
    }): void;
    look(from: "start" | "top" | "bottom" | "front" | "back" | "left" | "right"): void;
    turn(right: number, down: number): void;
    view(): string | null;
    release(): void;
  }
  export function Scene3DState(): Scene3DState;
  export const Scene3D: { new(state: Scene3DState): NativeElement & { on_leave_view(listener: (cx: Context) => void): NativeElement } };
}
