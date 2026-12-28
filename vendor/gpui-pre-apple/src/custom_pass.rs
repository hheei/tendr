//! TENDR: lets the app draw a part of the window with the GPU itself (`Window::paint_custom`).
//! This knows nothing of what is drawn; it lends the device, and says where and when.

use gpui::{DevicePixels, PaintSurface, ScaledPixels, Scene, Size};
use objc2::runtime::ProtocolObject;
use objc2_metal::{MTLCommandBuffer, MTLDevice, MTLRenderCommandEncoder, MTLScissorRect, MTLViewport};
use std::rc::Rc;

/// What `paint_custom` takes here: `Rc::new(CustomPass(...))`.
pub struct CustomPass(pub Rc<dyn CustomDraw>);

pub trait CustomDraw {
    /// Before the window's own pass: the place to draw into textures of one's own. `size` is that
    /// of the place in the window.
    fn prepare(&self, device: &ProtocolObject<dyn MTLDevice>, commands: &ProtocolObject<dyn MTLCommandBuffer>, size: [u32; 2]);
    /// In the window's pass (BGRA8Unorm with Depth32Float), with the viewport and scissors on the place.
    /// Leave the depth state, so what is painted later stays on top, and the vertex buffers 0 and 1.
    fn draw(&self, encoder: &ProtocolObject<dyn MTLRenderCommandEncoder>);
}

fn custom(surface: &PaintSurface) -> Option<&dyn CustomDraw> {
    surface.custom.as_ref()?.downcast_ref::<CustomPass>().map(|pass| &*pass.0)
}

pub(crate) fn prepare(scene: &Scene, device: &ProtocolObject<dyn MTLDevice>, commands: &ProtocolObject<dyn MTLCommandBuffer>) {
    for surface in &scene.surfaces {
        let size = [surface.bounds.size.width.0 as u32, surface.bounds.size.height.0 as u32];
        if let Some(custom) = custom(surface) && size[0] > 0 && size[1] > 0 {
            custom.prepare(device, commands, size);
        }
    }
}

pub(crate) fn draw(surfaces: &[PaintSurface], encoder: &ProtocolObject<dyn MTLRenderCommandEncoder>, target: Size<DevicePixels>, depth: f64) {
    let (width, height) = (target.width.0 as f32, target.height.0 as f32);
    let scissors = |left: u32, top: u32, right: u32, bottom: u32| {
        encoder.setScissorRect(MTLScissorRect { x: left as usize, y: top as usize, width: (right - left) as usize, height: (bottom - top) as usize });
    };
    for surface in surfaces {
        let Some(custom) = custom(surface) else { continue };
        let (at, size) = (surface.bounds.origin, surface.bounds.size);
        let clip = surface.bounds.intersect(&surface.content_mask.bounds);
        let within = |v: ScaledPixels, most: f32| v.0.clamp(0., most) as u32;
        let (left, top) = (within(clip.left(), width), within(clip.top(), height));
        let (right, bottom) = (within(clip.right(), width), within(clip.bottom(), height));
        if right <= left || bottom <= top || size.width.0 < 1. || size.height.0 < 1. {
            continue;
        }
        encoder.setViewport(MTLViewport {
            originX: at.x.0 as f64,
            originY: at.y.0 as f64,
            width: size.width.0 as f64,
            height: size.height.0 as f64,
            znear: depth,
            zfar: depth,
        });
        scissors(left, top, right, bottom);
        custom.draw(encoder);
        scissors(0, 0, width as u32, height as u32);
    }
}
